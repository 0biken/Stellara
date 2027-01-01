import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LearningError, type SubmitOutcome, type SubmittedAnswer } from "../lib/learning/types";
import { createOfflineDb, type StellaraOfflineDB } from "../lib/offline/db";
import { drainOutbox, enqueueAnswer } from "../lib/offline/outbox";
import { markFromPack, takeOfflineSet } from "../lib/offline/pack-practice";

const answer = (client_id: string, set_id = "set-1"): SubmittedAnswer => ({
  client_id,
  set_id,
  item_id: `item-${client_id}`,
  item_version: 1,
  response: { choice: "a" },
  hint_shown: false,
  response_ms: 5000,
  recorded_at: "2026-12-29T10:00:00.000Z",
  key_on_device: false,
});
const outcome: SubmitOutcome = {
  results: [],
  mastery_changes: [],
  stardust_today: 0,
  run_length: 0,
};

describe("a saved set survives a reload", () => {
  it("still finds the draft after the module loads again", async () => {
    window.localStorage.setItem("stellara.draft.kid.practice.t", JSON.stringify({ index: 4 }));
    vi.resetModules();
    const session = await import("../lib/learning/session");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(session.loadDraft("kid", "practice.t")).toEqual({ index: 4 });
  });
});

describe("replaying saved answers", () => {
  let db: StellaraOfflineDB;
  beforeEach(() => {
    db = createOfflineDb(`offline_practice_${Math.random()}`);
  });

  it("keeps answers waiting when the child session has ended", async () => {
    const id = await enqueueAnswer(db, "kid", answer("a1"));
    const submit = vi.fn().mockRejectedValue(new LearningError("NO_CHILD_SESSION", false));
    await drainOutbox(db, { submit }, { now: 1000 });
    expect((await db.outbox.get(id))?.status).toBe("pending");
  });

  it("sends each set separately so one closed set cannot block another", async () => {
    await enqueueAnswer(db, "kid", answer("a1", "closed"), 1);
    const open = await enqueueAnswer(db, "kid", answer("b1", "open"), 2);
    const submit = vi.fn(async ({ responses }: { responses: SubmittedAnswer[] }) => {
      if (responses.some((r) => r.set_id === "closed"))
        throw new LearningError("SET_CLOSED", false);
      return outcome;
    });
    await drainOutbox(db, { submit }, { now: 1000 });
    expect((await db.outbox.get(open))?.status).toBe("sent");
  });
});

describe("practising from a downloaded pack", () => {
  const pack = (child_id: string, expires_at: number) => ({
    id: `pack-${child_id}`,
    child_id,
    topic_id: "topic-1",
    created_at: 1,
    size_bytes: 100,
    last_accessed_at: 1,
    topic_title: "Fractions",
    manifest: { expires_at },
    pack_data: {
      set_ids: ["s1", "s2"],
      items: [
        {
          item: { id: "i1", version: 1, type: "single_choice" },
          explanation: "A is right.",
          hint: "Look at A.",
          answer: { option_id: "a" },
        },
        {
          item: { id: "i2", version: 1, type: "numeric" },
          explanation: "Half is 0.5.",
          answer: { value: "0.5" },
        },
      ],
    },
  });

  it("hands out each set once, only to the child it was built for, until it expires", async () => {
    const db = createOfflineDb(`offline_pack_${Math.random()}`);
    await db.downloaded_packs.put(pack("kid", 10_000));

    expect(await takeOfflineSet(db, "sibling", "topic-1", 100)).toBeNull();
    expect((await takeOfflineSet(db, "kid", "topic-1", 100))?.set).toMatchObject({
      set_id: "s1",
      offline: true,
      items: [{ id: "i1" }],
    });
    expect((await takeOfflineSet(db, "kid", "topic-1", 100))?.set.set_id).toBe("s2");
    expect(await takeOfflineSet(db, "kid", "topic-1", 100)).toBeNull();

    await db.downloaded_packs.put(pack("kid", 10_000));
    expect(await takeOfflineSet(db, "kid", "topic-1", 20_000)).toBeNull();
  });

  it("marks single choice and numeric answers without sending them", async () => {
    const db = createOfflineDb(`offline_mark_${Math.random()}`);
    await db.downloaded_packs.put(pack("kid", 10_000));
    const mark = (item_id: string, response: Record<string, unknown>) =>
      markFromPack(db, "kid", { client_id: "c", set_id: "s1", item_id, response });

    expect(await mark("i1", { choice: "a" })).toMatchObject({ is_correct: true, stardust: 0 });
    expect(await mark("i1", { choice: "b" })).toMatchObject({
      is_correct: false,
      hint_html: "Look at A.",
    });
    expect(await mark("i2", { value: " .5 " })).toMatchObject({ is_correct: true });
    expect(await mark("i2", { value: "five" })).toMatchObject({ is_correct: false });
    expect(await mark("missing", { choice: "a" })).toBeNull();
  });
});
