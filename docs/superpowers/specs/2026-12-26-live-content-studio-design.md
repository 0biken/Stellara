# Live content studio: questions (design)

Approved 26 December 2026. Covers the question part of task 2.32.

## Intent

Real questions can only reach children through a reviewed, recorded process. The
editor worked in demo mode only; this makes it save, review, publish and retire
against the database.

## Approaches

- **A. Separate drafts, copied to the learning tables on publication (chosen).**
  Unfinished work never enters the tables children's lessons read.
- B. Drafts inside the learning tables with a status. Less code, but one missed
  filter could show a draft to a child.
- C. Import files only. Fastest, but gives no review or editing.

## Rules (enforced on the server)

- Flow: draft → in review → changes requested or approved → published → retired.
  Published and retired questions reopen as the next version.
- Authors edit their own drafts. Content leads and super admins edit any draft.
- Nobody who edited a question can review it, including a super admin. The database
  also refuses an approved row whose reviewer is one of its editors.
- Editing an approved question returns it to draft and clears the approval.
- Every change names the revision it was based on. A stale revision is refused.
- Approval requires the reviewer to confirm the answer. Requesting changes and
  retiring require a reason of 10–500 characters.
- Every change writes to the audit history in the same transaction.
- Retiring works while a newer version is being drafted, so a live question can
  always be withdrawn. The unfinished version closes too and can be reopened.

## Publication blockers

- The topic has no recorded academic approval. A content lead or super admin
  records the approval with its year group and a reference to the private evidence.
- The question contains a formula, until formulas are rendered for children.
- The format is not single choice or numeric. Children's screens cannot show the
  other four yet, so publishing one would leave a child stuck.

## Topics and children

The migration loads the 74 draft topics as unapproved and hidden. A topic appears
to children once it is approved **and** has 8 published practice questions, the
minimum for a practice set. Before that a child would open an empty topic.

A published question cannot move to another topic, because results refer to it.

## Not included

Lesson editor, bulk import, images and passages, formula rendering, reading-level
checks, and the remaining four formats on children's screens. Nothing is deployed
to the hosted project by this work.
