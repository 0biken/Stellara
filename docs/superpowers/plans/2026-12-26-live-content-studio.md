# Live Content Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task.

**Goal:** Questions can be saved, reviewed, published and retired against the database.

**Architecture:** `content_drafts` holds one working copy per question. Pure validation
and conversion live in `packages/runtime`; SQL and permissions live in the existing
`admin` Edge Function. The web app gets a live adapter behind `ContentStudioApi`.

**Tech Stack:** PostgreSQL 17, Supabase Edge Functions, zod 4, Next.js 16, Vitest, pgTAP.

**Spec:** `docs/superpowers/specs/2026-12-26-live-content-studio-design.md`

## Global Constraints

- No new dependencies. No changes to the hosted project.
- Family and child code must not import staff modules (`scripts/check-boundaries.mjs`).
- Staff requests keep the existing MFA requirement of the `admin` function.

## Review Focus

- An editor who is not the owner tries to approve: refused (task 3).
- Two people save the same revision: the second is refused, text kept (tasks 3, 4).
- A live question must be withdrawn while its next version is a draft (task 3).
- An approved topic with too few questions stays hidden from children (task 3).
- A format or formula children cannot see is approved, then published: refused (tasks 1, 3).

### Task 1: Validation and conversion

**Files:** create `packages/runtime/src/content-studio.ts`, `packages/runtime/tests/content-studio.test.ts`; export from `src/index.ts`.

**Produces:** `studioDraftSchema`, `submissionProblems(draft): string[]`,
`publicationProblems(draft): string[]`,
`publishedItem(draft, { id, version, authorId, reviewerId, verifiedAt }): { document, answer }`.

- [ ] Tests: complete drafts of all six formats have no submission problems; each missing field is named; formulas and unsupported formats block publication only; the published document has no `answer` key.
- [ ] Implement, run `pnpm --filter @stellara/runtime test`, commit.

### Task 2: Database

**Files:** create `supabase/migrations/20261226100000_content_studio.sql`, `supabase/tests/004_content_studio.sql`.

**Produces:** `stellara_private.content_drafts`; approval columns on `curriculum_nodes`; 74 hidden topics; runtime grants limited to what publication needs.

- [ ] pgTAP: no client access; self-approval refused; topics loaded, unapproved and hidden; runtime cannot delete drafts or update published versions.
- [ ] Implement, commit.

### Task 3: Server actions

**Files:** create `supabase/functions/_shared/content.js`; modify `admin.js`, `backend.js`; test in `supabase/tests/live-family.test.mjs`.

**Produces:** actions `content-topics`, `content-list`, `content-get`, `content-save`, `content-submit`, `content-review`, `content-publish`, `content-retire`, `content-revise`, `content-topic-approve`.

- [ ] Live HTTP test covers the whole flow and every line of Review Focus.
- [ ] Implement, commit.

### Task 4: Web adapter

**Files:** create `apps/web/lib/admin/content-live.ts`, `apps/web/tests/content-live.test.ts`; modify `content.ts`, `content-demo.ts`, `api.ts`.

**Produces:** `listTopics`, `getRecord`, `act`, `approveTopic` on `ContentStudioApi`, for live and demo.

- [ ] Tests: request mapping, conflict and problem messages, and the demo workflow including self-review.
- [ ] Implement, commit.

### Task 5: Screens

**Files:** create `apps/web/components/admin/content-workflow.tsx`, `apps/web/tests/content-workflow.test.tsx`; modify `content-detail.tsx`, `content-library.tsx`, `item-editor.tsx`.

- [ ] Tests: approval needs the answer confirmation; editors are told why they cannot review; blockers are listed.
- [ ] Implement, commit.

### Task 6: Records and release

- [ ] Update `TASKLIST.md` 2.32 and `docs/mvp-implementation.md`.
- [ ] Run lint, formatting, types, tests, build and client audit. Push and open the pull request.
