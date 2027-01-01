import { getOfflineDb, loadChildDraft, saveChildDraft } from "../offline/db";

import { LearningError, type LearningApi, type LessonData, type SkyData } from "./types";

/**
 * Keeps the child's last sky and the lessons they have opened, and serves them
 * only when there is no connection (04 §7). Neither holds answers.
 */
export function withOfflineCache(api: LearningApi): LearningApi {
  const childId = async () => (await api.getChild())?.id;
  const offline = (error: unknown) => error instanceof LearningError && error.network;

  return {
    ...api,
    async getSky() {
      const id = await childId();
      try {
        const sky = await api.getSky();
        if (id) saveChildDraft(getOfflineDb(), id, "cache.sky", sky).catch(() => {});
        return sky;
      } catch (error) {
        const saved =
          id && offline(error)
            ? await loadChildDraft<SkyData>(getOfflineDb(), id, "cache.sky").catch(() => null)
            : null;
        if (saved) return saved;
        throw error;
      }
    },
    async getLesson(topicId) {
      const id = await childId();
      const key = `cache.lesson.${topicId}`;
      try {
        const lesson = await api.getLesson(topicId);
        if (id) saveChildDraft(getOfflineDb(), id, key, lesson).catch(() => {});
        return lesson;
      } catch (error) {
        const saved =
          id && offline(error)
            ? await loadChildDraft<LessonData>(getOfflineDb(), id, key).catch(() => null)
            : null;
        if (saved) return saved;
        throw error;
      }
    },
  };
}
