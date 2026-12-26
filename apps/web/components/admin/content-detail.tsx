"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import {
  canEditRow,
  canWriteDrafts,
  emptyItemDraft,
  getContentStudioApi,
  type ContentRecord,
} from "../../lib/admin/content";

import { ContentBadge } from "./content-library";
import { ContentWorkflow } from "./content-workflow";
import { ItemEditor, QuestionPreview } from "./item-editor";
import { useStaff } from "./staff-context";
import { StructuredAnswerFields } from "./structured-question";

const editable = ["draft", "changes_requested", "approved"];

/** Shows reviewers the marked answer. The preview alone hides it, as a child would see it. */
function AnswerKey({ question }: { question: ContentRecord["draft"]["question"] }) {
  if (question.type === "numeric") return <p>{question.answer || "Not set"}</p>;
  if (question.type === "single_choice" || question.type === "multi_choice")
    return (
      <p>
        {question.options
          .filter((option) => question.correctIds.includes(option.id))
          .map((option) => option.text)
          .join(", ") || "Not set"}
      </p>
    );
  return (
    <fieldset disabled>
      <StructuredAnswerFields question={question} onChange={() => undefined} />
    </fieldset>
  );
}

export function ContentDetail({ kind }: { kind: "item" | "lesson" }) {
  const { api, session } = useStaff();
  const { role, userId } = session;
  const router = useRouter();
  const id = useSearchParams().get("id") ?? "";
  const key = `${api.mode}:${role}:${userId}:${kind}:${id}`;
  const isNew = kind === "item" && !id && canWriteDrafts(session);
  const [loaded, setLoaded] = useState<{
    key: string;
    record: ContentRecord | null;
    message: string;
  } | null>(null);
  const [dirty, setDirty] = useState(false);
  const record = loaded?.key === key ? loaded.record : null;
  const message = loaded?.key === key ? loaded.message : "Loading content…";

  useEffect(() => {
    if (isNew) return;
    let active = true;
    void getContentStudioApi(api.mode)
      .then((studio) => studio.getRecord({ role, userId }, id))
      .then(
        (next) => {
          if (!active) return;
          const found = next.summary.kind === kind;
          setLoaded({
            key,
            record: found ? next : null,
            message: found ? "" : "This content could not be found.",
          });
        },
        (failure: Error) => {
          if (active) setLoaded({ key, record: null, message: failure.message });
        },
      );
    return () => {
      active = false;
    };
  }, [api.mode, id, isNew, kind, key, role, userId]);

  if (isNew)
    return (
      <ItemEditor
        key={key}
        initial={emptyItemDraft()}
        onSaved={(next) =>
          router.replace(`/admin/content/item/?id=${encodeURIComponent(next.draft.id)}`)
        }
      />
    );
  const update = (next: ContentRecord) => setLoaded({ key, record: next, message: "" });
  if (!record)
    return (
      <div className="flex max-w-3xl flex-col gap-6">
        <Link href="/admin/content/" className="text-sm text-primary underline">
          ← Content library
        </Link>
        <p role="status">{message}</p>
      </div>
    );
  const { summary, draft } = record;
  if (canEditRow(session, summary) && editable.includes(summary.status))
    return (
      <div className="flex flex-col gap-6">
        <ItemEditor
          key={key}
          initial={draft}
          status={summary.status}
          onSaved={update}
          onDirty={setDirty}
        />
        <ContentWorkflow record={record} dirty={dirty} onChange={update} />
      </div>
    );
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link href="/admin/content/" className="self-start text-sm text-primary underline">
        ← Content library
      </Link>
      <header>
        <ContentBadge status={summary.status} />
        <h1 className="mt-4 font-heading text-3xl font-bold">{summary.title}</h1>
      </header>
      <dl className="grid grid-cols-2 gap-6 rounded-2xl border border-line bg-surface p-6">
        {[
          ["Subject", summary.subject],
          ["Topic", summary.topic],
          ["Year", summary.year],
          ["Version", `v${summary.version}`],
          ["Owner", summary.ownerName],
          ["Purpose", summary.purpose.replaceAll("_", " ")],
          ...(kind === "item"
            ? [
                ["Difficulty", draft.difficulty],
                ["Source", (draft.provenance || "Not set").replaceAll("_", " ")],
              ]
            : []),
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="mt-1 font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {kind === "item" ? (
        <>
          <QuestionPreview draft={draft} />
          <section
            aria-label="Answer and explanation"
            className="grid gap-3 rounded-xl border border-line bg-surface p-5"
          >
            <h2 className="font-heading text-xl font-bold">Answer and explanation</h2>
            <AnswerKey question={draft.question} />
            <p className="whitespace-pre-wrap break-words">{draft.explanation}</p>
          </section>
          <ContentWorkflow record={record} onChange={update} />
        </>
      ) : (
        <p className="rounded-xl border border-line p-4 text-sm text-muted">
          This record is available as a read-only preview.
        </p>
      )}
    </div>
  );
}
