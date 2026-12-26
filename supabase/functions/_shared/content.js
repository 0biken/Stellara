import {
  publicationProblems,
  publishedItem,
  studioDraftSchema,
  submissionProblems,
} from "../../../packages/runtime/src/content-studio.ts";
import { canStaff } from "./permissions.js";

const pageSize = 25;
/** A practice set needs this many questions (SET_SIZES.practice.min in the runtime). */
const topicMinimum = 8;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const editable = ["draft", "changes_requested", "approved"];

export class ContentError extends Error {
  constructor(status, code, details = {}) {
    super(code);
    this.status = status;
    this.details = details;
  }
}
const invalid = () => new ContentError(400, "INVALID_REQUEST");
const forbidden = () => new ContentError(403, "FORBIDDEN");

function uuid(value) {
  if (typeof value !== "string" || !uuidPattern.test(value)) throw invalid();
  return value.toLowerCase();
}
function reasonText(value) {
  const reason = typeof value === "string" ? value.trim() : "";
  if (reason.length < 10 || reason.length > 500) throw invalid();
  return reason;
}

/** Runs inside the caller's transaction, so each change and its audit entry land together. */
export async function contentAction(sql, user, role, body, audit) {
  const actor = user.id.toLowerCase();
  const may = (permission) => canStaff(role, permission);
  const need = (permission) => {
    if (!may(permission)) throw forbidden();
  };
  if (!may("content.write") && !may("content.review") && !may("content.publish")) throw forbidden();

  const joins = sql`from stellara_private.content_drafts d
    left join stellara_private.curriculum_nodes t on t.id=d.topic_id
    left join stellara_private.curriculum_nodes s on s.id=t.parent_id
    left join stellara_private.curriculum_nodes j on j.id=s.parent_id
    left join stellara_private.items i on i.id=d.id`;
  const fields = sql`d.id,d.title,d.year,coalesce(j.title,'') as subject,
    coalesce(t.title,'') as topic,d.item_type as type,d.purpose,d.status,d.version,
    d.owner_id,d.updated_at`;
  const summary = (row) => ({
    id: row.id,
    kind: "item",
    title: row.title,
    year: row.year,
    subject: row.subject,
    topic: row.topic,
    type: row.type,
    purpose: row.purpose,
    status: row.status,
    version: row.version,
    ownerId: row.owner_id,
    updatedAt: row.updated_at,
  });

  async function load(id) {
    const [row] = await sql`select ${fields},d.document,d.revision,d.topic_id,d.editor_ids,
      d.reviewer_id,d.answer_verified_at,t.approved_at is not null as topic_approved,
      t.approved_year,i.status as live_status,i.current_version ${joins} where d.id=${id}`;
    if (!row) throw new ContentError(404, "NOT_FOUND");
    return row;
  }
  /** Locks the draft, then refuses a change based on an older copy. */
  async function lock(input) {
    const id = uuid(input.id);
    if (!Number.isSafeInteger(input.revision)) throw invalid();
    await sql`select id from stellara_private.content_drafts where id=${id} for update`;
    const row = await load(id);
    if (row.revision !== input.revision) throw new ContentError(409, "CONTENT_CHANGED");
    return row;
  }
  const canEdit = (row) => may("content.write") && (role !== "author" || row.owner_id === actor);
  const inStatus = (row, ...allowed) => {
    if (!allowed.includes(row.status)) throw new ContentError(409, "WRONG_STATUS");
  };
  async function record(id) {
    const row = await load(id);
    const reviews = await sql`select reviewer_id,version,decision,comment,created_at
      from stellara_private.content_reviews where entity='item' and entity_id=${id}
      order by created_at desc limit 50`;
    const problems = publicationProblems(row.document);
    if (!row.topic_approved) problems.push("The topic has no recorded academic approval.");
    return {
      summary: summary(row),
      draft: {
        ...row.document,
        id: row.id,
        revision: row.revision,
        subject: row.subject,
        topic: row.topic,
      },
      topicApproved: row.topic_approved,
      editorIds: row.editor_ids,
      liveVersion: row.live_status === "published" ? row.current_version : null,
      problems,
      reviews: reviews.map((review) => ({
        reviewerId: review.reviewer_id,
        version: review.version,
        decision: review.decision,
        comment: review.comment ?? "",
        createdAt: review.created_at,
      })),
    };
  }
  async function move(row, action, status, diff = {}) {
    await sql`update stellara_private.content_drafts
      set status=${status},revision=revision+1,updated_at=now() where id=${row.id}`;
    await audit(action, "content_drafts", row.id, {
      from: row.status,
      to: status,
      version: row.version,
      ...diff,
    });
    return record(row.id);
  }

  switch (body.action) {
    case "content-topics":
      // Sample topics have no parent and are not authored here.
      return sql`select t.id,t.title,j.title as subject,s.title as strand,t.approved_year as "approvedYear"
        from stellara_private.curriculum_nodes t
        join stellara_private.curriculum_nodes s on s.id=t.parent_id
        join stellara_private.curriculum_nodes j on j.id=s.parent_id
        where t.kind='topic' order by j.sort,s.sort,t.sort,t.id`;

    case "content-list": {
      const filters = body.filters ?? {};
      const values = ["query", "year", "subject", "topic", "type", "purpose", "status", "owner"];
      const f = Object.fromEntries(values.map((key) => [key, filters[key] ?? ""]));
      if (Object.values(f).some((value) => typeof value !== "string" || value.length > 200))
        throw invalid();
      const query = f.query.trim();
      const where = sql`where true
        ${query ? sql`and position(lower(${query}) in lower(concat_ws(' ',d.title,t.title,j.title)))>0` : sql``}
        ${f.year ? sql`and d.year=${f.year}` : sql``}
        ${f.subject ? sql`and j.title=${f.subject}` : sql``}
        ${f.topic ? sql`and t.title=${f.topic}` : sql``}
        ${f.type ? sql`and d.item_type=${f.type}` : sql``}
        ${f.purpose ? sql`and d.purpose=${f.purpose}` : sql``}
        ${f.status ? sql`and d.status=${f.status}` : sql``}
        ${f.owner ? sql`and d.owner_id=${uuid(f.owner)}` : sql``}`;
      const [{ total }] = await sql`select count(*)::int as total ${joins} ${where}`;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const asked = Number.isSafeInteger(filters.page) && filters.page > 0 ? filters.page : 1;
      const page = Math.min(asked, pages);
      const rows = await sql`select ${fields} ${joins} ${where}
        order by d.updated_at desc,d.id limit ${pageSize} offset ${(page - 1) * pageSize}`;
      return { rows: rows.map(summary), total, page, pages };
    }

    case "content-get":
      return record(uuid(body.id));

    case "content-save": {
      need("content.write");
      const parsed = studioDraftSchema.safeParse(body.draft);
      if (!parsed.success) throw invalid();
      const draft = parsed.data;
      const title = draft.title.trim() || "Untitled question";
      const topic = draft.topicId || null;
      if (topic) {
        const [known] = await sql`select 1 from stellara_private.curriculum_nodes
          where id=${topic} and kind='topic' and parent_id is not null`;
        if (!known) throw invalid();
      }
      if (!body.id) {
        const id = crypto.randomUUID();
        await sql`insert into stellara_private.content_drafts
          (id,title,topic_id,item_type,purpose,year,document,owner_id,editor_ids)
          values (${id},${title},${topic},${draft.question.type},${draft.purpose},${draft.year},
          ${sql.json(draft)},${actor},array[${actor}]::uuid[])`;
        await audit("content-create", "content_drafts", id, { version: 1 });
        return record(id);
      }
      const row = await lock(body);
      if (!canEdit(row)) throw forbidden();
      inStatus(row, ...editable);
      // Learning results refer to a published question's topic, so it stays put.
      if (row.current_version !== null && row.topic_id !== topic)
        throw new ContentError(409, "TOPIC_LOCKED");
      const next = row.status === "approved" ? "draft" : row.status;
      await sql`update stellara_private.content_drafts set title=${title},topic_id=${topic},
        item_type=${draft.question.type},purpose=${draft.purpose},year=${draft.year},
        document=${sql.json(draft)},status=${next},reviewer_id=null,answer_verified_at=null,
        editor_ids=case when ${actor}::uuid=any(editor_ids) then editor_ids
          else array_append(editor_ids,${actor}::uuid) end
        where id=${row.id}`;
      return move(row, "content-save", next);
    }

    case "content-submit": {
      const row = await lock(body);
      if (!canEdit(row)) throw forbidden();
      inStatus(row, "draft", "changes_requested");
      const problems = submissionProblems(row.document);
      if (problems.length) throw new ContentError(422, "NOT_READY", { problems });
      return move(row, "content-submit", "in_review");
    }

    case "content-review": {
      need("content.review");
      const row = await lock(body);
      inStatus(row, "in_review");
      if (row.editor_ids.includes(actor)) throw new ContentError(403, "SELF_REVIEW");
      const approved = body.decision === "approve";
      if (!approved && body.decision !== "changes_requested") throw invalid();
      if (approved && body.answer_verified !== true) throw invalid();
      const comment = approved && !body.comment ? null : reasonText(body.comment);
      const decision = approved ? "approved" : "changes_requested";
      await sql`insert into stellara_private.content_reviews
        (entity,entity_id,version,reviewer_id,decision,comment)
        values ('item',${row.id},${row.version},${actor},${decision},${comment})`;
      if (approved)
        await sql`update stellara_private.content_drafts
          set reviewer_id=${actor},answer_verified_at=now() where id=${row.id}`;
      return move(row, "content-review", decision);
    }

    case "content-publish": {
      need("content.publish");
      const row = await lock(body);
      inStatus(row, "approved");
      const problems = publicationProblems(row.document);
      if (!row.topic_approved) problems.push("The topic has no recorded academic approval.");
      if (problems.length) throw new ContentError(422, "NOT_READY", { problems });
      const { document, answer } = publishedItem(row.document, {
        id: row.id,
        version: row.version,
        authorId: row.owner_id,
        reviewerId: row.reviewer_id,
        verifiedAt: new Date(row.answer_verified_at).toISOString(),
      });
      await sql`insert into stellara_private.items (id,topic_id,status)
        values (${row.id},${row.topic_id},'draft') on conflict (id) do nothing`;
      await sql`insert into stellara_private.item_versions (item_id,version,document,published_at)
        values (${row.id},${row.version},${sql.json(document)},now())`;
      await sql`insert into stellara_private.item_answers (item_id,version,answer)
        values (${row.id},${row.version},${sql.json(answer)})`;
      await sql`update stellara_private.items set current_version=${row.version},status='published'
        where id=${row.id}`;
      const result = await move(row, "content-publish", "published");
      // A year makes the topic visible, so wait until a child could finish a set in it.
      await sql`update stellara_private.curriculum_nodes n set year=n.approved_year
        where n.id=${row.topic_id} and n.year is null and (
          select count(*) from stellara_private.items i
          join stellara_private.item_versions v on v.item_id=i.id and v.version=i.current_version
          where i.topic_id=n.id and i.status='published' and v.document->>'purpose'='practice'
        ) >= ${topicMinimum}`;
      return result;
    }

    case "content-retire": {
      need("content.publish");
      const row = await lock(body);
      if (row.live_status !== "published") throw new ContentError(409, "WRONG_STATUS");
      const reason = reasonText(body.reason);
      await sql`update stellara_private.items set status='retired' where id=${row.id}`;
      return move(row, "content-retire", "retired", { reason, live_version: row.current_version });
    }

    case "content-revise": {
      const row = await lock(body);
      if (!canEdit(row)) throw forbidden();
      inStatus(row, "published", "retired");
      // A retired draft that never went live keeps its unused version number.
      const version = row.version === row.current_version ? row.version + 1 : row.version;
      await sql`update stellara_private.content_drafts
        set status='draft',version=${version},reviewer_id=null,answer_verified_at=null
        where id=${row.id}`;
      return move(row, "content-revise", "draft", { new_version: version });
    }

    case "content-topic-approve": {
      need("content.publish");
      const topic = uuid(body.topic_id);
      const reference = reasonText(body.reference);
      if (!["P4", "P5", "P6"].includes(body.year)) throw invalid();
      const [updated] = await sql`update stellara_private.curriculum_nodes
        set approved_at=now(),approved_by=${actor},approved_year=${body.year},
          approval_reference=${reference}
        where id=${topic} and kind='topic' and parent_id is not null and approved_at is null
        returning id`;
      if (!updated) throw new ContentError(409, "WRONG_STATUS");
      await audit("content-topic-approve", "curriculum_nodes", topic, {
        year: body.year,
        reference,
      });
      return { ok: true };
    }
  }
  throw invalid();
}
