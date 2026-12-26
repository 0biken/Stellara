import { describe, expect, it } from "vitest";

import {
  publicationProblems,
  publishedItem,
  studioDraftSchema,
  submissionProblems,
  type StudioDraft,
} from "../src/content-studio.js";

const options = [
  { id: "a", text: "Seven" },
  { id: "b", text: "Eight" },
];
const draft: StudioDraft = {
  title: "Adding mangoes",
  stem: "What is 3 + 4?",
  hint: "",
  explanation: "Count on four from three.",
  year: "P5",
  topicId: "72000000-0000-4000-8000-000000000004",
  purpose: "practice",
  difficulty: "easy",
  provenance: "original",
  licenceRef: "",
  question: { type: "single_choice", options, correctIds: ["a"] },
};
const formats: StudioDraft["question"][] = [
  draft.question,
  { type: "multi_choice", options, correctIds: ["a", "b"] },
  { type: "numeric", answer: "7" },
  { type: "ordering", options, answer: { option_ids: ["b", "a"] } },
  {
    type: "match",
    left: options,
    right: options,
    answer: {
      pairs: [
        { left_id: "a", right_id: "b" },
        { left_id: "b", right_id: "a" },
      ],
    },
  },
  {
    type: "cloze",
    slots: [{ id: "blank", options }],
    answer: { slots: [{ slot_id: "blank", option_id: "a" }] },
  },
];
const meta = {
  id: "10000000-0000-4000-8000-000000000001",
  version: 2,
  authorId: "10000000-0000-4000-8000-000000000002",
  reviewerId: "10000000-0000-4000-8000-000000000003",
  verifiedAt: "2026-12-26T09:00:00Z",
};

describe("content studio drafts", () => {
  it.each(formats)("accepts a complete $type question for review", (question) => {
    expect(submissionProblems({ ...draft, question })).toEqual([]);
  });

  it("allows only formats children can see to be published", () => {
    const publishable = formats
      .filter((question) => publicationProblems({ ...draft, question }).length === 0)
      .map((question) => question.type);
    expect(publishable).toEqual(["single_choice", "numeric"]);
  });

  it("names everything missing from a blank draft", () => {
    const blank: StudioDraft = {
      ...draft,
      title: " ",
      stem: "",
      explanation: "",
      topicId: "",
      provenance: "",
      question: { type: "single_choice", options: [], correctIds: [] },
    };
    expect(submissionProblems(studioDraftSchema.parse(blank))).toEqual([
      "Add a title.",
      "Write the question.",
      "Add an explanation.",
      "Choose a topic.",
      "Say where the question came from.",
      "Add at least two options.",
      "Mark the correct answer.",
    ]);
  });

  it("refuses answers that point at nothing", () => {
    const question = { type: "single_choice" as const, options, correctIds: ["gone"] };
    expect(submissionProblems({ ...draft, question })).toEqual(["Answer must reference an option"]);
  });

  it("requires a licence reference for licensed work", () => {
    expect(submissionProblems({ ...draft, provenance: "licensed" })).toHaveLength(1);
    expect(
      submissionProblems({ ...draft, provenance: "licensed", licenceRef: "Agreement 4" }),
    ).toEqual([]);
  });

  it.each(["", "1,000", "7 mangoes", "."])("rejects the numeric answer %j", (answer) => {
    expect(submissionProblems({ ...draft, question: { type: "numeric", answer } })).toHaveLength(1);
  });

  it.each(["$\\frac{1}{2}$", "\\frac{1}{2}", "Work out $3 + 4$"])(
    "holds back the formula %s without blocking review",
    (stem) => {
      expect(submissionProblems({ ...draft, stem })).toEqual([]);
      expect(publicationProblems({ ...draft, stem })).toHaveLength(1);
    },
  );

  it("does not mistake a price for a formula", () => {
    expect(publicationProblems({ ...draft, stem: "A pen costs $3. What do 2 cost?" })).toEqual([]);
  });

  it("keeps the answer key out of the published document", () => {
    const question = { type: "numeric" as const, answer: " 7.50 " };
    const { document, answer } = publishedItem({ ...draft, question }, meta);
    expect(answer).toEqual({ value: "7.5" });
    expect(document).not.toHaveProperty("answer");
    expect(document).toMatchObject({
      version: 2,
      status: "published",
      author_id: meta.authorId,
      reviewer_id: meta.reviewerId,
    });
    expect(document).not.toHaveProperty("hint");
  });
});
