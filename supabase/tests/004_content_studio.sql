begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(11);
select ok(not has_table_privilege('authenticated','stellara_private.content_drafts','SELECT'),'parents cannot read drafts');
select ok(not has_table_privilege('anon','stellara_private.content_drafts','SELECT'),'anonymous clients cannot read drafts');
select ok((select relrowsecurity from pg_class where oid='stellara_private.content_drafts'::regclass),'drafts have RLS');
select ok(not has_table_privilege('stellara_runtime','stellara_private.content_drafts','DELETE'),'runtime cannot erase drafts');
select ok(not has_table_privilege('stellara_runtime','stellara_private.item_versions','UPDATE'),'runtime cannot rewrite published versions');
select ok(not has_table_privilege('stellara_runtime','stellara_private.item_answers','UPDATE'),'runtime cannot rewrite published answers');
select ok(not has_table_privilege('stellara_runtime','stellara_private.content_reviews','DELETE'),'runtime cannot erase reviews');
select is((select count(*)::int from stellara_private.curriculum_nodes where edition='revised_2025' and kind='topic'),74,'every draft topic is loaded');
select is((select count(*)::int from stellara_private.curriculum_nodes where edition='revised_2025' and (year is not null or approved_at is not null)),0,'draft topics start hidden and unapproved');
select throws_ok($$insert into stellara_private.content_drafts
  (id,status,title,item_type,purpose,year,document,owner_id,editor_ids,reviewer_id,answer_verified_at)
  values ('fe000000-0000-4000-8000-000000000001','approved','x','numeric','practice','P5','{}',
  'fe000000-0000-4000-8000-000000000002',array['fe000000-0000-4000-8000-000000000002']::uuid[],
  'fe000000-0000-4000-8000-000000000002',now())$$,'23514',null,'nobody approves their own work');
select throws_ok($$insert into stellara_private.content_drafts
  (id,status,title,item_type,purpose,year,document,owner_id,editor_ids)
  values ('fe000000-0000-4000-8000-000000000001','approved','x','numeric','practice','P5','{}',
  'fe000000-0000-4000-8000-000000000002',array['fe000000-0000-4000-8000-000000000002']::uuid[])$$,
  '23514',null,'approval needs a reviewer and a verified answer');
select * from finish();
rollback;
