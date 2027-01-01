import "fake-indexeddb/auto";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { PracticeScreen } from "../components/child/practice-screen";
import { syncOutbox } from "../lib/learning/sync";
import { LearningError, type LearningApi } from "../lib/learning/types";
import { getOfflineDb } from "../lib/offline/db";

const net = vi.hoisted(() => ({ online: false }));
const submit = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("topic=t1") }));
vi.mock("../lib/learning", async () => {
  const types = await import("../lib/learning/types");
  const down = () => Promise.reject(new types.LearningError("NETWORK", true));
  const api = {
    mode: "supabase",
    getChild: async () => ({ id: "kid", first_name: "Tolu" }),
    getSky: down,
    startSet: down,
    submit,
  };
  return { ...types, getLearningApi: async () => api };
});

const api = {
  getChild: async () => ({ id: "kid", first_name: "Tolu" }),
  submit,
} as unknown as LearningApi;

beforeEach(async () => {
  window.localStorage.clear();
  net.online = false;
  submit.mockImplementation(async ({ responses }: { responses: { client_id: string }[] }) => {
    if (!net.online) throw new LearningError("NETWORK", true);
    return {
      results: responses.map(({ client_id }) => ({
        client_id,
        is_correct: true,
        scored: true,
        explanation_html: "",
        stardust: 10,
      })),
      mastery_changes: [],
      stardust_today: 10,
      run_length: 0,
    };
  });
  await getOfflineDb().downloaded_packs.put({
    id: "p1",
    child_id: "kid",
    topic_id: "t1",
    created_at: Date.now(),
    size_bytes: 100,
    last_accessed_at: Date.now(),
    topic_title: "Fractions",
    manifest: { expires_at: Date.now() + 60_000 },
    pack_data: {
      set_ids: ["s1"],
      items: [
        {
          item: {
            id: "i1",
            version: 1,
            type: "single_choice",
            stem: "Which is a half?",
            options: [
              { id: "a", text: "1/2" },
              { id: "b", text: "1/3" },
            ],
          },
          explanation: "One of two equal parts.",
          answer: { option_id: "a" },
        },
      ],
    },
  });
});

it("practises from a pack with no connection, then sends the answer once back", async () => {
  const user = userEvent.setup();
  render(<PracticeScreen />);

  await user.click(await screen.findByRole("button", { name: "1/2" }));
  await user.click(screen.getByRole("button", { name: "Check" }));
  // Marked at once from the pack, although nothing could be sent.
  expect(await screen.findByRole("button", { name: "Next question" })).toBeInTheDocument();
  await waitFor(async () =>
    expect((await getOfflineDb().outbox.toArray())[0]).toMatchObject({
      status: "pending",
      answer: { set_id: "s1", item_id: "i1", key_on_device: true },
    }),
  );

  net.online = true;
  await syncOutbox(api, "kid", { force: true });
  expect((await getOfflineDb().outbox.toArray())[0]!.status).toBe("sent");
  await user.click(screen.getByRole("button", { name: "Next question" }));
  expect((await screen.findAllByText(/10 Stardust/)).length).toBeGreaterThan(0);
});
