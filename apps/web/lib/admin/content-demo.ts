import {
  canEditRow,
  canPublish,
  canReview,
  canWriteDrafts,
  emptyItemDraft,
  emptyQuestion,
  filterContent,
  itemTypes,
  type ContentRecord,
  type ContentStudioApi,
  type ContentSummary,
  type DraftActor,
  type DraftOption,
  type DraftQuestion,
  type EditorialStatus,
  type ItemDraft,
  type ReviewEntry,
  type TopicOption,
} from "./content";

const topics = ["Fractions", "Angles", "Reading comprehension", "Vocabulary"];
const statuses: EditorialStatus[] = [
  "draft",
  "in_review",
  "changes_requested",
  "approved",
  "published",
  "retired",
];
const fixtures: ContentSummary[] = Array.from({ length: 64 }, (_, index) => ({
  id: `demo-content-${String(index + 1).padStart(3, "0")}`,
  kind: index >= 54 ? "lesson" : "item",
  title:
    index >= 54
      ? `Understanding ${topics[index % 4]?.toLowerCase()}`
      : `${["Sharing a market basket", "Finding the missing angle", "A visit to the library", "Choosing the right word"][index % 4]} · ${index + 1}`,
  year: index % 3 === 0 ? "P6" : "P5",
  subject: index % 4 < 2 ? "Mathematics" : "English",
  topic: topics[index % 4]!,
  type: index >= 54 ? "lesson" : itemTypes[index % itemTypes.length]!,
  purpose: index % 5 === 0 ? "placement" : index % 5 === 1 ? "lesson_check" : "practice",
  status: statuses[index % statuses.length]!,
  version: (index % 3) + 1,
  ownerId: index % 2 === 0 ? "demo-author" : "demo-publisher",
  ownerName: index % 2 === 0 ? "Amara Okafor" : "Tunde Bello",
  updatedAt: `2026-11-${String(19 - (index % 8)).padStart(2, "0")}T09:30:00Z`,
}));

function validateAnswers(question: DraftQuestion) {
  const filled = (options: DraftOption[], id: string) =>
    options.some((option) => option.id === id && option.text.trim());
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  switch (question.type) {
    case "numeric":
      return;
    case "ordering": {
      const ids = question.answer.option_ids;
      if (unique(ids) && ids.every((id) => filled(question.options, id))) return;
      break;
    }
    case "match": {
      const { pairs } = question.answer;
      if (
        unique(pairs.map((pair) => pair.left_id)) &&
        unique(pairs.map((pair) => pair.right_id)) &&
        pairs.every(
          (pair) => filled(question.left, pair.left_id) && filled(question.right, pair.right_id),
        )
      )
        return;
      break;
    }
    case "cloze": {
      const { slots } = question.answer;
      if (
        unique(slots.map((answer) => answer.slot_id)) &&
        slots.every((answer) => {
          const slot = question.slots.find(({ id }) => id === answer.slot_id);
          return slot && filled(slot.options, answer.option_id);
        })
      )
        return;
      break;
    }
    default: {
      const { correctIds, options } = question;
      if (
        (question.type !== "single_choice" || correctIds.length <= 1) &&
        unique(correctIds) &&
        correctIds.every((id) => filled(options, id))
      )
        return;
    }
  }
  throw new Error("Each answer must refer to a filled option and cannot repeat a reference.");
}
export function createDemoContentApi(): ContentStudioApi {
  const rows = structuredClone(fixtures);
  const drafts = new Map<string, ItemDraft>();
  const editors = new Map<string, string[]>();
  const reviews = new Map<string, ReviewEntry[]>();
  const live = new Map<string, number>();
  const topicOptions: TopicOption[] = topics.map((title, index) => ({
    id: `demo-topic-${index + 1}`,
    title,
    subject: index < 2 ? "Mathematics" : "English",
    strand: "Demo",
    approvedYear: index === 0 ? "P5" : null,
  }));
  const draftFor = (row: ContentSummary): ItemDraft =>
    drafts.get(row.id) ?? {
      ...emptyItemDraft(),
      id: row.id,
      title: row.title,
      year: row.year,
      subject: row.subject,
      topic: row.topic,
      topicId: topicOptions.find((topic) => topic.title === row.topic)?.id ?? "",
      purpose: row.purpose,
      question: emptyQuestion(row.type === "lesson" ? "single_choice" : row.type),
    };
  const find = (id: string) => {
    const row = rows.find((entry) => entry.id === id);
    if (!row) throw new Error("This content could not be found.");
    return row;
  };
  const record = (row: ContentSummary): ContentRecord => {
    const draft = draftFor(row);
    const topicApproved = topicOptions.some(
      (topic) => topic.id === draft.topicId && topic.approvedYear,
    );
    return structuredClone({
      summary: row,
      draft,
      topicApproved,
      editorIds: editors.get(row.id) ?? [row.ownerId],
      liveVersion: live.get(row.id) ?? (row.status === "published" ? row.version : null),
      problems: topicApproved ? [] : ["The topic has no recorded academic approval."],
      reviews: reviews.get(row.id) ?? [],
    });
  };
  const deny = () => new Error("You do not have permission to do this.");
  return {
    mode: "demo",
    async listTopics() {
      return structuredClone(topicOptions);
    },
    async listContent(filters, signal) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      return structuredClone(filterContent(rows, filters));
    },
    async getRecord(_actor, id) {
      return record(find(id));
    },
    async saveItemDraft(actor, draft) {
      const current = draft.id ? find(draft.id) : undefined;
      if (
        !canWriteDrafts(actor) ||
        (current &&
          (!canEditRow(actor, current) ||
            !["draft", "changes_requested", "approved"].includes(current.status)))
      )
        throw new Error("You do not have permission to edit this draft.");
      if (current && draftFor(current).revision !== draft.revision)
        throw new Error(
          "This draft changed since you opened it. Copy your edits before reopening it.",
        );
      validateAnswers(draft.question);
      const topic = topicOptions.find((entry) => entry.id === draft.topicId);
      const saved = structuredClone({
        ...draft,
        id: draft.id || crypto.randomUUID(),
        revision: draft.revision + 1,
        subject: topic?.subject ?? "",
        topic: topic?.title ?? "",
      });
      const row: ContentSummary = {
        id: saved.id,
        kind: "item",
        title: saved.title.trim() || "Untitled question",
        year: saved.year,
        subject: saved.subject,
        topic: saved.topic,
        type: saved.question.type,
        purpose: saved.purpose,
        status: !current || current.status === "approved" ? "draft" : current.status,
        version: current?.version ?? 1,
        ownerId: current?.ownerId ?? actor.userId,
        ownerName: current?.ownerName ?? "You",
        updatedAt: new Date().toISOString(),
      };
      drafts.set(saved.id, saved);
      editors.set(saved.id, [
        ...new Set([row.ownerId, ...(editors.get(saved.id) ?? []), actor.userId]),
      ]);
      if (current) rows[rows.indexOf(current)] = row;
      else rows.unshift(row);
      return record(row);
    },
    async act(actor, { id, revision }, action) {
      const row = find(id);
      const draft = draftFor(row);
      const from = (...allowed: EditorialStatus[]) => {
        if (!allowed.includes(row.status))
          throw new Error("This question has moved to another stage.");
      };
      if (draft.revision !== revision) throw new Error("This draft changed since you opened it.");
      switch (action.type) {
        case "submit":
          if (!canEditRow(actor, row)) throw deny();
          from("draft", "changes_requested");
          row.status = "in_review";
          break;
        case "review":
          if (!canReview(actor)) throw deny();
          from("in_review");
          if (record(row).editorIds.includes(actor.userId))
            throw new Error("You edited this question, so another person must review it.");
          if (action.decision === "approve" && !action.answerVerified)
            throw new Error("Confirm the answer before approving.");
          row.status = action.decision === "approve" ? "approved" : "changes_requested";
          reviews.set(id, [
            {
              reviewerId: actor.userId,
              version: row.version,
              decision: row.status as ReviewEntry["decision"],
              comment: action.comment,
              createdAt: new Date().toISOString(),
            },
            ...(reviews.get(id) ?? []),
          ]);
          break;
        case "publish": {
          if (!canPublish(actor)) throw deny();
          from("approved");
          const { problems } = record(row);
          if (problems.length) throw new Error(problems.join(" "));
          row.status = "published";
          live.set(id, row.version);
          break;
        }
        case "retire":
          if (!canPublish(actor)) throw deny();
          if (record(row).liveVersion === null) from();
          live.delete(id);
          row.status = "retired";
          break;
        case "revise":
          if (!canEditRow(actor, row)) throw deny();
          from("published", "retired");
          if (row.status === "published") live.set(id, row.version);
          row.version += 1;
          row.status = "draft";
      }
      drafts.set(id, { ...draft, revision: revision + 1 });
      return record(row);
    },
    async approveTopic({ topicId, year }) {
      const topic = topicOptions.find((entry) => entry.id === topicId);
      if (topic) topic.approvedYear = year;
    },
  };
}

export const demoContentApi = createDemoContentApi();
