-- The sky at birth (T4.4, T6.1; PRD Q50, Q183; data model §3.10; design 5 §5, test 8). The route derives `birth_sky` from
-- the opened record whenever the owner reads or publishes; the working copy never stores it (T6.1). Guests see it only
-- inside a published snapshot whose partner shows details, and only after Publish. Planet positions pin the exact date,
-- so a published sky needs consent even with the animal hidden. A record saved before T6.1 publishes with the sky the
-- route derives at that Publish, without another save. Placeholder data only.
begin;
select plan(21);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'owner@example.test');
insert into public.pages (id, theme, default_lang, label_a, label_b, visibility, timezone, copy_published_at, setup_completed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'a_dreamy', 'en', 'Partner A', 'Partner B', 'token_only', 'Asia/Ho_Chi_Minh', now(), now());
insert into public.memberships (page_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000f1', 'owner');
update public.page_sections set enabled = true where page_id = '00000000-0000-0000-0000-00000000000a' and section = 'zodiac';

create function pg_temp.act_as(id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true)
$$;
create function pg_temp.sky(phase int default 4) returns jsonb language sql as $$
  select jsonb_build_object('approximate', true, 'moon', jsonb_build_object('phase', phase, 'illumination', 100, 'waxing', false,
    'supermoon', false), 'bodies', jsonb_build_array(jsonb_build_object('body', 'sun', 'lon', 300.5, 'sign', 10)), 'events', '[]'::jsonb)
$$;
create function pg_temp.birth() returns jsonb language sql as $$
  select jsonb_build_object('enc', '\x' || repeat('ab', 60), 'key_id', 'k1', 'has_time', false, 'has_place', false)
$$;
create function pg_temp.chart(phase int default 4) returns jsonb language sql as $$
  select jsonb_build_object('calc_version', 1, 'western_sign', 3, 'moon_sign', null, 'rising_sign', null, 'vn_year', 6, 'vn_month', 42,
    'vn_day', 17, 'vn_hour', null, 'narrowing', 30, 'birth_sky', pg_temp.sky(phase))
$$;
create function pg_temp.row(slot int) returns public.partner_profiles language sql as $$
  select * from public.partner_profiles where page_id = '00000000-0000-0000-0000-00000000000a' and partner_profiles.slot = row.slot
$$;
create function pg_temp.save(slot int, mode text, birth jsonb, details boolean default false, hide boolean default false) returns jsonb
language sql as $$
  select public.owner_save_partner('00000000-0000-0000-0000-00000000000a', slot, (pg_temp.row(slot)).version,
    'Partner ' || slot, mode, birth, details, hide, gen_random_uuid())
$$;
create function pg_temp.vers() returns jsonb language sql as $$
  select jsonb_build_object('1', (pg_temp.row(1)).version, '2', (pg_temp.row(2)).version)
$$;
create function pg_temp.publish(consent int[] default '{}', phase int default 4) returns jsonb language sql as $$
  select public.owner_zodiac_publish(pg_temp.vers(), consent, gen_random_uuid(), jsonb_build_object('1', pg_temp.chart(phase)))
$$;
create function pg_temp.guests() returns jsonb language sql as $$
  select public.page_summary('00000000-0000-0000-0000-00000000000a') -> 'zodiac'
$$;
create function pg_temp.guest_sky(slot int) returns jsonb language sql as $$
  select p -> 'details' -> 'birth_sky' from jsonb_array_elements(pg_temp.guests() -> 'partners') p where (p ->> 'slot')::int = slot
$$;

select hasnt_column('public', 'partner_profiles', 'birth_sky', 'the working copy stores no sky: the route derives it from the record (T6.1)');
select ok(has_function_privilege('authenticated', 'public.owner_zodiac_publish(jsonb, int[], uuid, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.owner_zodiac_publish(jsonb, int[], uuid, jsonb)', 'execute'),
  'only authenticated can publish, with the charts the route derived');
-- Design 5 test 8 at the source: only Publish's chart check and the snapshot read a sky, and every guest, public and
-- account read reaches Zodiac only through page_summary's published snapshot.
select is(array(select proname::text from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'birth_sky' order by 1),
  array['zodiac_chart_ok', 'zodiac_snapshot'],
  'only the chart check and the snapshot read birth_sky');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
-- A sky sent with a save (as before T6.1) is not kept.
select ok(pg_temp.save(1, 'set', pg_temp.birth() || jsonb_build_object('birth_sky', pg_temp.sky())) ? 'partners', 'a record saves');
select ok(public.owner_zodiac()::text !~ 'birth_sky|approximate', 'and no sky is stored or read back');
select ok(pg_temp.publish() ? 'partners', 'published with details off');
select ok(pg_temp.guests()::text !~ 'birth_sky', 'details off: guests get no sky');

-- Details on: only after Publish, and only with consent.
select ok(pg_temp.save(1, 'keep', null, details => true) ? 'partners', 'details switched on');
select ok(pg_temp.guests()::text !~ 'birth_sky', 'not before Publish');
select is(pg_temp.publish(), '{"error": "narrowing", "partners": [{"slot": 1, "days": 1}]}'::jsonb, 'details need consent');
select ok(pg_temp.publish('{1}') ? 'partners', 'with consent it publishes');
select is(pg_temp.guest_sky(1), pg_temp.sky(), 'and guests read the sky the route derived, in that partner''s details');

-- The animal hidden does not waive consent once a sky is published: its positions pin the date and year.
select ok(pg_temp.save(1, 'keep', null, details => true, hide => true) ? 'partners', 'the animal hidden');
select is(pg_temp.publish(), '{"error": "narrowing", "partners": [{"slot": 1, "days": 1}]}'::jsonb,
  'a published sky needs consent even with the animal hidden');
select ok(pg_temp.publish('{1}') ? 'partners' and (pg_temp.row(1)).published -> 'consent' = 'true'::jsonb, 'consented, it publishes');

-- Each Publish takes the sky derived then (a record saved before T6.1, or a corrected calculation, needs no save); a
-- Publish stopped for consent changes nothing.
select ok(pg_temp.publish('{1}', 2) ? 'partners' and pg_temp.guest_sky(1) = pg_temp.sky(2), 'a later Publish takes the newly derived sky');
create temp table before_stop as select pg_temp.row(1) as r;
select ok(pg_temp.save(1, 'keep', null, details => true) ? 'partners', 'the animal shown again');
select is(pg_temp.publish('{}', 5), '{"error": "narrowing", "partners": [{"slot": 1, "days": 1}]}'::jsonb, 'stopped for consent');
select is(((pg_temp.row(1)).published, pg_temp.guest_sky(1)), ((select (r).published from before_stop), pg_temp.sky(2)),
  'and guests keep the last published sky');

-- Withdrawal.
select ok(pg_temp.save(1, 'clear', null) ? 'partners', 'the birth data cleared');
select ok(coalesce(pg_temp.guests()::text, '') !~ 'birth_sky', 'and guests lose the published sky at once');

select * from finish();
rollback;
