import { getOfflineDb } from "../offline/db";
import { drainOutbox, enqueueAnswer } from "../offline/outbox";

import { LearningError, type LearningApi, type SubmitOutcome, type SubmittedAnswer } from "./types";

/**
 * The one way answers reach the server. Each is saved on the phone first, then
 * sent; whatever cannot be sent waits in the outbox for the next connection.
 */
export type SyncListener = (outcome: SubmitOutcome, answers: SubmittedAnswer[]) => void;

/** `waiting`: saved, not sent yet. `rejected`: the server will never take it. */
export type SendStatus = "sent" | "waiting" | "rejected";

const listeners = new Set<SyncListener>();

export function onSynced(listener: SyncListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const notify: SyncListener = (outcome, answers) => {
  for (const listener of listeners) listener(outcome, answers);
};

let queue: Promise<unknown> = Promise.resolve();

/** Sends this child's saved answers. Runs one at a time in a tab. */
export function syncOutbox(
  api: LearningApi,
  childId: string,
  options: { force?: boolean } = {},
): Promise<void> {
  const run = queue.then(async () => {
    // The session decides whose answers the server accepts: never send another child's.
    if ((await api.getChild())?.id !== childId) return;
    await drainOutbox(getOfflineDb(), api, { childId, onSent: notify, ...options });
  });
  queue = run.catch(() => {});
  return run;
}

async function sendDirectly(api: LearningApi, answers: SubmittedAnswer[]): Promise<SendStatus> {
  try {
    const outcome = await api.submit({
      responses: answers,
      device_clock: new Date().toISOString(),
    });
    notify(outcome, answers);
    return "sent";
  } catch (error) {
    return error instanceof LearningError && !error.retryable ? "rejected" : "waiting";
  }
}

/**
 * Saves `answer`, then tries to send everything waiting. `earlier` are the
 * screen's unsent answers, resent directly if this phone has no IndexedDB.
 */
export async function sendAnswer(
  api: LearningApi,
  childId: string,
  answer: SubmittedAnswer,
  earlier: SubmittedAnswer[] = [],
): Promise<SendStatus> {
  let id: string;
  try {
    id = await enqueueAnswer(getOfflineDb(), childId, answer);
  } catch {
    return sendDirectly(api, [...earlier, answer]);
  }
  await syncOutbox(api, childId, { force: true });
  const status = (await getOfflineDb().outbox.get(id))?.status;
  if (status === "sent") return "sent";
  return status === "actionable_error" ? "rejected" : "waiting";
}

/**
 * For a resumed set: queues any unsent answer the outbox does not hold, and
 * returns the ids that have already been sent.
 */
export async function reconcile(
  childId: string,
  answers: SubmittedAnswer[],
): Promise<ReadonlySet<string>> {
  const sent = new Set<string>();
  try {
    const db = getOfflineDb();
    for (const answer of answers) {
      const record = await db.outbox.get(`${childId}:${answer.client_id}`);
      if (!record) await enqueueAnswer(db, childId, answer);
      else if (record.status === "sent") sent.add(answer.client_id);
    }
  } catch {
    // No IndexedDB: the draft's own list is resent with the next answer.
  }
  return sent;
}
