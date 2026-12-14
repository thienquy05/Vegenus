-- Email subscribers and the updates digest (T3.7; token flow §10.5, §11; data model §3.7, §7; privacy design §4.2; PRD
-- S18, S19a, Q81, E48, E50, E58). Subscribe requests (one answer for a new, pending, active or unsubscribed address,
-- consent to the current notice, the device, IP and address limits, a new link at most once a minute), the button
-- confirmation (a repeat is a no-op, the cap of 50 at confirmation), the per-page unsubscribe (no sign-in, no global
-- suppression), the owner's list, removal and switch, the Member's updates switch, the digest's due pages, recipients
-- de-duplicated by address, the dispatch gate in the claim and before the retry, the baseline, the cap and the purge.
-- Hash arguments stand in for the app's HMACs. now() is fixed inside this transaction, so time moves by editing rows.
-- Placeholder data only.
begin;
select plan(133);
-- Committed rows from an E2E run would skew the counts.
delete from public.rate_limit_hits where scope like 'subscribe\_%';

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000e4', 'other@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000e7', 'coeditor@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000d1', 'member1@example.test', '{"member": true}'),
  ('00000000-0000-0000-0000-0000000000d2', 'member2@example.test', '{"member": true}'),
  ('00000000-0000-0000-0000-0000000000d3', 'both@example.test', '{"member": true}'),
  ('00000000-0000-0000-0000-0000000000d4', 'member4@example.test', '{"member": true}'),
  ('00000000-0000-0000-0000-0000000000d5', 'member5@example.test', '{"member": true}');
insert into public.pages (id, theme, default_lang, visibility, timezone, vanity_name, label_a, label_b, copy_published_at, setup_completed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'a_dreamy', 'vi', 'token_only', 'UTC', null, '[PARTNER_A]', '[PARTNER_B]', now(), now()),
  ('00000000-0000-0000-0000-00000000000b', 'a_dreamy', 'en', 'private', 'UTC', null, '[PARTNER_A]', '[PARTNER_B]', now(), now()),
  ('00000000-0000-0000-0000-00000000000c', 'a_dreamy', 'en', 'token_only', 'UTC', null, '[PARTNER_A]', '[PARTNER_B]', now(), now()),
  ('00000000-0000-0000-0000-00000000000d', 'a_dreamy', 'en', 'published', 'UTC', 'sub-page', '[PARTNER_A]', '[PARTNER_B]', now(), now());
insert into public.memberships (page_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000e1', 'owner'),
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000e7', 'co_editor'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000e4', 'owner');
insert into public.guest_accounts (user_id, page_id, display_name) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000000a', '[GUEST_1]'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000000a', '[GUEST_2]'),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-00000000000a', '[GUEST_3]'),
  ('00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-00000000000c', '[GUEST_4]'),
  ('00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-00000000000a', '[GUEST_5]');
insert into public.email_prefs (user_id, page_id, updates, consent_version, consent_at) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000000a', true, 2, now()),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000000a', false, null, null),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-00000000000a', true, 2, now()),
  ('00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-00000000000a', true, 2, now());
insert into public.guest_tokens (page_id, version, token_hash, active, request_id) values
  ('00000000-0000-0000-0000-00000000000a', 1, sha256(convert_to(repeat('A', 43), 'UTF8')), true, gen_random_uuid()),
  ('00000000-0000-0000-0000-00000000000b', 1, sha256(convert_to(repeat('B', 43), 'UTF8')), true, gen_random_uuid()),
  ('00000000-0000-0000-0000-00000000000c', 1, sha256(convert_to(repeat('C', 43), 'UTF8')), true, gen_random_uuid());
update public.page_sections set enabled = true where section in ('memories', 'together');

create function pg_temp.h(label text) returns bytea language sql as $$ select sha256(convert_to(label, 'UTF8')) $$;
create function pg_temp.act_as(id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true)
$$;
-- A subscribe request by the page A token unless told otherwise, from its own device; the address hash is h('addr:' || address).
create function pg_temp.sub(address text, secret text, device text default null, ip text default 'ip', consent int default 2,
  token text default repeat('A', 43), selector text default null, member uuid default null, source text default 'wish') returns jsonb
language sql as $$
  select public.subscribe_request(token, selector, member, pg_temp.h('addr:' || lower(address)), address, 'en', source, consent,
    pg_temp.h(secret), pg_temp.h(coalesce(device, 'dev-' || secret)), pg_temp.h(ip))
$$;
create function pg_temp.row(address text, page uuid default '00000000-0000-0000-0000-00000000000a') returns public.email_subscriptions
language sql as $$ select * from public.email_subscriptions s where s.page_id = page and s.address_hash = pg_temp.h('addr:' || address) $$;
-- The confirmation time a subscriber's unsubscribe link carries (epoch seconds).
create function pg_temp.stamp(address text) returns bigint language sql as $$
  select floor(extract(epoch from (pg_temp.row(address)).confirmed_at))::bigint
$$;
-- The consent time a Member's unsubscribe link carries (epoch seconds; renewed at every switch-on).
create function pg_temp.mstamp(member uuid) returns bigint language sql as $$
  select floor(extract(epoch from e.consent_at))::bigint from public.email_prefs e where e.user_id = member
$$;
-- An active subscriber added directly (the confirmation is tested on its own).
create function pg_temp.active(address text, page uuid default '00000000-0000-0000-0000-00000000000a') returns uuid language sql as $$
  insert into public.email_subscriptions (page_id, email, address_hash, state, confirm_secret_hash, confirm_expires_at, lang, source,
    consent_version, confirmed_at)
  values (page, address, pg_temp.h('addr:' || address), 'active', pg_temp.h('secret:' || address || page), now(), 'en', 'settings', 2, now())
  returning id
$$;
create function pg_temp.claim(address text, page uuid default '00000000-0000-0000-0000-00000000000a') returns jsonb language sql as $$
  select public.worker_updates_claim(page, pg_temp.h('addr:' || address), address)
$$;
create function pg_temp.due(page uuid default '00000000-0000-0000-0000-00000000000a') returns jsonb language sql as $$
  select p from jsonb_array_elements(public.worker_updates_pages()) p where p ->> 'page_id' = page::text
$$;

-- Access: requests, confirmations, unsubscribes and the digest only as vegenus_server; the owner's and Member's own
-- writes as authenticated; nothing for anon.
select ok((select bool_and(has_function_privilege('vegenus_server', f, 'execute') and not has_function_privilege('anon', f, 'execute')
    and not has_function_privilege('authenticated', f, 'execute'))
  from unnest(array['public.subscribe_request(text, text, uuid, bytea, text, public.lang, text, int, bytea, bytea, bytea)',
    'public.subscribe_confirm(bytea)', 'public.email_unsubscribe(text, uuid, bigint)', 'public.worker_updates_pages()',
    'public.worker_updates_claim(uuid, bytea, text)', 'public.worker_updates_retry(uuid, text)', 'public.worker_updates_done(uuid)',
    'public.worker_subscriber_sweep()']) f),
  'only vegenus_server calls the subscriber and digest functions (data model §3.9)');
select ok((select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')
    and not has_function_privilege('vegenus_server', f, 'execute'))
  from unnest(array['public.owner_remove_subscribers(uuid[])', 'public.account_set_updates(boolean, int)',
    'public.owner_email_save(int, boolean, int, boolean)']) f),
  'only authenticated calls the owner removal, the owner switch and the Member switch');

-- Subscribe (S19a): a new address gets a pending row and a mail to send.
select is(pg_temp.sub('Sub1@Example.test', 's1') - 'subscription_id', jsonb_build_object('status', 'send', 'n', 0,
    'email', 'sub1@example.test', 'lang', 'en', 'page_id', '00000000-0000-0000-0000-00000000000a', 'timezone', 'UTC',
    'expires_at', public.iso_utc(now() + interval '24 hours')),
  'a new address: send, with what the confirmation mail needs, the address lowercased');
select ok((select r.state = 'pending' and r.email = 'sub1@example.test' and r.confirm_secret_hash = pg_temp.h('s1')
    and r.confirm_expires_at = now() + interval '24 hours' and r.consent_version = 2 and r.consent_at = now() and r.source = 'wish'
    and r.confirmed_at is null from pg_temp.row('sub1@example.test') r),
  'stored pending with the hash of the confirm secret (24 h) and the consent to the current notice');
select is(pg_temp.sub('sub1@example.test', 's1b'), '{"status": "quiet"}'::jsonb, 'a second request within a minute is quiet');
select is((pg_temp.row('sub1@example.test')).confirm_secret_hash, pg_temp.h('s1'), 'and keeps the first link');
update public.email_subscriptions set last_sent_at = now() - interval '61 seconds' where address_hash = pg_temp.h('addr:sub1@example.test');
select is(pg_temp.sub('sub1@example.test', 's1c') ->> 'n', '1', 'after a minute a new link is sent, counted for its dedupe key');
select is((pg_temp.row('sub1@example.test')).confirm_secret_hash, pg_temp.h('s1c'), 'and replaces the old one');

-- E48 / privacy design §4.2: consent to another notice version stores and charges nothing.
select is(pg_temp.sub('stale@example.test', 's2', device => 'dev-consent', consent => 1), '{"status": "needs_consent"}'::jsonb,
  'consent to an older notice: needs_consent');
select is(pg_temp.sub('stale@example.test', 's2', device => 'dev-consent', consent => null), '{"status": "needs_consent"}'::jsonb,
  'no consent: needs_consent');
select ok((pg_temp.row('stale@example.test')).id is null
  and not exists (select 1 from public.rate_limit_hits where scope = 'subscribe_device' and key_hash = pg_temp.h('dev-consent')),
  'nothing stored and nothing charged');

-- Malformed calls and credentials that open nothing.
select throws_ok($$ select pg_temp.sub('not-an-address', 's3') $$, '22023', null, 'a malformed address is refused');
select throws_ok($$ select pg_temp.sub('x@example.test', 's3', source => 'door') $$, '22023', null, 'an unknown source is refused');
select throws_ok($$ select public.subscribe_request(repeat('A', 43), 'sub-page', null, pg_temp.h('a'), 'x@example.test', 'en', 'wish', 2,
  pg_temp.h('s'), pg_temp.h('d'), pg_temp.h('i')) $$, '22023', null, 'two credentials at once are refused');
select throws_ok($$ select public.subscribe_request(repeat('A', 43), null, null, '\x00'::bytea, 'x@example.test', 'en', 'wish', 2,
  pg_temp.h('s'), pg_temp.h('d'), pg_temp.h('i')) $$, '22023', null, 'a hash that is not 32 bytes is refused');
select is(pg_temp.sub('x@example.test', 's3', token => repeat('Z', 43)), null, 'a wrong token opens nothing');
select is(pg_temp.sub('x@example.test', 's3', token => repeat('B', 43)), null, 'a Private page takes no subscriber');
select is(pg_temp.sub('x@example.test', 's3', token => null, selector => 'no-such-page'), null, 'a name that is no Published page');
select is(pg_temp.sub('x@example.test', 's3', token => null, member => '00000000-0000-0000-0000-0000000000e1'), null,
  'an id that is no Member opens nothing');
select is(pg_temp.sub('visitor@example.test', 's4', token => null, selector => 'sub-page') ->> 'page_id',
  '00000000-0000-0000-0000-00000000000d', 'a visitor on a Published page subscribes to it');
select is(pg_temp.sub('m4@example.test', 's5', token => null, member => '00000000-0000-0000-0000-0000000000d4') ->> 'page_id',
  '00000000-0000-0000-0000-00000000000c', 'a signed-in Member subscribes to its own page');

-- Limits (like the wish limits): 3 per device and 20 per IP in a rolling 24 hours; a refusal charges nothing. An
-- address gets at most 3 confirmation mails a day; past that the answer stays the same and nothing changes.
select pg_temp.sub('lim' || n || '@example.test', 'lim' || n, device => 'dev-lim') from generate_series(1, 3) n;
select is(pg_temp.sub('lim4@example.test', 'lim4', device => 'dev-lim'), '{"status": "rate_limited"}'::jsonb,
  'the 4th request from one device is limited');
select is((select count from public.rate_limit_hits where scope = 'subscribe_device' and key_hash = pg_temp.h('dev-lim')), 3,
  'and not charged');
select ok((pg_temp.row('lim4@example.test')).id is null, 'nothing stored');
insert into public.rate_limit_hits (scope, key_hash, window_start, count) values ('subscribe_ip', pg_temp.h('ip-crowd'), now(), 20);
select is(pg_temp.sub('crowd@example.test', 'crowd', device => 'dev-crowd', ip => 'ip-crowd'), '{"status": "rate_limited"}'::jsonb,
  'the 21st request from one IP is limited');
insert into public.rate_limit_hits (scope, key_hash, window_start, count) values ('subscribe_address', pg_temp.h('addr:busy@example.test'), now(), 3);
select is(pg_temp.sub('busy@example.test', 'busy', device => 'dev-busy'), '{"status": "quiet"}'::jsonb,
  'a 4th confirmation mail to one address in a day is quiet');
select ok((pg_temp.row('busy@example.test')).id is null, 'and stores nothing');

-- E48: the confirmation is a POST of the secret; a repeat is a no-op; an old, expired or unknown link is gone.
select is(public.subscribe_confirm(pg_temp.h('s1')), 'gone', 'a replaced link is gone');
update public.email_subscriptions set consent_at = now() - interval '1 hour' where address_hash = pg_temp.h('addr:sub1@example.test');
select is(public.subscribe_confirm(pg_temp.h('s1c')), 'ok', 'the live link confirms');
select ok((select r.state = 'active' and r.confirmed_at = now() and r.consent_at = now() from pg_temp.row('sub1@example.test') r),
  'active, with the time; the consent is recorded at the confirmation (token flow §10.5)');
select is(public.subscribe_confirm(pg_temp.h('s1c')), 'ok', 'a second confirmation answers the same');
select is((select count(*) from public.email_subscriptions where state = 'active'), 1::bigint, 'and changes nothing');
select is(public.subscribe_confirm(pg_temp.h('nothing')), 'gone', 'an unknown link is gone');
update public.email_subscriptions set confirm_expires_at = now() - interval '1 second' where address_hash = pg_temp.h('addr:visitor@example.test');
select is(public.subscribe_confirm(pg_temp.h('s4')), 'gone', 'a link past its 24 hours is gone');
select is(pg_temp.sub('sub1@example.test', 's1d'), '{"status": "quiet"}'::jsonb, 'an active address asking again gets the same answer');
select ok((select r.state = 'active' and r.confirm_secret_hash = pg_temp.h('s1c') from pg_temp.row('sub1@example.test') r),
  'and no mail, nothing changed');

-- The cap: 50 active per page, counted at confirmation under the page row lock.
select pg_temp.active('filler' || n || '@example.test') from generate_series(1, 49) n;
select pg_temp.sub('late@example.test', 's6');
select is(public.subscribe_confirm(pg_temp.h('s6')), 'full', 'the 51st confirmation is refused');
select is((pg_temp.row('late@example.test')).state, 'pending'::public.subscription_state, 'and stays pending');
delete from public.email_subscriptions where email like 'filler%';
select is(public.subscribe_confirm(pg_temp.h('s6')), 'ok', 'with a place free it confirms');

-- Unsubscribe (per page, no sign-in): the row keeps its address hash, no global suppression.
-- The link carries the confirmation time: a link of another confirmation does nothing (L3).
update public.email_subscriptions set confirmed_at = now() - interval '1 day' where address_hash = pg_temp.h('addr:late@example.test');
create temp table stale as select (pg_temp.row('late@example.test')).id, pg_temp.stamp('late@example.test') as stamp;
select public.email_unsubscribe('s', (select id from stale), (select stamp from stale) - 1);
select is((pg_temp.row('late@example.test')).state, 'active'::public.subscription_state, 'a link with another confirmation time does nothing');
select lives_ok($$ select public.email_unsubscribe('s', (select id from stale), (select stamp from stale)) $$, 'a subscriber unsubscribes');
select ok((select r.state = 'unsubscribed' and r.unsubscribed_at = now() and r.confirm_secret_hash is null and r.email is not null
  from pg_temp.row('late@example.test') r), 'unsubscribed, its link cleared, its address kept for now');
select is(public.subscribe_confirm(pg_temp.h('s6')), 'gone', 'its old confirmation link is gone');
select is((select count(*) from public.email_suppressions), 0::bigint, 'no address is suppressed everywhere');
select is(pg_temp.sub('late@example.test', 's6b') ->> 'status', 'send', 'subscribing again starts a fresh double opt-in');
select ok((select r.state = 'pending' and r.confirmed_at is null and r.unsubscribed_at = now() and r.confirm_secret_hash = pg_temp.h('s6b')
  from pg_temp.row('late@example.test') r), 'pending again, never active without a new confirmation; the earlier unsubscribe is kept');
select is(public.subscribe_confirm(pg_temp.h('s6b')), 'ok', 'confirmed again');
select public.email_unsubscribe('s', (select id from stale), (select stamp from stale));
select ok((select r.state = 'active' and r.id = (select id from stale) from pg_temp.row('late@example.test') r),
  'the link of the earlier subscription stops working after a new confirmation (same row)');
select public.email_unsubscribe('s', (select id from stale), pg_temp.stamp('late@example.test'));
-- L5: a third party asking again for an unsubscribed address leaves it pending; when that lapses it returns to unsubscribed.
select is(pg_temp.sub('late@example.test', 's6c') ->> 'status', 'send', 'an unsubscribed address asked for again gets a new link');
select lives_ok($$ select public.email_unsubscribe('m', '00000000-0000-0000-0000-0000000000d2') $$, 'a Member already off unsubscribes');
-- M2: a Member's link turns its updates off and stops its own address's subscription; a subscription's link stops the
-- same address's Member updates.
update public.email_prefs set updates = true, consent_version = 2, consent_at = now() where user_id = '00000000-0000-0000-0000-0000000000d2';
select public.email_unsubscribe('m', '00000000-0000-0000-0000-0000000000d2', pg_temp.mstamp('00000000-0000-0000-0000-0000000000d2'));
select is((select updates from public.email_prefs where user_id = '00000000-0000-0000-0000-0000000000d2'), false,
  'a Member''s link turns its updates off');
update public.email_prefs set updates = true, consent_version = 2, consent_at = now() where user_id = '00000000-0000-0000-0000-0000000000d2';
select pg_temp.active('member2@example.test');
select pg_temp.active('member2@example.test', '00000000-0000-0000-0000-00000000000c');
select public.email_unsubscribe('s', (pg_temp.row('member2@example.test')).id, pg_temp.stamp('member2@example.test'));
select ok((select updates from public.email_prefs where user_id = '00000000-0000-0000-0000-0000000000d2') = false
    and (pg_temp.row('member2@example.test')).state = 'unsubscribed',
  'a subscription''s link also turns off the same address''s Member updates');
select is((pg_temp.row('member2@example.test', '00000000-0000-0000-0000-00000000000c')).state, 'active'::public.subscription_state,
  'the same address on another page stays subscribed: an unsubscribe is per page');
update public.email_prefs set updates = true, consent_version = 2, consent_at = now() where user_id = '00000000-0000-0000-0000-0000000000d2';
update public.email_subscriptions set state = 'active', unsubscribed_at = null where address_hash = pg_temp.h('addr:member2@example.test');
select public.email_unsubscribe('m', '00000000-0000-0000-0000-0000000000d2', pg_temp.mstamp('00000000-0000-0000-0000-0000000000d2'));
select ok((select updates from public.email_prefs where user_id = '00000000-0000-0000-0000-0000000000d2') = false
    and (pg_temp.row('member2@example.test')).state = 'unsubscribed',
  'a Member''s link also unsubscribes the same address''s subscription');
-- Old links never stop a later opt-in. A subscription's link for a row already unsubscribed (its stamp still matches)
-- leaves the Member who switched on since alone.
update public.email_prefs set updates = true, consent_version = 2, consent_at = now() where user_id = '00000000-0000-0000-0000-0000000000d2';
select public.email_unsubscribe('s', (pg_temp.row('member2@example.test')).id, pg_temp.stamp('member2@example.test'));
select is((select updates from public.email_prefs where user_id = '00000000-0000-0000-0000-0000000000d2'), true,
  'an old subscription link of an unsubscribed row does not turn off a later Member switch-on');
-- A Member's link carries its consent time: after a new switch-on (a new consent time) the old link does nothing, also
-- to a later subscription of the same address.
update public.email_prefs set consent_at = now() - interval '1 day' where user_id = '00000000-0000-0000-0000-0000000000d2';
create temp table mstale as select pg_temp.mstamp('00000000-0000-0000-0000-0000000000d2') as stamp;
update public.email_prefs set consent_at = now() where user_id = '00000000-0000-0000-0000-0000000000d2';
update public.email_subscriptions set state = 'active', unsubscribed_at = null where address_hash = pg_temp.h('addr:member2@example.test')
  and page_id = '00000000-0000-0000-0000-00000000000a';
select public.email_unsubscribe('m', '00000000-0000-0000-0000-0000000000d2', (select stamp from mstale));
select ok((select updates from public.email_prefs where user_id = '00000000-0000-0000-0000-0000000000d2') and (pg_temp.row('member2@example.test')).state = 'active',
  'an old Member link does nothing after a new switch-on, nor to a later subscription of the address');
update public.email_prefs set updates = false where user_id = '00000000-0000-0000-0000-0000000000d2';
update public.email_subscriptions set state = 'unsubscribed', unsubscribed_at = now() where address_hash = pg_temp.h('addr:member2@example.test')
  and page_id = '00000000-0000-0000-0000-00000000000a';
select lives_ok($$ select public.email_unsubscribe('s', gen_random_uuid()) $$, 'an unknown id is nothing');
select lives_ok($$ select public.email_unsubscribe('x', '00000000-0000-0000-0000-0000000000d1') $$, 'an unknown kind is nothing');
select is((select updates from public.email_prefs where user_id = '00000000-0000-0000-0000-0000000000d1'), true, 'and changes no one');

-- Owner (O14, O15): the co-editor and a Member are refused like on every owner function (E33).
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e7');
select throws_ok($$ select public.owner_remove_subscribers(array[gen_random_uuid()]) $$, '42501', null, 'a co-editor cannot remove subscribers');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select throws_ok($$ select public.owner_remove_subscribers(array[gen_random_uuid()]) $$, '42501', null, 'nor can a Member');
select throws_ok($$ select public.owner_email_save(7, true, 1, true) $$, '42501', null, 'nor switch the digest');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.owner_members_get() -> 'subscribers', jsonb_build_array(jsonb_build_object('id', (pg_temp.row('sub1@example.test')).id,
    'email', 'sub1@example.test', 'confirmed_at', public.iso_utc(now()))),
  'O15 lists the active subscribers only, with their address and confirmation time');
select is(public.owner_members_get() -> 'subscriber_cap', '50'::jsonb, 'and the cap');
select is(public.owner_email_get() -> 'subscribers', jsonb_build_object('notify', false, 'active', 1, 'cap', 50, 'last_digest_at', null),
  'O14 shows the switch (off by default), the active count, the cap and no digest yet');
select is(public.owner_email_save(7, true, 1, true) -> 'subscribers' -> 'notify', 'true'::jsonb, 'the owner turns the digest on');
select is((select array[version::text, (last_digest_at = now())::text] from public.page_email_settings
  where page_id = '00000000-0000-0000-0000-00000000000a'), array['2', 'true'],
  'the version moves and the first switch-on starts the count: only what is published later is news');
select is(public.owner_email_save(7, true, 1, false), null, 'a stale version that changes the switch is a conflict');
select is((public.owner_email_save(8, true, 2) -> 'subscribers' -> 'notify'), 'true'::jsonb, 'a save without the switch keeps it');
update public.page_email_settings set last_digest_at = now() - interval '1 day' where page_id = '00000000-0000-0000-0000-00000000000a';
select public.owner_email_save(8, true, 3, false);
select public.owner_email_save(8, true, 4, true);
select is((select last_digest_at from public.page_email_settings where page_id = '00000000-0000-0000-0000-00000000000a'), now(),
  'every switch back on starts the count again: nothing published while it was off is announced');
update public.page_email_settings set last_digest_at = now() - interval '1 day' where page_id = '00000000-0000-0000-0000-00000000000a';
select public.owner_email_save(9, true, 5, true);
select is((select last_digest_at from public.page_email_settings where page_id = '00000000-0000-0000-0000-00000000000a'),
  now() - interval '1 day', 'a save that leaves it on keeps the count');
select is(public.owner_remove_subscribers(array[(pg_temp.row('m4@example.test', '00000000-0000-0000-0000-00000000000c')).id, gen_random_uuid()]),
  '{"removed": 0, "gone": 2}'::jsonb, 'another page''s and unknown ids count as gone');
select ok((pg_temp.row('m4@example.test', '00000000-0000-0000-0000-00000000000c')).id is not null, 'and the other page''s row stays');
select throws_ok($$ select public.owner_remove_subscribers(array[]::uuid[]) $$, '22023', null, 'an empty list is refused');
select throws_ok($$ select public.owner_remove_subscribers(array[null]::uuid[]) $$, '22023', null, 'a null id is refused');

-- The Member's updates switch (G24's choice later, Account sheet): turning on needs the current notice version.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2');
select is(public.account_open() -> 'account', '{"display_name": "[GUEST_2]", "updates": false}'::jsonb, 'the summary says updates are off');
select is(public.account_set_updates(true, 1), '{"error": "needs_consent"}'::jsonb, 'on with an older notice: needs_consent');
select is(public.account_set_updates(true, null), '{"error": "needs_consent"}'::jsonb, 'on without a version: needs_consent');
select is((select updates from public.email_prefs where user_id = '00000000-0000-0000-0000-0000000000d2'), false, 'nothing stored');
select is(public.account_set_updates(true, 2), '{"updates": true}'::jsonb, 'on with the current notice');
select ok((select updates and consent_version = 2 and consent_at = now() from public.email_prefs
  where user_id = '00000000-0000-0000-0000-0000000000d2'), 'with the version and the time');
select is(public.account_set_updates(false, null), '{"updates": false}'::jsonb, 'off needs no version');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select throws_ok($$ select public.account_set_updates(false, null) $$, '42501', null, 'an owner account is no Member');

-- The digest's due pages (E58): nothing new since the baseline is nothing due.
select is(pg_temp.due(), null, 'nothing published since the switch-on: page A is not due');
update public.page_email_settings set last_digest_at = now() - interval '1 hour' where page_id = '00000000-0000-0000-0000-00000000000a';
insert into public.items (id, page_id, kind, lang, title, event_date, date_precision, sort_order) values
  ('00000000-0000-0000-0000-0000000001b1', '00000000-0000-0000-0000-00000000000a', 'memory', 'en', '[MEMORY]', '2023-07-01', 'day', 1),
  ('00000000-0000-0000-0000-0000000001b2', '00000000-0000-0000-0000-00000000000a', 'anniversary', 'en', '[ANNIVERSARY]', '2023-07-02', 'day', 2),
  ('00000000-0000-0000-0000-0000000001b3', '00000000-0000-0000-0000-00000000000a', 'memory', 'en', '[OLD]', '2023-07-03', 'day', 3),
  ('00000000-0000-0000-0000-0000000001b4', '00000000-0000-0000-0000-00000000000a', 'memory', 'en', '[DRAFT]', '2023-07-04', 'day', 4),
  ('00000000-0000-0000-0000-0000000001d1', '00000000-0000-0000-0000-00000000000d', 'memory', 'en', '[MEMORY]', '2023-07-01', 'day', 1);
update public.items i set status = 'published', published = public.item_snapshot(i), published_at = now() - interval '1 minute'
  where i.id in ('00000000-0000-0000-0000-0000000001b1', '00000000-0000-0000-0000-0000000001b2', '00000000-0000-0000-0000-0000000001d1');
update public.items i set status = 'published', published = public.item_snapshot(i), published_at = now() - interval '1 day'
  where i.id = '00000000-0000-0000-0000-0000000001b3';
select pg_temp.active(a) from unnest(array['both@example.test', 'u1@example.test', 'u2@example.test', 'u3@example.test', 'u4@example.test']) a;
select is((pg_temp.due() ->> 'count')::int, 2, 'two items published since: a memory and a Together item; not the older one or a draft');
select is(pg_temp.due() -> 'vanity_name', 'null'::jsonb, 'a Token-only page has no address to link');
select is((select array_agg(r ->> 'address' order by r ->> 'address') from jsonb_array_elements(pg_temp.due() -> 'recipients') r),
  array['both@example.test', 'member1@example.test', 'member5@example.test', 'sub1@example.test', 'u1@example.test',
    'u2@example.test', 'u3@example.test', 'u4@example.test'],
  'recipients: active subscribers and Members with updates on, each address once; not pending, unsubscribed or switched off');
select is((select jsonb_build_object('lang', r -> 'lang', 'both', r ->> 'subscription' is not null and r ->> 'member' = '00000000-0000-0000-0000-0000000000d3')
    from jsonb_array_elements(pg_temp.due() -> 'recipients') r where r ->> 'address' = 'both@example.test'),
  '{"lang": "en", "both": true}'::jsonb, 'a Member who also subscribed is one recipient with both ids, in the subscription''s language');
select is((select r -> 'lang' from jsonb_array_elements(pg_temp.due() -> 'recipients') r where r ->> 'address' = 'member1@example.test'),
  '"vi"'::jsonb, 'a Member gets the page''s default language');

-- The claim (E50 dispatch gate): one per address since the last digest, keyed by the page's day and the address hash.
select throws_ok($$ select public.worker_email_claim('updates:00000000-0000-0000-0000-00000000000a:2026-01-01:' || encode(pg_temp.h('x'), 'hex'),
  '00000000-0000-0000-0000-00000000000a', 'updates', pg_temp.h('x')) $$, '22023', null, 'a digest cannot be claimed past the gate');
select is(pg_temp.claim('both@example.test') - 'id', jsonb_build_object('status', 'claimed', 'count', 2,
    'key', 'updates:00000000-0000-0000-0000-00000000000a:' || to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD') || ':'
      || encode(pg_temp.h('addr:both@example.test'), 'hex')),
  'claimed with its key (the page''s day and the address hash) and the count the claim recomputed');
select is(pg_temp.claim('both@example.test'), '{"status": "duplicate"}'::jsonb, 'one mail per address');
select is(pg_temp.claim('stranger@example.test'), '{"status": "ineligible"}'::jsonb, 'an address that is no recipient is not claimed');
select ok(not exists (select 1 from public.email_log where recipient_hash = pg_temp.h('addr:stranger@example.test')), 'and logs nothing');
select public.email_unsubscribe('s', (pg_temp.row('u1@example.test')).id, pg_temp.stamp('u1@example.test'));
select is(pg_temp.claim('u1@example.test'), '{"status": "ineligible"}'::jsonb, 'after unsubscribe: not claimed');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.owner_remove_subscribers(array[(pg_temp.row('u2@example.test')).id]);
select public.owner_remove_members(array['00000000-0000-0000-0000-0000000000d5'::uuid]);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.account_set_updates(false, null);
select is(pg_temp.claim('u2@example.test'), '{"status": "ineligible"}'::jsonb, 'after the owner removed the subscriber: not claimed');
select is(pg_temp.claim('member5@example.test'), '{"status": "ineligible"}'::jsonb, 'after the Member was removed: not claimed');
select is(pg_temp.claim('member1@example.test'), '{"status": "ineligible"}'::jsonb, 'after the Member turned updates off: not claimed');
insert into public.email_suppressions (address_hash, reason) values (pg_temp.h('addr:u3@example.test'), 'bounce');
select is(pg_temp.claim('u3@example.test'), '{"status": "suppressed"}'::jsonb, 'a suppressed address: logged as suppressed, not sent');
update public.pages set visibility = 'private' where id = '00000000-0000-0000-0000-00000000000a';
select is(pg_temp.claim('u4@example.test'), '{"status": "ineligible"}'::jsonb, 'after the page went Private: not claimed');
update public.pages set visibility = 'token_only' where id = '00000000-0000-0000-0000-00000000000a';
update public.page_email_settings set notify_subscribers = false where page_id = '00000000-0000-0000-0000-00000000000a';
select is(pg_temp.claim('u4@example.test'), '{"status": "ineligible"}'::jsonb, 'after the switch went off: not claimed');
update public.page_email_settings set notify_subscribers = true where page_id = '00000000-0000-0000-0000-00000000000a';
update public.items i set status = 'draft', published = null where i.page_id = '00000000-0000-0000-0000-00000000000a';
select is(pg_temp.claim('u4@example.test'), '{"status": "ineligible"}'::jsonb, 'after everything new was unpublished: not claimed');
select is(pg_temp.due(), null, 'and the page is not due');
update public.items i set status = 'published', published = public.item_snapshot(i)
  where i.id in ('00000000-0000-0000-0000-0000000001b1', '00000000-0000-0000-0000-0000000001b2');
update public.page_sections set enabled = false where page_id = '00000000-0000-0000-0000-00000000000a' and section in ('memories', 'together');
select is(pg_temp.claim('u4@example.test'), '{"status": "ineligible"}'::jsonb, 'items in sections turned off are no news');
update public.page_sections set enabled = true where page_id = '00000000-0000-0000-0000-00000000000a' and section in ('memories', 'together');
select is(pg_temp.claim('u4@example.test') ->> 'count', '2', 'republished in enabled sections: claimed again, counting what is published now');

-- Before the one retry the gate looks again; an ineligible recipient's queued mail is failed, never resent.
select is(public.worker_updates_retry((select id from public.email_log where recipient_hash = pg_temp.h('addr:u4@example.test')), 'u4@example.test'),
  true, 'a still eligible recipient may be retried');
select public.email_unsubscribe('s', (pg_temp.row('u4@example.test')).id, pg_temp.stamp('u4@example.test'));
select is(public.worker_updates_retry((select id from public.email_log where recipient_hash = pg_temp.h('addr:u4@example.test')), 'u4@example.test'),
  false, 'after unsubscribe the retry is refused');
select is((select status::text from public.email_log where recipient_hash = pg_temp.h('addr:u4@example.test')), 'failed',
  'and the queued row is failed, so no later run resends it');

-- M1: news is counted per recipient from its own last digest. A page left part-way (cap or time) resumes the next day:
-- who already got a mail hears only of what was published since that mail.
update public.email_log set created_at = now() - interval '30 minutes',
    dedupe_key = replace(dedupe_key, to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD'), to_char((now() at time zone 'UTC')::date - 1, 'YYYY-MM-DD'))
  where recipient_hash = pg_temp.h('addr:both@example.test');
update public.items set published_at = now() - interval '45 minutes' where id = '00000000-0000-0000-0000-0000000001b1';
select is(pg_temp.claim('both@example.test') ->> 'count', '1',
  'after a part-way run, the next day: a recipient already mailed hears of the one item published since its mail');
-- A completed run, then more news the same page-local day: the day's key is taken, so the recipient waits (held) and the
-- page stays due rather than being marked done.
update public.email_log set created_at = now() - interval '10 minutes' where recipient_hash = pg_temp.h('addr:both@example.test');
update public.page_email_settings set last_digest_at = now() - interval '10 minutes' where page_id = '00000000-0000-0000-0000-00000000000a';
select is(pg_temp.claim('both@example.test'), '{"status": "held"}'::jsonb,
  'news after a completed run the same day: held for the next day''s key, not skipped');
update public.email_log set created_at = now() - interval '1 minute' where recipient_hash = pg_temp.h('addr:both@example.test');
select is(pg_temp.claim('both@example.test'), '{"status": "duplicate"}'::jsonb, 'a recipient told of everything is skipped');
-- A failed mail told nothing: news is counted from the baseline for its recipient.
insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status, created_at)
values ('00000000-0000-0000-0000-00000000000a', 'updates:00000000-0000-0000-0000-00000000000a:'
    || to_char((now() at time zone 'UTC')::date - 1, 'YYYY-MM-DD') || ':' || encode(pg_temp.h('addr:sub1@example.test'), 'hex'),
  'updates', pg_temp.h('addr:sub1@example.test'), 'failed', now() - interval '30 seconds');
select is(pg_temp.claim('sub1@example.test') ->> 'count', '1', 'after a failed mail, the recipient gets the count since the baseline');
select lives_ok($$ select public.worker_updates_done('00000000-0000-0000-0000-00000000000a') $$, 'the page is done');
select is((select last_digest_at from public.page_email_settings where page_id = '00000000-0000-0000-0000-00000000000a'), now(),
  'its baseline is now');
select is(pg_temp.due(), null, 'nothing new since: not due (E58)');
select is(pg_temp.claim('sub1@example.test'), '{"status": "ineligible"}'::jsonb, 'and nothing is claimed');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is((public.owner_email_get() -> 'subscribers' ->> 'last_digest_at'), public.iso_utc(now()), 'O14 shows when the last digest finished');

-- E58: new items but nobody eligible: due with no recipients, so nothing is claimed; a Published page links its address.
insert into public.page_email_settings (page_id, notify_subscribers, last_digest_at) values ('00000000-0000-0000-0000-00000000000d', true, now() - interval '1 day');
select is(pg_temp.due('00000000-0000-0000-0000-00000000000d'), jsonb_build_object('page_id', '00000000-0000-0000-0000-00000000000d', 'count', 1,
  'vanity_name', 'sub-page', 'recipients', '[]'::jsonb), 'nobody eligible: due with no recipients, and the Published address');
select pg_temp.active('pub1@example.test', '00000000-0000-0000-0000-00000000000d');

-- Subscription confirmations (anyone may ask for one, T6.2): none past 50 of the day's 90, so the digest keeps 20 that
-- confirmations cannot reach. No per-page limit (Q190): on an event day one page may use the whole share.
insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status)
select '00000000-0000-0000-0000-00000000000d', 'subscribe:' || gen_random_uuid() || ':0', 'subscribe', pg_temp.h('page-filler'), 'sent'
from generate_series(1, 25);
select is(public.worker_email_claim('subscribe:' || gen_random_uuid() || ':0', '00000000-0000-0000-0000-00000000000d', 'subscribe', pg_temp.h('y')) ->> 'status',
  'claimed', 'a page''s 26th confirmation today still goes');
delete from public.email_log where recipient_hash = pg_temp.h('y');
insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status)
select '00000000-0000-0000-0000-00000000000c', 'test:' || gen_random_uuid(), 'test', pg_temp.h('filler'), 'sent'
from generate_series(1, 49 - public.email_sent_today());
select is(public.worker_email_claim('subscribe:' || gen_random_uuid() || ':0', '00000000-0000-0000-0000-00000000000c', 'subscribe', pg_temp.h('y')) ->> 'status',
  'claimed', 'at 49 of the day''s mail a confirmation still goes');
select is(public.worker_email_claim('subscribe:' || gen_random_uuid() || ':0', '00000000-0000-0000-0000-00000000000c', 'subscribe', pg_temp.h('y')),
  '{"status": "cap_reached"}'::jsonb, 'at 50 of the day''s mail, confirmations stop on every page');
select is(pg_temp.claim('pub1@example.test', '00000000-0000-0000-0000-00000000000d') ->> 'status', 'claimed',
  'while the digest still goes');
delete from public.email_log where recipient_hash = pg_temp.h('addr:pub1@example.test');

-- The daily cap: the digest stops at 70 of the 90, so the owner's own mail and account mail keep their room.
insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status)
select '00000000-0000-0000-0000-00000000000c', 'test:' || gen_random_uuid(), 'test', pg_temp.h('filler'), 'sent'
from generate_series(1, 69 - public.email_sent_today());
select is(pg_temp.claim('pub1@example.test', '00000000-0000-0000-0000-00000000000d') ->> 'status', 'claimed', 'at 69 a digest still fits');
delete from public.email_log where recipient_hash = pg_temp.h('addr:pub1@example.test');
insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status)
values ('00000000-0000-0000-0000-00000000000c', 'test:' || gen_random_uuid(), 'test', pg_temp.h('filler'), 'sent');
select is(pg_temp.claim('pub1@example.test', '00000000-0000-0000-0000-00000000000d'), '{"status": "cap_reached"}'::jsonb,
  'at 70 the digest waits for the next run');
select is(public.worker_email_claim('subscribe:' || gen_random_uuid() || ':0', '00000000-0000-0000-0000-00000000000c', 'subscribe', pg_temp.h('x')),
  '{"status": "cap_reached"}'::jsonb, 'and confirmations stay stopped at 70, so visitors cannot use up the Members'' mail');
select is(public.worker_email_claim('test:' || gen_random_uuid(), '00000000-0000-0000-0000-00000000000c', 'test', pg_temp.h('owner')) ->> 'status',
  'claimed', 'while the owner''s mail still goes');

-- Page deletion: everything goes with the page; nothing is claimed for it.
delete from public.pages where id = '00000000-0000-0000-0000-00000000000d';
select is(pg_temp.claim('pub1@example.test', '00000000-0000-0000-0000-00000000000d'), '{"status": "ineligible"}'::jsonb,
  'a deleted page: not claimed');

-- The purge (data model §7): pending rows after 24 hours; an unsubscribed address after 30 days (its hash stays); day-old
-- limiter rows.
update public.email_subscriptions set confirm_expires_at = now() - interval '1 second' where address_hash = pg_temp.h('addr:late@example.test');
update public.email_subscriptions set unsubscribed_at = now() - interval '31 days' where address_hash = pg_temp.h('addr:u1@example.test');
insert into public.rate_limit_hits (scope, key_hash, window_start) values ('subscribe_ip', pg_temp.h('old'), now() - interval '25 hours');
select pg_temp.sub('lapsed@example.test', 's7');
update public.email_subscriptions set confirm_expires_at = now() - interval '1 second' where address_hash = pg_temp.h('addr:lapsed@example.test');
select is(public.worker_subscriber_sweep(), '{"expired": 2, "cleared": 1}'::jsonb,
  'the sweep handles both lapsed pending rows and clears the old unsubscribed address');
select ok((pg_temp.row('lapsed@example.test')).id is null and (pg_temp.row('sub1@example.test')).id is not null,
  'a lapsed pending row is gone, an active one stays');
select ok((select r.state = 'unsubscribed' and r.email is null and r.confirm_secret_hash is null and r.address_hash = pg_temp.h('addr:late@example.test')
  from pg_temp.row('late@example.test') r), 'a lapsed request for an unsubscribed address returns to unsubscribed, keeping only its hash');
select ok((select r.email is null and r.address_hash = pg_temp.h('addr:u1@example.test') and r.state = 'unsubscribed'
  from pg_temp.row('u1@example.test') r), 'the old unsubscribed row keeps only its hash');
select is((pg_temp.row('u4@example.test')).email, 'u4@example.test', 'a recent unsubscribe keeps its address for now');
select ok(not exists (select 1 from public.rate_limit_hits where key_hash = pg_temp.h('old')), 'old limiter rows are gone');

select * from finish();
rollback;
