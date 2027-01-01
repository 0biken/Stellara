import type { AnswerResult, ChildResponse, LearningApi, StartedSet } from "../learning/types";
import type { DownloadedPackRecord, StellaraOfflineDB } from "./db";

/**
 * Practice from a downloaded pack (KID-05). The pack holds the answers, so the
 * phone can mark at once; the server scores the same answers later, at low
 * confidence (02 §3.4).
 */
interface PackEntry {
  item: StartedSet["items"][number];
  explanation: string;
  hint?: string;
  answer: { option_id?: string; value?: string | number };
}

interface PackData {
  set_ids: string[];
  items: PackEntry[];
}

const data = (pack: DownloadedPackRecord) => pack.pack_data as PackData;
const expiresAt = (pack: DownloadedPackRecord) =>
  (pack.manifest as { expires_at: number }).expires_at;

async function unusedSet(db: StellaraOfflineDB, childId: string, topicId: string, now: number) {
  const packs = await db.downloaded_packs.where("child_id").equals(childId).toArray();
  for (const pack of packs.sort((a, b) => a.created_at - b.created_at)) {
    if (pack.topic_id !== topicId || !(expiresAt(pack) > now)) continue;
    const index = data(pack).set_ids.findIndex((id) => !pack.used_set_ids?.includes(id));
    if (index >= 0) return { pack, index };
  }
  return null;
}

export async function hasOfflineSet(
  db: StellaraOfflineDB,
  childId: string,
  topicId: string,
  now = Date.now(),
): Promise<boolean> {
  return (await unusedSet(db, childId, topicId, now)) !== null;
}

/** Downloads a pack for a topic and remembers the topic's name for offline use. */
export async function savePack(
  api: LearningApi,
  db: StellaraOfflineDB,
  topic: { id: string; title: string },
): Promise<void> {
  if (!api.downloadPack) throw new Error("NOT_AVAILABLE");
  const packId = await api.downloadPack(topic.id);
  await db.downloaded_packs.update(packId, { topic_title: topic.title });
}

/** Takes the next unused set from a pack, or null when there is none. */
export async function takeOfflineSet(
  db: StellaraOfflineDB,
  childId: string,
  topicId: string,
  now = Date.now(),
): Promise<{ set: StartedSet; title: string } | null> {
  return db.transaction("rw", db.downloaded_packs, async () => {
    const found = await unusedSet(db, childId, topicId, now);
    if (!found) return null;
    const { pack, index } = found;
    const { set_ids, items } = data(pack);
    const size = items.length / set_ids.length;
    const setId = set_ids[index]!;
    await db.downloaded_packs.update(pack.id, {
      used_set_ids: [...(pack.used_set_ids ?? []), setId],
      last_accessed_at: now,
    });
    return {
      set: {
        set_id: setId,
        kind: "practice" as const,
        offline: true,
        items: items.slice(index * size, (index + 1) * size).map((entry) => entry.item),
      },
      title: pack.topic_title ?? "",
    };
  });
}

const sameNumber = (given: unknown, expected: string | number) => {
  const text = String(given).replace(/\s+/g, "");
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(text) && Number(text) === Number(expected);
};

/**
 * Marks one answer from the pack. Covers the two question types the child screens
 * show (single choice and numeric); returns null when the pack cannot mark it.
 */
export async function markFromPack(
  db: StellaraOfflineDB,
  childId: string,
  answer: { client_id: string; set_id: string; item_id: string; response: ChildResponse },
): Promise<AnswerResult | null> {
  const packs = await db.downloaded_packs.where("child_id").equals(childId).toArray();
  const pack = packs.find((p) => data(p).set_ids.includes(answer.set_id));
  const entry = pack && data(pack).items.find((e) => e.item.id === answer.item_id);
  if (!entry) return null;
  const { option_id, value } = entry.answer;
  const is_correct =
    option_id !== undefined
      ? answer.response.choice === option_id
      : value !== undefined && sameNumber(answer.response.value, value);
  return {
    client_id: answer.client_id,
    is_correct,
    scored: false,
    explanation_html: entry.explanation,
    ...(!is_correct && entry.hint ? { hint_html: entry.hint } : {}),
    stardust: 0,
  };
}
