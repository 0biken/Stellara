import { FunctionsHttpError, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { defaultFilters, emptyItemDraft } from "../lib/admin/content";
import { createLiveContentApi } from "../lib/admin/content-live";

const author = { userId: "11111111-0000-4000-8000-000000000001", role: "author" } as const;
const summary = {
  id: "q1",
  kind: "item",
  title: "Tens digit",
  ownerId: author.userId,
};
function setup(reply: { data?: unknown; status?: number; error?: object }) {
  const invoke = vi.fn().mockResolvedValue({
    data: reply.data ?? null,
    error: reply.error
      ? new FunctionsHttpError(
          Response.json({ error: reply.error }, { status: reply.status ?? 409 }),
        )
      : null,
  });
  return {
    invoke,
    api: createLiveContentApi({ functions: { invoke } } as unknown as SupabaseClient),
  };
}

describe("live content adapter", () => {
  it("creates without an ID and updates with the revision it opened", async () => {
    const { api, invoke } = setup({ data: { summary, draft: {} } });
    const draft = { ...emptyItemDraft(), title: "Tens digit" };
    expect((await api.saveItemDraft(author, draft)).summary.ownerName).toBe("You");
    const created = invoke.mock.calls[0]![1].body;
    expect(created).toMatchObject({ action: "content-save", draft: { title: "Tens digit" } });
    expect(created).not.toHaveProperty("id");
    expect(created.draft).not.toHaveProperty("revision");
    await api.saveItemDraft(author, { ...draft, id: "q1", revision: 3 });
    expect(invoke.mock.calls[1]![1].body).toMatchObject({ id: "q1", revision: 3 });
  });

  it("sends review decisions with the answer confirmation", async () => {
    const { api, invoke } = setup({ data: { summary, draft: {} } });
    await api.act(
      author,
      { id: "q1", revision: 4 },
      { type: "review", decision: "approve", answerVerified: true, comment: "" },
    );
    expect(invoke).toHaveBeenCalledWith("admin", {
      body: {
        action: "content-review",
        id: "q1",
        revision: 4,
        decision: "approve",
        answer_verified: true,
        comment: "",
      },
    });
  });

  it("explains conflicts and lists what is missing", async () => {
    const conflict = setup({ error: { code: "CONTENT_CHANGED" } });
    await expect(conflict.api.saveItemDraft(author, emptyItemDraft())).rejects.toThrow("changed");
    const unready = setup({
      status: 422,
      error: { code: "NOT_READY", problems: ["Add a title.", "Choose a topic."] },
    });
    await expect(
      unready.api.act(author, { id: "q1", revision: 1 }, { type: "submit" }),
    ).rejects.toThrow("Add a title. Choose a topic.");
    const unknown = setup({ status: 500, error: { code: "SERVER" } });
    await expect(unknown.api.listTopics()).rejects.toThrow("Try again");
  });

  it("does not ask the server for lessons it cannot store yet", async () => {
    const { api, invoke } = setup({});
    expect((await api.listContent({ ...defaultFilters, kind: "lesson" })).total).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
  });
});
