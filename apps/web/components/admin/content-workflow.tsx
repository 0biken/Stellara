"use client";

import { Button } from "@stellara/ui";
import { useState, type ReactNode } from "react";

import {
  canEditRow,
  canPublish,
  canReview,
  getContentStudioApi,
  type ContentAction,
  type ContentRecord,
  type ContentSummary,
} from "../../lib/admin/content";

import { useStaff } from "./staff-context";

const field = "mt-1 w-full rounded-lg border border-line-strong bg-bg px-3 py-2 text-text";
const reasonHelp = "Between 10 and 500 characters.";
const longEnough = (value: string) => value.trim().length >= 10 && value.trim().length <= 500;

/** The steps open to this person for this question, and why any others are closed. */
export function ContentWorkflow({
  record,
  dirty = false,
  onChange,
}: {
  record: ContentRecord;
  dirty?: boolean;
  onChange: (next: ContentRecord) => void;
}) {
  const { api, session } = useStaff();
  const { summary, draft } = record;
  const { status } = summary;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [verified, setVerified] = useState(false);
  const [comment, setComment] = useState("");
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [year, setYear] = useState<ContentSummary["year"]>(draft.year);

  async function run(work: () => Promise<ContentRecord>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await work();
      setVerified(false);
      setComment("");
      setReason("");
      setReference("");
      onChange(next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The request failed. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const act = (action: ContentAction) =>
    run(async () => (await getContentStudioApi(api.mode)).act(session, draft, action));
  const approveTopic = () =>
    run(async () => {
      const studio = await getContentStudioApi(api.mode);
      await studio.approveTopic({ topicId: draft.topicId, year, reference });
      return studio.getRecord(session, draft.id);
    });

  const edits = canEditRow(session, summary);
  const ownWork = record.editorIds.includes(session.userId);
  let step: ReactNode = null;
  if ((status === "draft" || status === "changes_requested") && edits) {
    step = (
      <>
        <p className="text-sm text-muted">
          {dirty
            ? "Save your changes before sending this for review."
            : "Another person will check the question and its answer."}
        </p>
        <Button disabled={busy || dirty} onClick={() => void act({ type: "submit" })}>
          Send for review
        </Button>
      </>
    );
  } else if (status === "in_review" && canReview(session)) {
    step = ownWork ? (
      <p>You edited this question, so another person must review it.</p>
    ) : (
      <>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1"
            checked={verified}
            onChange={(event) => setVerified(event.target.checked)}
          />
          I worked out the answer myself and it matches.
        </label>
        <label>
          Comment for the author
          <textarea
            className={field}
            rows={3}
            maxLength={500}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
          />
          <span className="text-sm text-muted">Needed when you request changes. {reasonHelp}</span>
        </label>
        <div className="flex flex-wrap gap-3">
          <Button
            disabled={busy || !verified || (comment.trim() !== "" && !longEnough(comment))}
            onClick={() =>
              void act({
                type: "review",
                decision: "approve",
                answerVerified: verified,
                comment: comment.trim(),
              })
            }
          >
            Approve
          </Button>
          <Button
            variant="quiet"
            disabled={busy || !longEnough(comment)}
            onClick={() =>
              void act({
                type: "review",
                decision: "changes_requested",
                answerVerified: false,
                comment: comment.trim(),
              })
            }
          >
            Request changes
          </Button>
        </div>
      </>
    );
  } else if (status === "approved" && canPublish(session)) {
    step = (
      <>
        {record.problems.length > 0 && (
          <div>
            <p className="font-semibold">Before this can be published:</p>
            <ul className="mt-2 list-disc pl-5">
              {record.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </div>
        )}
        {!record.topicApproved && (
          <fieldset className="grid gap-3 rounded-lg border border-line p-4">
            <legend className="px-1 font-semibold">
              Record academic approval for {draft.topic}
            </legend>
            <label>
              Year group
              <select
                className={field}
                value={year}
                onChange={(event) => setYear(event.target.value as ContentSummary["year"])}
              >
                {["P4", "P5", "P6"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Where the approval is recorded
              <input
                className={field}
                maxLength={500}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
              />
              <span className="text-sm text-muted">
                A private reference, not a person&apos;s name. {reasonHelp}
              </span>
            </label>
            <Button
              variant="quiet"
              disabled={busy || !longEnough(reference)}
              onClick={() => void approveTopic()}
            >
              Record topic approval
            </Button>
          </fieldset>
        )}
        <Button
          disabled={busy || dirty || record.problems.length > 0}
          onClick={() => {
            if (window.confirm("Publish this question so children can receive it?"))
              void act({ type: "publish" });
          }}
        >
          Publish
        </Button>
      </>
    );
  } else if ((status === "published" || status === "retired") && edits) {
    step = (
      <Button variant="quiet" disabled={busy} onClick={() => void act({ type: "revise" })}>
        Start a new version
      </Button>
    );
  }

  return (
    <section
      aria-label="Review and publishing"
      className="grid gap-4 rounded-xl border border-line bg-surface p-5"
    >
      <h2 className="font-heading text-xl font-bold">Review and publishing</h2>
      {step ?? <p className="text-sm text-muted">There is nothing for you to do at this stage.</p>}
      {record.liveVersion !== null && (
        <p className="text-sm text-muted">Version {record.liveVersion} is live for children.</p>
      )}
      {record.liveVersion !== null && canPublish(session) && (
        <details>
          <summary className="cursor-pointer">Withdraw the live version</summary>
          <label className="mt-3 block">
            Reason
            <input
              className={field}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <span className="text-sm text-muted">{reasonHelp}</span>
          </label>
          <Button
            className="mt-3"
            variant="quiet"
            disabled={busy || dirty || !longEnough(reason)}
            onClick={() => {
              if (window.confirm("Withdraw this question from children?"))
                void act({ type: "retire", reason: reason.trim() });
            }}
          >
            Withdraw question
          </Button>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      {record.reviews.length > 0 && (
        <div>
          <h3 className="font-semibold">Review history</h3>
          <ul className="mt-2 grid gap-2 text-sm">
            {record.reviews.map((review) => (
              <li key={`${review.createdAt}-${review.reviewerId}`}>
                Version {review.version}:{" "}
                {review.decision === "approved" ? "approved" : "changes requested"}
                {review.comment && ` · ${review.comment}`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
