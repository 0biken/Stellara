import { FunctionsHttpError, type SupabaseClient } from "@supabase/supabase-js";

import type {
  ContentRecord,
  ContentStudioApi,
  ContentSummary,
  ItemDraft,
  TopicOption,
} from "./content";

type ServerSummary = Omit<ContentSummary, "ownerName">;
type ServerRecord = Omit<ContentRecord, "summary"> & { summary: ServerSummary };

const messages: Record<string, string> = {
  CONTENT_CHANGED: "This draft changed since you opened it. Copy your edits before reopening it.",
  WRONG_STATUS: "This question has moved to another stage. Reopen it to see where it is.",
  TOPIC_LOCKED: "A published question must stay in its topic. Create a new question instead.",
  SELF_REVIEW: "You edited this question, so another person must review it.",
  NOT_FOUND: "This content could not be found.",
  FORBIDDEN: "You do not have permission to do this.",
  MFA_REQUIRED: "Confirm your second sign-in step under Account security, then try again.",
  UNAUTHORIZED: "Your session has ended. Sign in again; copy any unsaved edits first.",
  INVALID_REQUEST: "Some details are missing or not valid. Check them and try again.",
};

export function createLiveContentApi(client: SupabaseClient): ContentStudioApi {
  async function invoke<T>(action: string, body: object = {}): Promise<T> {
    const { data, error } = await client.functions.invoke("admin", {
      body: { ...body, action: `content-${action}` },
    });
    if (!error) return data as T;
    if (!(error instanceof FunctionsHttpError))
      throw new Error("The server could not be reached. Your edits are still here; try again.");
    const envelope = (await (error.context as Response).json().catch(() => null)) as {
      error?: { code?: string; problems?: string[] };
    } | null;
    const { code = "", problems } = envelope?.error ?? {};
    if (code === "NOT_READY" && problems?.length) throw new Error(problems.join(" "));
    throw new Error(messages[code] ?? "The request failed. Try again in a moment.");
  }
  // Staff records hold no names, so people are told apart by the start of their ID.
  const named = (row: ServerSummary, userId?: string): ContentSummary => ({
    ...row,
    ownerName: row.ownerId === userId ? "You" : `Staff ${row.ownerId.slice(0, 8)}`,
  });
  const record = (value: ServerRecord, userId: string): ContentRecord => ({
    ...value,
    summary: named(value.summary, userId),
  });
  const wire = ({ id: _id, revision: _revision, ...draft }: ItemDraft) => draft;

  return {
    mode: "live",
    listTopics: () => invoke<TopicOption[]>("topics"),
    async listContent(filters, signal, userId) {
      if (filters.kind === "lesson") return { rows: [], total: 0, page: 1, pages: 1 };
      const page = await invoke<{
        rows: ServerSummary[];
        total: number;
        page: number;
        pages: number;
      }>("list", { filters });
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      return { ...page, rows: page.rows.map((row) => named(row, userId)) };
    },
    async getRecord(actor, id) {
      return record(await invoke<ServerRecord>("get", { id }), actor.userId);
    },
    async saveItemDraft(actor, draft) {
      const target = draft.id ? { id: draft.id, revision: draft.revision } : {};
      const saved = await invoke<ServerRecord>("save", { ...target, draft: wire(draft) });
      return record(saved, actor.userId);
    },
    async act(actor, { id, revision }, action) {
      const target = { id, revision };
      const call = (name: string, extra: object = {}) =>
        invoke<ServerRecord>(name, { ...target, ...extra });
      const send = () => {
        switch (action.type) {
          case "review":
            return call("review", {
              decision: action.decision,
              answer_verified: action.answerVerified,
              comment: action.comment,
            });
          case "retire":
            return call("retire", { reason: action.reason });
          default:
            return call(action.type);
        }
      };
      return record(await send(), actor.userId);
    },
    async approveTopic({ topicId, year, reference }) {
      await invoke("topic-approve", { topic_id: topicId, year, reference });
    },
  };
}
