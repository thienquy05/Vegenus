-- O18 wording editor (T3.8b; data model §3.12, editable wording §2.2 and §4): owner_copy_get, owner_copy_save and
-- owner_copy_publish. Saves write drafts only, all or nothing, each field against the version it was edited from;
-- publish copies every draft at once and keeps the default language complete. Placeholder data only.
begin;
select plan(57);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@example.test'),
  ('00000000-0000-0000-0000-0000000000e2', 'other@example.test');
update auth.users set raw_app_meta_data = '{"page_creator": true}'
  where id in ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e2');

create function pg_temp.act_as(id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true)
$$;
-- The current version of one field, for the next save.
create function pg_temp.v(k text, l text) returns int language sql as $$
  select (public.owner_copy_get() #>> array['fields', k, l, 'version'])::int
$$;
create function pg_temp.change(k text, l text, t text) returns jsonb language sql as $$
  select jsonb_build_object('key', k, 'lang', l, 'text', t, 'version', pg_temp.v(k, l))
$$;
create function pg_temp.save1(k text, l text, t text) returns jsonb language sql as $$
  select public.owner_copy_save(jsonb_build_array(pg_temp.change(k, l, t)))
$$;
create function pg_temp.draft(k text, l text) returns text language sql as $$
  select c.draft_text from public.page_copy c join public.memberships m on m.page_id = c.page_id
  where m.user_id = '00000000-0000-0000-0000-0000000000e1' and c.key = k and c.lang = l::public.lang
$$;
create function pg_temp.published(k text, l text) returns text language sql as $$
  select c.published_text from public.page_copy c join public.memberships m on m.page_id = c.page_id
  where m.user_id = '00000000-0000-0000-0000-0000000000e1' and c.key = k and c.lang = l::public.lang
$$;
create function pg_temp.rev() returns int language sql as $$
  select (public.owner_copy_get() ->> 'draft_rev')::int
$$;

select ok(
  (select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')
      and not has_function_privilege('vegenus_server', f, 'execute'))
   from unnest(array['public.owner_copy_get()', 'public.owner_copy_save(jsonb)', 'public.owner_copy_publish(int)']) f),
  'only authenticated can call the three editor functions');

-- No page, or not signed in: refused.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e2');
select throws_ok($$ select public.owner_copy_get() $$, '42501', null, 'an account without a page cannot read');
select throws_ok($$ select public.owner_copy_save('[]') $$, '42501', null, 'an account without a page cannot save');
select throws_ok($$ select public.owner_copy_publish(0) $$, '42501', null, 'an account without a page cannot publish');

-- Before Finish the wizard owns the wording (data model §3.12).
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.owner_save_page(null, 'a_dreamy', 'en', '[PARTNER_A]', '[PARTNER_B]', 'UTC', '{memories}'), 1, 'the owner creates a page');
select throws_ok($$ select public.owner_copy_get() $$, '55000', null, 'reading waits for Finish');
select throws_ok($$ select public.owner_copy_save('[{"key": "wishes.button", "lang": "en", "text": "Write", "version": 1}]') $$, '55000', null, 'saving waits for Finish');
select throws_ok($$ select public.owner_copy_publish(0) $$, '55000', null, 'publishing waits for Finish');
select lives_ok($$ select public.owner_copy_accept_defaults('token_only', (public.owner_page() ->> 'version')::int) $$, 'Finish publishes the suggested wording');

-- Read.
select is(jsonb_array_length(public.owner_copy_get() -> 'keys'), 27, 'all 27 keys come back');
select is(public.owner_copy_get() #>> '{keys,0,key}', 'home.greeting', 'in the editor order');
select is(public.owner_copy_get() #> '{keys,1}',
  jsonb_build_object('key', 'home.days', 'group', 'home', 'max', 120, 'allowed', jsonb_build_array('days'),
    'required', jsonb_build_array('days'), 'example',
    jsonb_build_object('en', 'Together for {days} days and counting.', 'vi', 'Bên nhau {days} ngày và còn tiếp.')),
  'each key carries its group, cap, tokens and examples');
select is(public.owner_copy_get() #> '{fields,home.days,en}',
  jsonb_build_object('draft', 'Together for {days} days and counting.', 'published', 'Together for {days} days and counting.', 'version', 1),
  'each field carries its draft, published text and version (Finish publishes without moving it: only a draft change does)');
select is(public.owner_copy_get() - 'keys' - 'fields' - 'published_at',
  jsonb_build_object('draft_rev', 0, 'published_rev', 0, 'default_lang', 'en', 'label_a', '[PARTNER_A]', 'label_b', '[PARTNER_B]'),
  'the page revisions, default language and names come with it');
select isnt(public.owner_copy_get() ->> 'published_at', null, 'and the published time');

-- Save one field: the draft changes, the published text does not.
select is(pg_temp.save1('wishes.button', 'en', '  Write to us soon  ') -> 'status', '"saved"', 'a valid save is saved');
select is(pg_temp.draft('wishes.button', 'en'), 'Write to us soon', 'stored trimmed');
select is(pg_temp.published('wishes.button', 'en'), 'Write to us', 'guests still read the published text');
select is(pg_temp.v('wishes.button', 'en'), 2, 'the field version moves');
select is(pg_temp.rev(), 1, 'the draft revision moves');
select is(pg_temp.save1('wishes.button', 'vi', 'Gửi lời chúc') #> '{rows,0}',
  jsonb_build_object('key', 'wishes.button', 'lang', 'vi', 'draft', 'Gửi lời chúc', 'version', 2),
  'the answer carries the saved fields with their new versions');
select is(pg_temp.save1('wishes.button', 'vi', '   ') -> 'status', '"saved"', 'a blank save clears');
select is(pg_temp.draft('wishes.button', 'vi'), null, 'a cleared field is not set');

-- Each rule names the field and the rule; nothing is written.
select is(pg_temp.save1('wishes.button', 'en', E'Line\nbreak'),
  jsonb_build_object('status', 'invalid', 'key', 'wishes.button', 'lang', 'en', 'rule', 'control'), 'a line break is refused');
select is(pg_temp.save1('wishes.button', 'en', 'See <b>') ->> 'rule', 'markup', 'markup is refused');
select is(pg_temp.save1('wishes.button', 'en', 'www.example.test') ->> 'rule', 'markup', 'a link is refused');
select is(pg_temp.save1('home.days', 'en', 'Together {days days') ->> 'rule', 'token_malformed', 'a malformed token is refused');
select is(pg_temp.save1('home.days', 'en', '{days} days, {count} wishes') ->> 'rule', 'token_unknown', 'a token the text does not allow is refused');
select is(pg_temp.save1('home.days', 'en', 'Together a while') ->> 'rule', 'token_required', 'a missing required token is refused');
select is(pg_temp.save1('wishes.button', 'en', repeat('x', 25)) ->> 'rule', 'too_long', 'text over the cap is refused');
select is(pg_temp.draft('wishes.button', 'en'), 'Write to us soon', 'a refused save writes nothing');

-- All or nothing: one bad field keeps the good one out too.
select is(public.owner_copy_save(jsonb_build_array(pg_temp.change('wishes.button', 'en', 'Fine'),
    pg_temp.change('home.days', 'en', 'no token'))) ->> 'key', 'home.days', 'a batch with one bad field is refused, naming it');
select is(pg_temp.draft('wishes.button', 'en'), 'Write to us soon', 'and its good field is not written');

-- Conflict: a field saved elsewhere since this screen read it.
select is(public.owner_copy_save(jsonb_build_array(
    jsonb_build_object('key', 'wishes.button', 'lang', 'en', 'text', 'Mine', 'version', 1),
    pg_temp.change('wishes.button', 'vi', 'Của tôi'))),
  jsonb_build_object('status', 'conflict', 'rows', jsonb_build_array(
    jsonb_build_object('key', 'wishes.button', 'lang', 'en', 'draft', 'Write to us soon', 'version', 2))),
  'a stale version answers the saved text of that field');
select is(pg_temp.draft('wishes.button', 'vi'), null, 'and nothing in the batch is written');
select is(public.owner_copy_save(jsonb_build_array(
    jsonb_build_object('key', 'wishes.button', 'lang', 'en', 'text', 'Write to us soon', 'version', 1))) - 'rows',
  jsonb_build_object('status', 'saved', 'base_rev', pg_temp.rev(), 'draft_rev', pg_temp.rev()),
  'a retry whose text is already saved answers saved, and writes nothing (the revision stays)');
-- base_rev is the revision before this save: a screen that knew another revision has missed a save from elsewhere.
create temp table before_save as select pg_temp.rev() as r;
create temp table answer as select pg_temp.save1('wishes.button', 'en', 'Write to us') as a;
select is((select a - 'rows' - 'status' from answer), (select jsonb_build_object('base_rev', r, 'draft_rev', r + 1) from before_save),
  'a save answers the revision it started from and the one it made');

-- A batch with a conflict and an invalid field answers the invalid field (validation comes first) and writes nothing.
select is(public.owner_copy_save(jsonb_build_array(
    jsonb_build_object('key', 'wishes.button', 'lang', 'en', 'text', 'Other', 'version', 1),
    pg_temp.change('home.days', 'en', 'no token'))) ->> 'status', 'invalid', 'an invalid field wins over a conflict in the same batch');

-- Trimming is spelled out (JavaScript's \s, as wish_text and the browser's trim()), so the database locale cannot
-- change it: ICU's \s also trims U+001C-U+001F and U+0085, libc's may not trim U+00A0 (T3.8b review).
select is(public.copy_validate('wishes.button', ' Hi' || U&'\FEFF'), 'Hi', 'U+FEFF at an edge is trimmed, as the browser trims it');
select throws_ok(format('select public.copy_validate(%L, %L)', 'wishes.button', 'Hi' || chr(31)), '22023',
  'wording is one line with no control characters', 'U+001F at an edge is a control character, not space');
select throws_ok(format('select public.copy_validate(%L, %L)', 'wishes.button', 'Hi' || U&'\0085'), '22023',
  'wording is one line with no control characters', 'U+0085 at an edge is a control character, not space');

-- Malformed calls.
select throws_ok($$ select public.owner_copy_save('[]') $$, '22023', null, 'an empty batch is malformed');
select throws_ok($$ select public.owner_copy_save('{}') $$, '22023', null, 'a non-list is malformed');
select throws_ok($$ select public.owner_copy_save(jsonb_build_array(pg_temp.change('wishes.button', 'en', 'A'), pg_temp.change('wishes.button', 'en', 'B'))) $$,
  '22023', null, 'a field twice in one batch is malformed');
select throws_ok($$ select public.owner_copy_save('[{"key": "nope", "lang": "en", "text": "A", "version": 1}]') $$, '22023', null, 'an unknown key is malformed');
select throws_ok($$ select public.owner_copy_save('[{"key": "wishes.button", "lang": "fr", "text": "A", "version": 1}]') $$, '22023', null, 'an unknown language is malformed');
select throws_ok($$ select public.owner_copy_save('[{"key": "wishes.button", "lang": "en", "text": "A"}]') $$, '22023', null, 'a missing version is malformed');
select throws_ok($$ select public.owner_copy_save('[{"key": "wishes.button", "lang": "en", "text": "A", "version": "1"}]') $$, '22023', null, 'a version written as a string is malformed');

-- Publish.
select is(public.owner_copy_publish(pg_temp.rev() - 1), '{"status": "conflict"}', 'a stale draft revision publishes nothing');
select is(pg_temp.published('wishes.button', 'en'), 'Write to us', 'so guests keep the old wording');
select is((select pg_temp.save1('home.days', 'en', '') -> 'status'), '"saved"', 'the owner clears a default-language field');
select is(public.owner_copy_publish(pg_temp.rev()), '{"status": "default_incomplete"}', 'publishing an incomplete default language is refused');
select is((select pg_temp.save1('home.days', 'en', 'Day {days}') -> 'status'), '"saved"', 'the field is filled again');
-- Vietnamese is incomplete (wishes.button vi was cleared): allowed, and it stops being offered.
create temp table v_before as select pg_temp.v('home.days', 'en') as v;
select is(public.owner_copy_publish(pg_temp.rev()) - 'published_at',
  jsonb_build_object('status', 'published', 'published_rev', pg_temp.rev(), 'languages', jsonb_build_array('en')),
  'publishing copies every draft and answers the offered languages');
select is(pg_temp.published('home.days', 'en') || ' | ' || coalesce(pg_temp.published('wishes.button', 'vi'), 'null'), 'Day {days} | null',
  'guests now read the new drafts, cleared fields included');
-- Publishing moves no field version, so the next save from a screen that read before it is not a false conflict.
select is(pg_temp.v('home.days', 'en'), (select v from v_before), 'publishing moves no field version');
select is(public.owner_copy_publish(pg_temp.rev()) - 'published_at',
  jsonb_build_object('status', 'published', 'published_rev', pg_temp.rev(), 'languages', jsonb_build_array('en')),
  'publishing the published revision again answers published');

select * from finish();
rollback;
