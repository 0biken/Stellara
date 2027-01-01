import {
  CacheFirst,
  NetworkOnly,
  Serwist,
  StaleWhileRevalidate,
  type PrecacheEntry,
} from "serwist";

declare global {
  interface ServiceWorkerGlobalScope {
    __SW_MANIFEST?: (PrecacheEntry | string)[];
  }
}

declare const self: ServiceWorkerGlobalScope &
  typeof globalThis & {
    clients: {
      matchAll(options?: { type?: string }): Promise<Array<{ postMessage(msg: unknown): void }>>;
    };
    registration: { scope: string };
    addEventListener(type: string, listener: (event: unknown) => void): void;
  };

const SHELL_CACHE = "stellara-app-shell-v1";
const ASSET_CACHE = "stellara-static-assets-v1";

/** The child pages, which must open with no connection. */
const CHILD_PAGES = ["sky/", "learn/", "practice/", "placement/"];

/** The app may live under a base path, which the worker's scope carries. */
const scope = new URL(self.registration.scope);
const inApp = (url: URL) =>
  url.origin === scope.origin && url.pathname.startsWith(scope.pathname)
    ? url.pathname.slice(scope.pathname.length)
    : null;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST ?? [],
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      matcher: ({ url, request }) =>
        request.headers.has("authorization") ||
        url.pathname.startsWith("/functions/v1/") ||
        url.pathname.startsWith("/rest/v1/") ||
        url.pathname.startsWith("/auth/"),
      handler: new NetworkOnly(),
    },
    {
      matcher: ({ url }) =>
        url.pathname.includes("/_next/static/") ||
        /^(assets|images|fonts|icons)\//.test(inApp(url) ?? ""),
      handler: new CacheFirst({ cacheName: ASSET_CACHE }),
    },
    {
      matcher: ({ url, request }) => {
        const path = inApp(url);
        if (request.mode !== "navigate" || path === null) return false;
        return path === "" || CHILD_PAGES.includes(path.replace(/\/?$/, "/"));
      },
      handler: new StaleWhileRevalidate({
        cacheName: SHELL_CACHE,
        // `?topic=…` picks the content in the browser; the page is the same file.
        matchOptions: { ignoreSearch: true },
      }),
    },
  ],
});

/**
 * Saves the child pages and the files they load as soon as the worker installs,
 * so the first visit is enough to work offline. A page or file that cannot be
 * fetched is skipped: it is cached the next time it is used.
 */
async function saveChildPages(): Promise<void> {
  const shell = await caches.open(SHELL_CACHE);
  const assets = await caches.open(ASSET_CACHE);
  const wanted = new Set<string>();

  await Promise.all(
    CHILD_PAGES.map(async (path) => {
      const url = new URL(path, scope).href;
      const response = await fetch(url);
      if (!response.ok) return;
      const html = await response.text();
      // A host without trailing slashes redirects; a redirected response cannot
      // answer a navigation, so store a plain copy under both addresses.
      for (const key of new Set([url, response.url || url]))
        await shell.put(key, new Response(html, { headers: response.headers }));
      for (const [, file] of html.matchAll(/(?:src|href)="([^"]*\/_next\/static\/[^"]+)"/g))
        wanted.add(new URL(file!, url).href);
    }),
  );

  await Promise.all([...wanted].map((file) => assets.add(file).catch(() => {})));
}

self.addEventListener("install", (rawEvent: unknown) => {
  const event = rawEvent as { waitUntil: (p: Promise<unknown>) => void };
  event.waitUntil(saveChildPages().catch(() => {}));
});

serwist.addEventListeners();

self.addEventListener("sync", (rawEvent: unknown) => {
  const event = rawEvent as { tag?: string; waitUntil?: (p: Promise<unknown>) => void };
  if (event.tag === "stellara-outbox-sync" && event.waitUntil) {
    event.waitUntil(
      self.clients.matchAll({ type: "window" }).then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: "STELLARA_SYNC_OUTBOX" });
        }
      }),
    );
  }
});
