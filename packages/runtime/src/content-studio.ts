import { publishedItemSchema } from "@stellara/content-schema/server";
import { z } from "zod";

const text = (max: number) => z.string().max(max);
const option = z.object({ id: z.string().min(1).max(64), text: text(500) });
const options = z.array(option).max(12);
const ref = z.string().max(64);

/** A staff draft as the editor sends it. Fields may be blank; their shapes may not vary. */
export const studioDraftSchema = z.object({
  title: text(200),
  stem: text(4000),
  hint: text(2000),
  explanation: text(4000),
  year: z.enum(["P4", "P5", "P6"]),
  topicId: z.union([z.literal(""), z.uuid().transform((value) => value.toLowerCase())]),
  purpose: z.enum(["practice", "placement", "lesson_check"]),
  difficulty: z.enum(["easy", "standard", "hard"]),
  provenance: z.enum(["", "original", "licensed", "public_domain"]),
  licenceRef: text(500),
  question: z.discriminatedUnion("type", [
    z.object({ type: z.literal("single_choice"), options, correctIds: z.array(ref).max(1) }),
    z.object({ type: z.literal("multi_choice"), options, correctIds: z.array(ref).max(12) }),
    z.object({ type: z.literal("numeric"), answer: text(40) }),
    z.object({
      type: z.literal("ordering"),
      options,
      answer: z.object({ option_ids: z.array(ref).max(12) }),
    }),
    z.object({
      type: z.literal("match"),
      left: options,
      right: options,
      answer: z.object({ pairs: z.array(z.object({ left_id: ref, right_id: ref })).max(12) }),
    }),
    z.object({
      type: z.literal("cloze"),
      slots: z.array(z.object({ id: z.string().min(1).max(64), options })).max(12),
      answer: z.object({ slots: z.array(z.object({ slot_id: ref, option_id: ref })).max(12) }),
    }),
  ]),
});
export type StudioDraft = z.infer<typeof studioDraftSchema>;

const decimal = /^-?(\d+\.?\d*|\.\d+)$/;

function questionFields(question: StudioDraft["question"]) {
  switch (question.type) {
    case "single_choice":
      return { options: question.options, answer: { option_id: question.correctIds[0] } };
    case "multi_choice":
      return { options: question.options, answer: { option_ids: question.correctIds } };
    case "numeric":
      return { answer: { value: String(Number(question.answer.trim())) } };
    case "ordering":
      return { options: question.options, answer: question.answer };
    case "match":
      return { left: question.left, right: question.right, answer: question.answer };
    case "cloze":
      return { slots: question.slots, answer: question.answer };
  }
}

function optionLists(question: StudioDraft["question"]) {
  switch (question.type) {
    case "numeric":
      return [];
    case "match":
      return [question.left, question.right];
    case "cloze":
      return question.slots.map((slot) => slot.options);
    default:
      return [question.options];
  }
}

interface PublicationMeta {
  id: string;
  version: number;
  authorId: string;
  reviewerId: string;
  verifiedAt: string;
}

function toItem(draft: StudioDraft, meta: PublicationMeta) {
  return {
    id: meta.id,
    version: meta.version,
    topic_id: draft.topicId,
    type: draft.question.type,
    stem: draft.stem,
    stimulus_id: null,
    explanation: draft.explanation,
    ...(draft.hint.trim() ? { hint: draft.hint } : {}),
    difficulty: draft.difficulty,
    tags: [],
    purpose: draft.purpose,
    curriculum_edition: "revised_2025",
    media: [],
    exposure_count: 0,
    provenance: draft.provenance,
    ...(draft.licenceRef.trim() ? { licence_ref: draft.licenceRef } : {}),
    author_id: meta.authorId,
    reviewer_id: meta.reviewerId,
    answer_verified_at: meta.verifiedAt,
    status: "published",
    ...questionFields(draft.question),
  };
}

/** What still has to be filled in before a reviewer sees the question. Empty means ready. */
export function submissionProblems(draft: StudioDraft): string[] {
  const problems: string[] = [];
  const need = (ok: unknown, message: string) => {
    if (!ok) problems.push(message);
  };
  need(draft.title.trim(), "Add a title.");
  need(draft.stem.trim(), "Write the question.");
  need(draft.explanation.trim(), "Add an explanation.");
  need(draft.topicId, "Choose a topic.");
  need(draft.provenance, "Say where the question came from.");
  need(
    draft.provenance !== "licensed" || draft.licenceRef.trim(),
    "Add the licence reference for licensed content.",
  );
  const lists = optionLists(draft.question);
  need(
    lists.every((list) => list.length >= 2),
    "Add at least two options.",
  );
  need(
    lists.flat().every((entry) => entry.text.trim()),
    "Fill in or remove blank options.",
  );
  if (draft.question.type === "numeric")
    need(
      decimal.test(draft.question.answer.trim()),
      "Write the answer as a plain number, such as 12 or 0.5.",
    );
  if (draft.question.type === "single_choice" || draft.question.type === "multi_choice")
    need(draft.question.correctIds.length, "Mark the correct answer.");
  if (problems.length) return problems;
  const placeholder = "00000000-0000-4000-8000-00000000000";
  const parsed = publishedItemSchema.safeParse(
    toItem(draft, {
      id: `${placeholder}1`,
      version: 1,
      authorId: `${placeholder}2`,
      reviewerId: `${placeholder}3`,
      verifiedAt: "2026-01-01T00:00:00Z",
    }),
  );
  return parsed.success ? [] : [...new Set(parsed.error.issues.map((issue) => issue.message))];
}

const formula = /\$[^$]+\$|\\[a-zA-Z([]/;
/** Formats that components/child/question-view.tsx can show. */
const childFormats = new Set(["single_choice", "numeric"]);

/** Everything about the question itself that stops it going live. Topic approval is separate. */
export function publicationProblems(draft: StudioDraft): string[] {
  const problems = submissionProblems(draft);
  if (!childFormats.has(draft.question.type))
    problems.push("Children's screens cannot show this question format yet.");
  const written = [
    draft.stem,
    draft.hint,
    draft.explanation,
    ...optionLists(draft.question)
      .flat()
      .map((entry) => entry.text),
  ];
  if (written.some((value) => formula.test(value)))
    problems.push("Formulas cannot be shown to children yet. Write them in plain text.");
  return problems;
}

/** Splits an approved draft into the public document and its private answer key. */
export function publishedItem(draft: StudioDraft, meta: PublicationMeta) {
  const { answer, ...document } = publishedItemSchema.parse(toItem(draft, meta));
  return { document, answer };
}
