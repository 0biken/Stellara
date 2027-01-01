"use client";

import { useEffect } from "react";

import { getLearningApi } from "../../lib/learning";
import { syncOutbox } from "../../lib/learning/sync";
import { startOutboxSyncLoop } from "../../lib/offline/outbox";
import { registerServiceWorker } from "../../lib/offline/sw-register";

/** Keeps the app usable offline and sends saved answers on every child screen. */
export function OfflineSync() {
  useEffect(() => {
    // `next dev` serves changing files; caching them would only get in the way.
    if (process.env.NODE_ENV === "production") void registerServiceWorker();

    const send = (force: boolean) =>
      void getLearningApi()
        .then(async (api) => {
          const child = await api.getChild();
          if (child) await syncOutbox(api, child.id, { force });
        })
        .catch(() => {});

    send(true);
    const stop = startOutboxSyncLoop(send);
    const onMessage = (event: MessageEvent<{ type?: string } | null>) => {
      if (event.data?.type === "STELLARA_SYNC_OUTBOX") send(true);
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () => {
      stop();
      navigator.serviceWorker?.removeEventListener("message", onMessage);
    };
  }, []);
  return null;
}
