import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContentWorkflow } from "../components/admin/content-workflow";
import { StaffProvider } from "../components/admin/staff-context";
import { emptyItemDraft, type ContentRecord } from "../lib/admin/content";
import { createDemoContentApi } from "../lib/admin/content-demo";
import { createDemoAdminApi } from "../lib/admin/demo";

import type { StaffRole } from "../lib/admin/types";

afterEach(cleanup);
const author = { userId: "author", role: "author" } as const;
const lead = { userId: "lead", role: "content_lead" } as const;
const reviewer = { userId: "reviewer", role: "reviewer" } as const;
const approve = {
  type: "review",
  decision: "approve",
  answerVerified: true,
  comment: "",
} as const;

async function submitted(topicId: string) {
  const studio = createDemoContentApi();
  const saved = await studio.saveItemDraft(author, { ...emptyItemDraft(), topicId });
  return { studio, record: await studio.act(author, saved.draft, { type: "submit" }) };
}
function show(record: ContentRecord, userId: string, role: StaffRole) {
  const onChange = vi.fn();
  render(
    <StaffProvider
      value={{
        api: createDemoAdminApi(role),
        session: { userId, role, active: true, assurance: "aal2" },
        refresh: () => undefined,
      }}
    >
      <ContentWorkflow record={record} onChange={onChange} />
    </StaffProvider>,
  );
}

describe("demo review flow", () => {
  it("publishes only after independent review and topic approval", async () => {
    const { studio, record } = await submitted("demo-topic-2");
    await expect(
      studio.act(lead, record.draft, { ...approve, answerVerified: false }),
    ).rejects.toThrow("Confirm the answer");
    const approved = await studio.act(reviewer, record.draft, approve);
    await expect(studio.act(lead, approved.draft, { type: "publish" })).rejects.toThrow(
      "academic approval",
    );
    await studio.approveTopic({ topicId: "demo-topic-2", year: "P5", reference: "Demo record" });
    const published = await studio.act(lead, approved.draft, { type: "publish" });
    expect(published.liveVersion).toBe(1);
    const revised = await studio.act(author, published.draft, { type: "revise" });
    expect([revised.summary.version, revised.liveVersion]).toEqual([2, 1]);
  });

  it("stops anyone who edited the question from reviewing it", async () => {
    const studio = createDemoContentApi();
    const first = await studio.saveItemDraft(author, emptyItemDraft());
    const edited = await studio.saveItemDraft(lead, first.draft);
    const sent = await studio.act(author, edited.draft, { type: "submit" });
    await expect(studio.act(lead, sent.draft, approve)).rejects.toThrow("another person");
  });

  it("cancels approval when an approved question is edited", async () => {
    const { studio, record } = await submitted("demo-topic-1");
    const approved = await studio.act(reviewer, record.draft, approve);
    const edited = await studio.saveItemDraft(author, { ...approved.draft, title: "Changed" });
    expect(edited.summary.status).toBe("draft");
  });
});

describe("review and publishing panel", () => {
  it("needs the answer confirmed to approve, and a reason to request changes", async () => {
    show((await submitted("demo-topic-1")).record, "reviewer", "reviewer");
    const approveButton = screen.getByRole("button", { name: "Approve" });
    const changesButton = screen.getByRole("button", { name: "Request changes" });
    expect(approveButton).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(approveButton).toHaveProperty("disabled", false);
    expect(changesButton).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Please check the units." } });
    expect(changesButton).toHaveProperty("disabled", false);
  });

  it("tells an editor why they cannot review", async () => {
    show((await submitted("demo-topic-1")).record, "author", "super_admin");
    expect(screen.getByText(/another person must review it/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("lists what blocks publication", async () => {
    const { studio, record } = await submitted("demo-topic-2");
    show(await studio.act(reviewer, record.draft, approve), "lead", "content_lead");
    expect(screen.getByText("The topic has no recorded academic approval.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish" })).toHaveProperty("disabled", true);
  });
});
