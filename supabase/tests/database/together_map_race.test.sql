-- Map slots under concurrency (T4.5; `.design/together/MAP.md` "Two-connection integration"). Publish, Delete and
-- Move lock the page row before reading occupancy, so racing writers on one page queue up instead of taking one slot
-- twice; writers on two pages do not wait for each other. One transaction cannot interleave sessions, so real sessions
-- run through dblink, as owner_items_race.test.sql does. Rows are committed, so the test removes them at the start (an
-- interrupted run) and at the end. Placeholder data only.
begin;
create extension if not exists dblink with schema extensions;
select plan(21);

select extensions.dblink_connect(c, 'host=supabase_db_vegenus dbname=postgres user=postgres password=postgres')
from unnest(array['setup', 'first', 'second']) c;
create temp table race (pid int);
insert into race select * from extensions.dblink('second', 'select pg_backend_pid()') as t(pid int);

-- Page a4 (owner f4): two drafts to publish at once, two placed pins to move, one more draft. Page a5 (owner f5):
-- slots 1-39 taken, four drafts.
select extensions.dblink_exec('setup', $$
  delete from public.pages where id in ('00000000-0000-0000-0000-0000000004a4', '00000000-0000-0000-0000-0000000005a5');
  delete from auth.users where id in ('00000000-0000-0000-0000-0000000004f4', '00000000-0000-0000-0000-0000000005f5');
  insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000004f4', 'race-map-a@example.test'),
    ('00000000-0000-0000-0000-0000000005f5', 'race-map-b@example.test');
  insert into public.pages (id, theme, default_lang, timezone) values
    ('00000000-0000-0000-0000-0000000004a4', 'a_dreamy', 'en', 'UTC'), ('00000000-0000-0000-0000-0000000005a5', 'b_cosmic', 'en', 'UTC');
  insert into public.memberships (page_id, user_id, role) values
    ('00000000-0000-0000-0000-0000000004a4', '00000000-0000-0000-0000-0000000004f4', 'owner'),
    ('00000000-0000-0000-0000-0000000005a5', '00000000-0000-0000-0000-0000000005f5', 'owner');
  insert into public.items (id, page_id, kind, lang, title, event_date, date_precision)
  select v.id::uuid, v.page::uuid, 'milestone', 'en', 'Draft', '2024-05-01', 'day'
  from (values ('00000000-0000-0000-0000-000000004001', '00000000-0000-0000-0000-0000000004a4'),
    ('00000000-0000-0000-0000-000000004002', '00000000-0000-0000-0000-0000000004a4'),
    ('00000000-0000-0000-0000-000000004003', '00000000-0000-0000-0000-0000000004a4'),
    ('00000000-0000-0000-0000-000000005001', '00000000-0000-0000-0000-0000000005a5'),
    ('00000000-0000-0000-0000-000000005002', '00000000-0000-0000-0000-0000000005a5'),
    ('00000000-0000-0000-0000-000000005003', '00000000-0000-0000-0000-0000000005a5'),
    ('00000000-0000-0000-0000-000000005004', '00000000-0000-0000-0000-0000000005a5')) v(id, page);
  insert into public.items (id, page_id, kind, lang, title, event_date, date_precision, status, published,
    map_slot, map_x, map_y)
  select v.id::uuid, v.page::uuid, 'milestone'::public.item_kind, 'en'::public.lang, 'Placed', date '2024-05-01', 'day'::public.date_precision,
    'published'::public.pub_status, '{}'::jsonb,
    v.slot, (public.map_anchor(v.page::uuid, v.slot))[1], (public.map_anchor(v.page::uuid, v.slot))[2]
  from (values ('00000000-0000-0000-0000-000000004101', '00000000-0000-0000-0000-0000000004a4', 10),
    ('00000000-0000-0000-0000-000000004102', '00000000-0000-0000-0000-0000000004a4', 11)) v(id, page, slot)
  union all
  select ('00000000-0000-0000-0000-0000000051' || lpad(s::text, 2, '0'))::uuid, '00000000-0000-0000-0000-0000000005a5',
    'milestone'::public.item_kind, 'en'::public.lang, 'Placed', date '2024-05-01', 'day'::public.date_precision,
    'published'::public.pub_status, '{}'::jsonb,
    s, (public.map_anchor('00000000-0000-0000-0000-0000000005a5', s))[1], (public.map_anchor('00000000-0000-0000-0000-0000000005a5', s))[2]
  from generate_series(1, 39) s $$);

create function pg_temp.act(c text, owner text) returns text language sql as $$
  select x from extensions.dblink(act.c, format($q$ select set_config('request.jwt.claims',
    '{"sub":"%s","role":"authenticated"}', false) $q$, act.owner)) as t(x text)
$$;
-- True once the second session waits on a lock; without that wait the race is not tested.
create function pg_temp.blocked() returns boolean language plpgsql as $$
begin
  for i in 1..100 loop
    perform pg_stat_clear_snapshot();
    if exists (select 1 from pg_stat_activity a join race r on a.pid = r.pid where a.wait_event_type = 'Lock') then
      return true;
    end if;
    perform pg_sleep(0.05);
  end loop;
  return false;
end
$$;
create function pg_temp.slot(item text) returns int language sql as $$
  select i.map_slot from public.items i where i.id = slot.item::uuid
$$;
select pg_temp.act(c, '00000000-0000-0000-0000-0000000004f4') from unnest(array['first', 'second']) c;

-- 1. Two first publications on one page take distinct consecutive slots.
select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.owner_item_set_status('00000000-0000-0000-0000-000000004001', 1,
  'published') $$) as t(v int);
select extensions.dblink_send_query('second', $$ select public.owner_item_set_status('00000000-0000-0000-0000-000000004002', 1,
  'published') $$);
select ok(pg_temp.blocked(), 'publish: the second publication waited for the page');
select extensions.dblink_exec('first', 'commit');
select * from extensions.dblink_get_result('second') as t(v int);
select * from extensions.dblink_get_result('second') as t(v int);
select is(pg_temp.slot('00000000-0000-0000-0000-000000004001'), 0, 'publish: the first took slot 0');
select is(pg_temp.slot('00000000-0000-0000-0000-000000004002'), 1, 'publish: the second took slot 1');

-- 2. Two pins moving to one free slot: one moves, the other is told the slot is taken.
select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.owner_item_move_pin('00000000-0000-0000-0000-000000004101', 1, 30)
  $$) as t(r jsonb);
select extensions.dblink_send_query('second', $$ select public.owner_item_move_pin('00000000-0000-0000-0000-000000004102', 1,
  30) $$);
select ok(pg_temp.blocked(), 'move: the second move waited for the page');
select extensions.dblink_exec('first', 'commit');
create temp table moved as select * from extensions.dblink_get_result('second') as t(r jsonb);
select * from extensions.dblink_get_result('second') as t(r jsonb);
select is((select r from moved), jsonb_build_object('error', 'taken'), 'move: the second is told the slot is taken');
select is(array[pg_temp.slot('00000000-0000-0000-0000-000000004101'), pg_temp.slot('00000000-0000-0000-0000-000000004102')],
  array[30, 11], 'move: only the first pin moved');

-- 3. A stale move of the same pin (another tab moved it first) changes nothing.
select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.owner_item_move_pin('00000000-0000-0000-0000-000000004101', 2, 31)
  $$) as t(r jsonb);
select extensions.dblink_send_query('second', $$ select public.owner_item_move_pin('00000000-0000-0000-0000-000000004101', 2,
  32) $$);
select ok(pg_temp.blocked(), 'stale move: waited for the page');
select extensions.dblink_exec('first', 'commit');
create temp table stale as select * from extensions.dblink_get_result('second') as t(r jsonb);
select * from extensions.dblink_get_result('second') as t(r jsonb);
select is((select r from stale), null, 'stale move: answers null (a conflict)');
select is(pg_temp.slot('00000000-0000-0000-0000-000000004101'), 31, 'stale move: the pin stays where the first put it');

-- 4. Two pages do not wait for each other: page a5's owner publishes while page a4 is locked.
select pg_temp.act('second', '00000000-0000-0000-0000-0000000005f5');
select extensions.dblink_exec('second', $$ set lock_timeout = '2s' $$);
select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.owner_item_set_status('00000000-0000-0000-0000-000000004003', 1,
  'published') $$) as t(v int);
select is((select v from extensions.dblink('second', $$ select public.owner_item_set_status(
  '00000000-0000-0000-0000-000000005004', 1, 'published') $$) as t(v int)), 2, 'two pages: no wait between them');
select extensions.dblink_exec('first', 'commit');
select extensions.dblink_exec('second', 'reset lock_timeout');
select is(pg_temp.slot('00000000-0000-0000-0000-000000004003'), 2, 'two pages: page a4 took its next slot');

-- 5. One slot left: the publication above took a5's slot 0; remove it, then two publications race for that slot.
select extensions.dblink_exec('setup', $$ delete from public.items where id = '00000000-0000-0000-0000-000000005004' $$);
select pg_temp.act('first', '00000000-0000-0000-0000-0000000005f5');
select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.owner_item_set_status('00000000-0000-0000-0000-000000005001', 1,
  'published') $$) as t(v int);
select extensions.dblink_send_query('second', $$ select public.owner_item_set_status('00000000-0000-0000-0000-000000005002', 1,
  'published') $$);
select ok(pg_temp.blocked(), 'last slot: the second publication waited');
select extensions.dblink_exec('first', 'commit');
select * from extensions.dblink_get_result('second') as t(v int);
select * from extensions.dblink_get_result('second') as t(v int);
select is(pg_temp.slot('00000000-0000-0000-0000-000000005001'), 0, 'last slot: the first took it');
select is((select i.status::text || ' ' || coalesce(i.map_slot::text, 'no slot') from public.items i
  where i.id = '00000000-0000-0000-0000-000000005002'), 'published no slot', 'last slot: the second is published, list-only');

-- 6. Publish racing a delete on a full page: the publication waits and takes the slot the delete freed.
select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.owner_item_delete('00000000-0000-0000-0000-000000005105', 1)
  $$) as t(deleted boolean);
select extensions.dblink_send_query('second', $$ select public.owner_item_set_status('00000000-0000-0000-0000-000000005003', 1,
  'published') $$);
select ok(pg_temp.blocked(), 'delete: the publication waited behind the delete');
select extensions.dblink_exec('first', 'commit');
select * from extensions.dblink_get_result('second') as t(v int);
select * from extensions.dblink_get_result('second') as t(v int);
select is((select count(*) from public.items i where i.id = '00000000-0000-0000-0000-000000005105'), 0::bigint,
  'delete: the pin was deleted');
select is(pg_temp.slot('00000000-0000-0000-0000-000000005003'), 5, 'delete: the publication took the freed slot');
select is((select count(*) - count(distinct i.map_slot) from public.items i
  where i.page_id = '00000000-0000-0000-0000-0000000005a5' and i.map_slot is not null), 0::bigint,
  'delete: no slot is held twice');

-- 7. A memory delete (page lock) against the first Home save picking its photo (memory row, then the page's
-- foreign-key check): the page lock must not block that key check, or the two deadlock (reviewer, T4.5 data step).
select extensions.dblink_exec('setup', $$
  insert into public.items (id, page_id, kind, lang, title, event_date, date_precision) values
    ('00000000-0000-0000-0000-000000004201', '00000000-0000-0000-0000-0000000004a4', 'memory', 'en', 'Memory', '2024-05-01', 'day'),
    ('00000000-0000-0000-0000-000000004202', '00000000-0000-0000-0000-0000000004a4', 'memory', 'en', 'Other', '2024-05-01', 'day');
  insert into public.media (id, page_id, item_id, kind, state, position, width, height) values
    ('00000000-0000-0000-0000-000000004301', '00000000-0000-0000-0000-0000000004a4', '00000000-0000-0000-0000-000000004201',
     'photo', 'ready', 0, 800, 600) $$);
select pg_temp.act(c, '00000000-0000-0000-0000-0000000004f4') from unnest(array['first', 'second']) c;
select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.owner_item_delete('00000000-0000-0000-0000-000000004202', 1)
  $$) as t(deleted boolean);
select extensions.dblink_send_query('second', $$ select public.owner_home_save('00000000-0000-0000-0000-000000004401', null,
  'en', 'Home', null, null, null, '{00000000-0000-0000-0000-000000004301}') $$);
-- Wait until the Home save is either finished or stuck on a lock: either way it holds what it holds.
create function pg_temp.settled() returns text language plpgsql as $$
begin
  for i in 1..100 loop
    if extensions.dblink_is_busy('second') = 0 then
      return 'finished';
    end if;
    perform pg_stat_clear_snapshot();
    if exists (select 1 from pg_stat_activity a join race r on a.pid = r.pid where a.wait_event_type = 'Lock') then
      return 'blocked';
    end if;
    perform pg_sleep(0.05);
  end loop;
  return 'timeout';
end
$$;
select is(pg_temp.settled(), 'finished', 'home save: the page lock does not block its foreign-key check');
create temp table deleted as select * from extensions.dblink('first', $$ select public.owner_item_delete(
  '00000000-0000-0000-0000-000000004201', 1) $$) as t(deleted boolean);
select extensions.dblink_exec('first', 'commit');
create temp table home as select * from extensions.dblink_get_result('second') as t(saved jsonb);
select * from extensions.dblink_get_result('second') as t(saved jsonb);
select is((select saved ->> 'version' from home), '1', 'home save beside a memory delete: saved, no deadlock');
select isnt((select deleted from deleted), null, 'and the memory delete answered');

select extensions.dblink_exec('setup', $$
  delete from public.pages where id in ('00000000-0000-0000-0000-0000000004a4', '00000000-0000-0000-0000-0000000005a5');
  delete from auth.users where id in ('00000000-0000-0000-0000-0000000004f4', '00000000-0000-0000-0000-0000000005f5') $$);
select extensions.dblink_disconnect(c) from unnest(array['setup', 'first', 'second']) c;

select * from finish();
rollback;
