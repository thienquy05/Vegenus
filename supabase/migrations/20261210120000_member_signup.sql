-- T3.6b: Member sign-up, sign-in reads and posting (token flow §5.1, §10.3; data model §3.5-§3.9, §7; privacy design
-- §4.2, §4.3, §7; PRD E33, E36, E38, E44, E45, E48, Q38, Q79, Q100, Q169).
-- The steps made without a verified identity (code check, registration, the database phases of verification, the
-- reset target, "Keep me signed in" rows and the daily sweep) run as vegenus_server only, keyed by HMACs the app
-- computes (no raw IP, device or code reaches the database; an address only where mail needs it). Verification is three
-- phases because Auth is a separate service: (a) join_verify_start persists the consent with the move to confirming and
-- stores the new Auth id before any Auth call; (b) the app creates the Auth user with that id; (c) join_verify_finish
-- revalidates everything under the page row lock and makes the Member. Any deletion of a registration that names an
-- Auth id which did not become a Member enqueues that exact id in auth_deletion_outbox first (a trigger, so a page
-- delete, a purge and a failed revalidation all do it). The account_* functions are the signed-in Member's reads and
-- post, granted to authenticated and keyed by auth.uid() alone. RLS on, no table grants.
-- ponytail: registration states are pending and confirming only: a failed confirmation deletes its row (the trigger
-- keeps the cleanup durable), and a finished one keeps the row without its address until the daily sweep, so a lost
-- answer can still be told apart from a used link

-- Q170b (owner, 2026-11-28): the notice names the Member sign-in and "Keep me signed in" cookies, so its version rises
-- with src/lib/privacy.ts; consent to version 1 is asked again.
create or replace function public.privacy_notice_version() returns smallint
language sql immutable set search_path = '' as $$ select 2::smallint $$;

alter type public.email_template add value 'join';
alter type public.email_template add value 'reset';

create type public.registration_state as enum ('pending', 'confirming');

-- When an invite code last changed state, for the purge (owner_revoke_invite_code and the sign-up steps move it).
alter table public.invite_codes add column changed_at timestamptz not null default now();
create function public.invite_codes_changed() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.changed_at := now();
  return new;
end
$$;
create trigger invite_codes_changed before update on public.invite_codes
  for each row when (old.state is distinct from new.state) execute function public.invite_codes_changed();
-- A redeemed code ages from its Member's removal, not from the redemption.
create function public.invite_codes_member_gone() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.invite_codes c set changed_at = now()
    where c.state = 'redeemed' and c.redeemed_user_id = old.user_id and c.page_id = old.page_id;
  return null;
end
$$;
create trigger invite_codes_member_gone after delete on public.guest_accounts
  for each row execute function public.invite_codes_member_gone();

-- G24's account consent (privacy design §4.2, §7), copied from the registration.
alter table public.guest_accounts
  add column account_consent_version smallint check (account_consent_version > 0),
  add column account_consent_at timestamptz;

-- One registration per code (data model §3.6). email: needed to send the link, cleared once the Member exists.
-- claimed_until: a confirmation in flight (phase a to c), so a concurrent request answers in progress while a later
-- retry or recovery goes ahead.
create table public.pending_registrations (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.pages on delete cascade,
  invite_code_id uuid not null unique references public.invite_codes on delete cascade,
  email text check (char_length(email) between 3 and 254),
  address_hash bytea not null check (octet_length(address_hash) = 32),
  display_name text check (display_name is nfc normalized and char_length(display_name) between 1 and 40),
  lang public.lang not null,
  state public.registration_state not null default 'pending',
  link_secret_hash bytea not null unique check (octet_length(link_secret_hash) = 32),
  resend_count smallint not null default 0 check (resend_count between 0 and 3),
  last_sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  auth_user_id uuid unique,
  claimed_until timestamptz,
  updates_opt_in boolean,
  consent_version smallint check (consent_version > 0),
  consent_at timestamptz,
  account_consent_version smallint check (account_consent_version > 0),
  account_consent_at timestamptz,
  created_at timestamptz not null default now(),
  check (state = 'pending' or (auth_user_id is not null and updates_opt_in is not null and account_consent_version is not null
    and account_consent_at is not null)),
  check (email is not null or state = 'confirming')
);
create index pending_registrations_page on public.pending_registrations (page_id);
alter table public.pending_registrations enable row level security;

-- G24's updates choice (data model §3.7); T3.7 sends by it.
create table public.email_prefs (
  user_id uuid primary key references public.guest_accounts on delete cascade,
  page_id uuid not null references public.pages on delete cascade,
  updates boolean not null default false,
  consent_version smallint check (consent_version > 0),
  consent_at timestamptz,
  check (not updates or (consent_version is not null and consent_at is not null))
);
alter table public.email_prefs enable row level security;

-- A Member's wish keeps its name when the account goes (data model §3.5).
alter table public.guestbook_entries
  add column account_id uuid references public.guest_accounts on delete set null,
  add constraint guestbook_entries_account check (account_id is null or author_kind = 'account');

-- "Keep me signed in" (privacy design §4.3, §7): one row per sign-in session that ticked it; read by the cookie writer
-- on every refresh, never extended. No page: an owner session has none before setup.
create table public.session_keep (
  session_id uuid primary key,
  user_id uuid not null references auth.users on delete cascade,
  consent_version smallint not null check (consent_version > 0),
  consent_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.session_keep enable row level security;

-- Data model §3.8: whatever deletes a registration whose Auth id did not become a Member (a failed revalidation, the
-- sweep, a re-registration of a lapsed code, a page delete or an invite purge by cascade) records that exact id first.
create function public.pending_registrations_cleanup() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.auth_user_id is not null
    and not exists (select 1 from public.guest_accounts g where g.user_id = old.auth_user_id)
    and not exists (select 1 from public.invite_codes c where c.id = old.invite_code_id and c.state = 'redeemed'
      and c.redeemed_user_id = old.auth_user_id) then
    insert into public.auth_deletion_outbox (user_id, page_id, source) values (old.auth_user_id, old.page_id, 'registration')
      on conflict (user_id) where state = 'pending' do nothing;
  end if;
  return old;
end
$$;
create trigger pending_registrations_cleanup before delete on public.pending_registrations
  for each row execute function public.pending_registrations_cleanup();

-- An address that already holds an account: any Auth user with it, except a removed Member's that only waits for its
-- Auth cleanup (T3.6a carry: such an address may sign up again; verification deletes that user inline). Only a user
-- our server marked as a Member can be that exception, so an owner's is never reused or deleted.
create function public.join_address_taken(email text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from auth.users u where lower(u.email) = lower(btrim(join_address_taken.email))
    and not (coalesce(u.raw_app_meta_data ->> 'member' = 'true', false) and exists (select 1 from public.auth_deletion_outbox o where o.user_id = u.id and o.state = 'pending')
      and not exists (select 1 from public.guest_accounts g where g.user_id = u.id)
      and not exists (select 1 from public.memberships m where m.user_id = u.id)))
$$;

-- What every step of a live registration needs (token flow §10.3 step 3a, 3c): the window and the invite deadline not
-- passed, the code still reserved for this registration's address, the cap held.
create function public.join_live(r public.pending_registrations, c public.invite_codes) returns boolean
language sql stable set search_path = '' as $$
  select r.expires_at >= now() and c.state = 'reserved' and c.reserved_for_hash = r.address_hash and c.reserved_until >= now()
    and (c.expires_at is null or c.expires_at > now()) and public.members_used(r.page_id) <= public.members_cap()
$$;

-- 1. The code check (E38): ok for an open or live-reserved code; wrong, used, revoked and expired are one invalid. Only
-- wrong answers count: 5 per IP and per device in a rolling hour, and the fifth starts a one-hour lockout; 500 a UTC
-- day for everyone. A locked caller learns nothing about the code.
create function public.join_code(code_hash bytea, ip_key bytea, device_key bytea) returns text
language plpgsql security definer set search_path = '' as $$
declare
  day_key constant bytea := sha256('join_code_day'::bytea);
  day_start timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  k record;
begin
  if octet_length(join_code.code_hash) is distinct from 32 or octet_length(join_code.ip_key) is distinct from 32
    or octet_length(join_code.device_key) is distinct from 32 then
    raise exception 'join_code needs three 32-byte keys' using errcode = '22023';
  end if;
  for k in select * from (values ('join_code_ip', join_code.ip_key), ('join_code_device', join_code.device_key)) v(scope, key) loop
    perform pg_advisory_xact_lock(hashtextextended(k.scope || encode(k.key, 'hex'), 0));
    delete from public.rate_limit_hits h where h.scope = k.scope and h.key_hash = k.key and h.window_start <= now() - interval '1 hour';
  end loop;
  if exists (select 1 from public.rate_limit_hits h where h.count >= 5
      and ((h.scope = 'join_code_ip' and h.key_hash = join_code.ip_key) or (h.scope = 'join_code_device' and h.key_hash = join_code.device_key)))
    or exists (select 1 from public.rate_limit_hits h where h.scope = 'join_code_day' and h.key_hash = day_key
      and h.window_start = day_start and h.count >= 500) then
    return 'rate_limited';
  end if;
  if exists (select 1 from public.invite_codes c where c.code_hash = join_code.code_hash
      and public.invite_shown_state(c.state, c.expires_at, c.reserved_until) in ('open', 'reserved')) then
    return 'ok';
  end if;
  for k in select * from (values ('join_code_ip', join_code.ip_key), ('join_code_device', join_code.device_key)) v(scope, key) loop
    update public.rate_limit_hits h set count = h.count + 1, window_start = case when h.count + 1 >= 5 then now() else h.window_start end
      where h.scope = k.scope and h.key_hash = k.key;
    if not found then
      insert into public.rate_limit_hits (scope, key_hash, window_start) values (k.scope, k.key, now());
    end if;
  end loop;
  insert into public.rate_limit_hits as h (scope, key_hash, window_start) values ('join_code_day', day_key, day_start)
    on conflict (scope, key_hash, window_start) do update set count = h.count + 1;
  return 'invalid';
end
$$;

-- 2. Start sign-up (token flow §10.3 step 2; E44, E45; Q170a). Every address reserves the code alike. Answers send (a
-- mail to queue: a new registration or a resend, with what the mail needs), quiet (the same 200 with no row and nothing
-- sent: an address with an account, the per-address limit, a resend within 60 seconds, after 3, or while confirming), invalid (wrong, used, revoked, expired, or live for another
-- address) or rate_limited (30 per IP per rolling 24 hours). Under the page row lock: lapsed rows go first, then the
-- reserve-or-reuse statement. link_secret_hash: SHA-256 of the new link secret, used only when a mail is sent.
create function public.join_register(code_hash bytea, address_hash bytea, email text, display_name text, lang public.lang,
  link_secret_hash bytea, ip_key bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  addr text := lower(btrim(join_register.email));
  name text := case when join_register.display_name is not null then public.wish_text(join_register.display_name, 40, false) end;
  c public.invite_codes;
  r public.pending_registrations;
  page uuid;
  until timestamptz;
  quiet jsonb;
begin
  if octet_length(join_register.code_hash) is distinct from 32 or octet_length(join_register.address_hash) is distinct from 32
    or octet_length(join_register.link_secret_hash) is distinct from 32 or octet_length(join_register.ip_key) is distinct from 32
    or join_register.lang is null or addr is null or char_length(addr) > 254 or addr !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'
    or char_length(name) > 40 then
    raise exception 'join_register needs 32-byte keys, an address, a language and a name of at most 40 characters or none'
      using errcode = '22023';
  end if;
  if (select w.hits from public.wish_bucket('join_register_ip', join_register.ip_key) w) > 30 then
    return '{"status": "rate_limited"}';
  end if;
  select i.page_id into page from public.invite_codes i where i.code_hash = join_register.code_hash;
  if page is null then
    return '{"status": "invalid"}';
  end if;
  perform 1 from public.pages p where p.id = page for update;
  select * into c from public.invite_codes i where i.code_hash = join_register.code_hash for update;
  if public.invite_shown_state(c.state, c.expires_at, c.reserved_until) not in ('open', 'reserved')
    or (c.state = 'reserved' and c.reserved_until >= now() and c.reserved_for_hash <> join_register.address_hash) then
    return '{"status": "invalid"}';
  end if;
  delete from public.pending_registrations p where p.invite_code_id = c.id and p.expires_at < now();
  update public.invite_codes i
    set state = 'reserved', reserved_for_hash = join_register.address_hash,
      reserved_until = case when i.state = 'reserved' and i.reserved_for_hash = join_register.address_hash and i.reserved_until >= now()
        then i.reserved_until else least(now() + interval '30 minutes', i.expires_at) end
    where i.id = c.id and (i.expires_at is null or i.expires_at > now())
      and (i.state = 'open' or (i.state = 'reserved' and i.reserved_until < now())
        or (i.state = 'reserved' and i.reserved_until >= now() and i.reserved_for_hash = join_register.address_hash))
    returning i.reserved_until into until;
  if until is null then
    return '{"status": "invalid"}';
  end if;
  -- Q170a: every address reserves the code the same way and gets the same expiry; one that already has an account or
  -- has hit its limit gets no row and no mail.
  quiet := jsonb_build_object('status', 'quiet', 'expires_at', public.iso_utc(until));
  if public.join_address_taken(addr)
    or (select w.hits from public.wish_bucket('join_register_address', join_register.address_hash) w) > 10 then
    return quiet;
  end if;
  select * into r from public.pending_registrations p where p.invite_code_id = c.id for update;
  if found then
    -- A retry by the same address: only a new link, never anything about the account (E44).
    if r.state = 'confirming' or r.last_sent_at > now() - interval '60 seconds' or r.resend_count >= 3 then
      return quiet;
    end if;
    update public.pending_registrations p set link_secret_hash = join_register.link_secret_hash, resend_count = p.resend_count + 1,
      last_sent_at = now() where p.id = r.id returning * into r;
  else
    insert into public.pending_registrations (page_id, invite_code_id, email, address_hash, display_name, lang, link_secret_hash, expires_at)
      values (page, c.id, addr, join_register.address_hash, name, join_register.lang, join_register.link_secret_hash, until)
      returning * into r;
  end if;
  return jsonb_build_object('status', 'send', 'registration_id', r.id, 'resend', r.resend_count, 'expires_at', public.iso_utc(r.expires_at),
    'email', r.email, 'lang', r.lang, 'page_id', r.page_id, 'timezone', (select p.timezone from public.pages p where p.id = page));
end
$$;

-- 3. The verification landing (G24): what it shows for a live link, or null (gone). consent_recorded: an earlier
-- confirmation stored the consent (confirming), so G24 asks only for the password. Read-only.
create function public.join_verify_open(link_secret_hash bytea) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('display_name', r.display_name, 'expires_at', public.iso_utc(r.expires_at), 'theme', p.theme, 'lang', r.lang,
    'consent_recorded', r.state = 'confirming')
  from public.pending_registrations r
  join public.invite_codes c on c.id = r.invite_code_id
  join public.pages p on p.id = r.page_id
  where r.link_secret_hash = join_verify_open.link_secret_hash and public.join_live(r, c)
$$;

-- 4. Phase a (token flow §10.3 step 3a; privacy design §4.2): done when the code is already redeemed by this
-- registration's user (a lost answer); gone when the link is not live; for a pending registration, needs_consent without
-- the account box or with another notice version (nothing stored), else the consent, the updates choice and a new Auth
-- id are stored with the move to confirming; a confirming one is in_progress while claimed, else goes ahead with its
-- first consent unchanged (retry or recovery). go and done carry what phase b needs.
create function public.join_verify_start(link_secret_hash bytea, account_consent boolean, updates boolean, consent_version int)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid;
  r public.pending_registrations;
  c public.invite_codes;
begin
  select p.page_id into page from public.pending_registrations p where p.link_secret_hash = join_verify_start.link_secret_hash;
  if page is null then
    return '{"status": "gone"}';
  end if;
  perform 1 from public.pages p where p.id = page for update;
  select * into r from public.pending_registrations p where p.link_secret_hash = join_verify_start.link_secret_hash for update;
  select * into c from public.invite_codes i where i.id = r.invite_code_id;
  if r.id is null then
    return '{"status": "gone"}';
  end if;
  if c.state = 'redeemed' and c.redeemed_user_id = r.auth_user_id then
    return jsonb_build_object('status', 'done', 'auth_user_id', r.auth_user_id,
      'email', (select u.email from auth.users u where u.id = r.auth_user_id));
  end if;
  if not public.join_live(r, c) then
    return '{"status": "gone"}';
  end if;
  if r.state = 'pending' then
    if join_verify_start.account_consent is not true or join_verify_start.consent_version is distinct from public.privacy_notice_version() then
      return '{"status": "needs_consent"}';
    end if;
    update public.pending_registrations p set state = 'confirming', auth_user_id = gen_random_uuid(),
      updates_opt_in = coalesce(join_verify_start.updates, false),
      consent_version = case when join_verify_start.updates then join_verify_start.consent_version end,
      consent_at = case when join_verify_start.updates then now() end,
      account_consent_version = join_verify_start.consent_version, account_consent_at = now(),
      claimed_until = now() + interval '30 seconds'
    where p.id = r.id returning * into r;
  elsif r.claimed_until > now() then
    return '{"status": "in_progress"}';
  else
    update public.pending_registrations p set claimed_until = now() + interval '30 seconds' where p.id = r.id;
  end if;
  return jsonb_build_object('status', 'go', 'auth_user_id', r.auth_user_id, 'email', r.email, 'display_name', r.display_name);
end
$$;

-- After phase b ended without an Auth user (a refused password, an outage): the next try may go ahead at once.
create function public.join_verify_release(link_secret_hash bytea) returns void
language sql security definer set search_path = '' as $$
  update public.pending_registrations p set claimed_until = null
  where p.link_secret_hash = join_verify_release.link_secret_hash and p.state = 'confirming'
$$;

-- Phase c's work for one registration, shared with the sweep: under the page row lock, revalidate everything (same
-- registration, confirming, the same Auth id, live, the Auth user present), then make the Member, its email_prefs and
-- redeem the code. A failed check removes the registration (its Auth id is enqueued by the trigger) and reopens the
-- code only while it is still reserved for it and unexpired; a mismatched Auth id changes nothing.
create function public.join_finish(registration uuid, auth_user_id uuid) returns text
language plpgsql set search_path = '' as $$
declare
  page uuid := (select p.page_id from public.pending_registrations p where p.id = join_finish.registration);
  r public.pending_registrations;
  c public.invite_codes;
begin
  perform 1 from public.pages p where p.id = page for update;
  select * into r from public.pending_registrations p where p.id = join_finish.registration for update;
  if r.id is null or r.state <> 'confirming' or r.auth_user_id is distinct from join_finish.auth_user_id then
    return 'failed';
  end if;
  select * into c from public.invite_codes i where i.id = r.invite_code_id for update;
  if c.state = 'redeemed' and c.redeemed_user_id = r.auth_user_id then
    return 'done';
  end if;
  if public.join_live(r, c) and exists (select 1 from auth.users u where u.id = r.auth_user_id) then
    begin
      insert into public.guest_accounts (user_id, page_id, display_name, account_consent_version, account_consent_at)
        values (r.auth_user_id, r.page_id, r.display_name, r.account_consent_version, r.account_consent_at);
      insert into public.email_prefs (user_id, page_id, updates, consent_version, consent_at)
        values (r.auth_user_id, r.page_id, r.updates_opt_in, r.consent_version, r.consent_at);
      update public.invite_codes i set state = 'redeemed', redeemed_user_id = r.auth_user_id, redeemed_at = now() where i.id = c.id;
      update public.pending_registrations p set email = null, claimed_until = null where p.id = r.id;
      return 'done';
    exception when sqlstate '23514' then
      -- The exclusivity rules refused the id (an owner account, or one waiting for cleanup): fall through to cleanup.
    end;
  end if;
  if c.state = 'reserved' and c.reserved_for_hash = r.address_hash and (c.expires_at is null or c.expires_at > now()) then
    update public.invite_codes i set state = 'open', reserved_until = null, reserved_for_hash = null where i.id = c.id;
  end if;
  delete from public.pending_registrations p where p.id = r.id;
  return 'failed';
end
$$;

-- 5. Phase c (token flow §10.3 step 3c): done or failed. When the registration is already gone (a page delete, the
-- sweep), its cleanup was enqueued then; if that cleanup finished before an in-flight Auth creation landed, the user that
-- now exists is enqueued again, but only an id a registration enqueued before, never a Member or an owner account.
create function public.join_verify_finish(link_secret_hash bytea, auth_user_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  registration uuid := (select p.id from public.pending_registrations p where p.link_secret_hash = join_verify_finish.link_secret_hash);
  page uuid;
begin
  if registration is not null then
    return public.join_finish(registration, join_verify_finish.auth_user_id);
  end if;
  select o.page_id into page from public.auth_deletion_outbox o
    where o.user_id = join_verify_finish.auth_user_id and o.source = 'registration' order by o.requested_at desc limit 1;
  if page is not null and exists (select 1 from auth.users u where u.id = join_verify_finish.auth_user_id)
    and not exists (select 1 from public.guest_accounts g where g.user_id = join_verify_finish.auth_user_id)
    and not exists (select 1 from public.memberships m where m.user_id = join_verify_finish.auth_user_id) then
    insert into public.auth_deletion_outbox (user_id, page_id, source) values (join_verify_finish.auth_user_id, page, 'registration')
      on conflict (user_id) where state = 'pending' do nothing;
  end if;
  return 'failed';
end
$$;

-- Phase b's one exception (T3.6a carry): the registration's address belongs to another Auth user, marked as a Member,
-- that only waits for its cleanup (pending in the outbox, no Member row, no membership). The app deletes exactly that id inline and marks
-- its outbox row with worker_auth_deletion_done.
create function public.join_stale_user(link_secret_hash bytea) returns table (outbox_id uuid, user_id uuid)
language sql stable security definer set search_path = '' as $$
  select o.id, u.id from public.pending_registrations r
  join auth.users u on lower(u.email) = r.email and u.id is distinct from r.auth_user_id
  join public.auth_deletion_outbox o on o.user_id = u.id and o.state = 'pending'
  where r.link_secret_hash = join_stale_user.link_secret_hash and u.raw_app_meta_data ->> 'member' = 'true'
    and not exists (select 1 from public.guest_accounts g where g.user_id = u.id)
    and not exists (select 1 from public.memberships m where m.user_id = u.id)
$$;

-- Password reset (Q169): only a Member's address names its page (for the mail log) and zone; anything else is null.
create function public.member_reset_target(email text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('page_id', p.id, 'timezone', p.timezone)
  from auth.users u
  join public.guest_accounts g on g.user_id = u.id
  join public.pages p on p.id = g.page_id
  where lower(u.email) = lower(btrim(member_reset_target.email))
  limit 1
$$;

-- "Keep me signed in": the app adds the row right after a ticked sign-in (the ids come from Auth's own answer) and the
-- cookie writer reads it on every write with the session's own token, so a forged vegenus_keep cookie or another
-- session's id reads nothing; 30 days from sign-in, never extended (Q100). A repeat changes nothing.
create function public.session_keep_add(session_id uuid, user_id uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.session_keep (session_id, user_id, consent_version, expires_at)
    values (session_keep_add.session_id, session_keep_add.user_id, public.privacy_notice_version(), now() + interval '30 days')
    on conflict on constraint session_keep_pkey do nothing;
  return (select k.expires_at from public.session_keep k
    where k.session_id = session_keep_add.session_id and k.user_id = session_keep_add.user_id);
end
$$;

create function public.session_keep_until() returns timestamptz
language sql stable security definer set search_path = '' as $$
  select k.expires_at from public.session_keep k
  where k.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid and k.user_id = auth.uid() and k.expires_at > now()
$$;

-- A password reset (Q169): every other kept session of the Member ends; the new one (named from Auth's own answer) stays.
create function public.session_keep_reset(session_id uuid, user_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.session_keep k where k.user_id = session_keep_reset.user_id and k.session_id <> session_keep_reset.session_id
$$;

-- Logout: the caller ends its own kept session, named by its verified token.
create function public.session_keep_end() returns void
language sql security definer set search_path = '' as $$
  delete from public.session_keep k
  where k.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid and k.user_id = auth.uid()
$$;

-- The daily sweep: finished registrations go; a stuck confirmation whose Auth user exists is finished while its window
-- lasts, and cleaned up once it has passed; lapsed pending registrations (and their addresses) go; revoked, expired, and
-- redeemed codes whose Member is gone go 90 days after they changed (data model §7; the O16 list stays bounded); a
-- Member's removal counts as a change of its code (invite_codes_member_gone); expired kept sessions
-- and day-old sign-up buckets go.
create function public.worker_member_sweep() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  finished int := 0;
  cleaned int := 0;
  expired int;
  invites int;
  sessions int;
begin
  delete from public.pending_registrations p using public.invite_codes c
    where c.id = p.invite_code_id and c.state = 'redeemed' and c.redeemed_user_id = p.auth_user_id;
  for r in select p.id, p.auth_user_id, p.expires_at from public.pending_registrations p
      where p.state = 'confirming' and (p.claimed_until is null or p.claimed_until < now()) loop
    if r.expires_at < now() or exists (select 1 from auth.users u where u.id = r.auth_user_id) then
      if public.join_finish(r.id, r.auth_user_id) = 'done' then
        finished := finished + 1;
      else
        cleaned := cleaned + 1;
      end if;
    end if;
  end loop;
  delete from public.pending_registrations p where p.state = 'pending' and p.expires_at < now();
  get diagnostics expired = row_count;
  delete from public.invite_codes c where c.changed_at < now() - interval '90 days' and (c.state = 'revoked'
      or (c.state = 'redeemed' and not exists (select 1 from public.guest_accounts g where g.user_id = c.redeemed_user_id and g.page_id = c.page_id)))
    or (c.state in ('open', 'reserved') and c.expires_at < now() - interval '90 days');
  get diagnostics invites = row_count;
  delete from public.session_keep k where k.expires_at <= now();
  get diagnostics sessions = row_count;
  delete from public.rate_limit_hits h where (h.scope like 'join\_%' or h.scope in ('mail_join', 'mail_reset'))
    and h.window_start < now() - interval '1 day';
  return jsonb_build_object('finished', finished, 'cleaned', cleaned, 'expired', expired, 'invites', invites, 'sessions', sessions);
end
$$;

-- account_* (design 1 §5.1): the signed-in Member's page, from auth.uid() alone; nothing without a Member row.
create function public.account_page() returns uuid
language sql stable set search_path = '' as $$
  select g.page_id from public.guest_accounts g where g.user_id = auth.uid()
$$;

create function public.account_open() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.page_summary(g.page_id) || jsonb_build_object('account', jsonb_build_object('display_name', g.display_name))
  from public.guest_accounts g where g.user_id = auth.uid()
$$;

create function public.account_list(section public.section_id, after_sort numeric default null, after_id uuid default null)
returns setof public.item_view
language sql stable security definer set search_path = '' as $$
  select * from public.list_items(public.account_page(), account_list.section, account_list.after_sort, account_list.after_id)
$$;

create function public.account_guestbook_list(after_created_at timestamptz default null, after_id uuid default null)
returns setof public.entry_view
language sql stable security definer set search_path = '' as $$
  select * from public.list_entries(public.account_page(), account_guestbook_list.after_created_at, account_guestbook_list.after_id)
$$;

create function public.account_item(item_id uuid) returns setof public.item_view
language sql stable security definer set search_path = '' as $$
  select * from public.get_item(public.account_page(), account_item.item_id)
$$;

create function public.account_media(ids uuid[], variant public.media_variant)
returns table (media_id uuid, bucket text, path text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if cardinality(account_media.ids) > 100 then
    raise exception 'account_media takes at most 100 ids' using errcode = '22023';
  end if;
  return query select * from public.page_media(public.account_page(), account_media.ids, account_media.variant);
end
$$;

-- A Member's wish (design 3 §3.9): the wish_post order with the account in place of the token. Under the page row lock
-- the Member row and the page are named again; a stored submission answers sent and charges nothing; consent as G6;
-- then 3 per account per rolling 24 hours and the page's 50 a local day, where either over its limit undoes both.
create function public.account_guestbook_post(submission_id uuid, display_name text, body text, lang public.lang, consent int)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  name text := public.wish_text(account_guestbook_post.display_name, 40, false);
  msg text := public.wish_text(account_guestbook_post.body, 500, true);
  me uuid := auth.uid();
  page uuid := public.account_page();
  tz text;
  day_start timestamptz;
  day_end timestamptz;
  page_key bytea;
  a record;
  page_hits int;
  wait timestamptz;
begin
  if account_guestbook_post.submission_id is null or account_guestbook_post.lang is null then
    raise exception 'a wish needs a submission id and a language' using errcode = '22023';
  end if;
  if page is null then
    return null;
  end if;
  select p.timezone into tz from public.pages p where p.id = page for update;
  if page is distinct from public.account_page() or not public.page_is_live(page, 'guestbook') then
    return null;
  end if;
  if exists (select 1 from public.guestbook_entries e where e.page_id = page and e.submission_id = account_guestbook_post.submission_id) then
    return '{"status": "sent"}';
  end if;
  if account_guestbook_post.consent is distinct from public.privacy_notice_version() then
    return '{"status": "needs_consent"}';
  end if;
  select w.day_start, w.day_end into day_start, day_end from public.wish_day(now(), tz) w;
  page_key := sha256(uuid_send(page));
  begin
    select * into a from public.wish_bucket('wish_account', sha256(uuid_send(me)));
    delete from public.rate_limit_hits h where h.scope = 'wish_page' and h.key_hash = page_key and h.window_start < day_start;
    insert into public.rate_limit_hits as h (scope, key_hash, window_start) values ('wish_page', page_key, day_start)
      on conflict (scope, key_hash, window_start) do update set count = h.count + 1
      returning h.count into page_hits;
    if a.hits > 3 or page_hits > 50 then
      wait := greatest(case when a.hits > 3 then a.ends end, case when page_hits > 50 then day_end end);
      raise exception 'rate limited' using errcode = 'VG429';
    end if;
  exception when sqlstate 'VG429' then
    return jsonb_build_object('status', 'rate_limited', 'retry_after', ceil(extract(epoch from wait - now()))::int, 'shared', false);
  end;
  insert into public.guestbook_entries (page_id, display_name, body, lang, submission_id, author_kind, account_id, consent_version)
    values (page, name, msg, account_guestbook_post.lang, account_guestbook_post.submission_id, 'account', me, account_guestbook_post.consent);
  return '{"status": "sent"}';
end
$$;

-- The email log takes the verification and reset mails (data model §3.7): join:<registration>:<resend>, reset:<uuid>.
alter table public.email_log drop constraint email_log_dedupe_key_check,
  add constraint email_log_dedupe_key_check check (dedupe_key ~ '^(reminder:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|wish_digest:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|test:[0-9a-f-]{36}|join:[0-9a-f-]{36}:[0-3]|reset:[0-9a-f-]{36})$');

create or replace function public.worker_email_claim(dedupe_key text, page_id uuid, template public.email_template, recipient_hash bytea)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  log_id uuid;
  wishes int;
begin
  if worker_email_claim.page_id is null or worker_email_claim.template is null
    or octet_length(worker_email_claim.recipient_hash) is distinct from 32
    or coalesce(worker_email_claim.dedupe_key, '') !~ '^(reminder:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|wish_digest:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|test:[0-9a-f-]{36}|join:[0-9a-f-]{36}:[0-3]|reset:[0-9a-f-]{36})$'
    or split_part(worker_email_claim.dedupe_key, ':', 1) <> worker_email_claim.template::text then
    raise exception 'worker_email_claim needs a key of its template, a page, a template and a 32-byte hash' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('email_send', 0));
  if worker_email_claim.template = 'test' then
    begin
      select * into t from public.wish_bucket('email_test', sha256(uuid_send(worker_email_claim.page_id)));
      if t.hits > 3 then
        raise exception 'rate limited' using errcode = 'VG429';
      end if;
    exception when sqlstate 'VG429' then
      return jsonb_build_object('status', 'rate_limited', 'retry_after', ceil(extract(epoch from t.ends - now()))::int);
    end;
  end if;
  if exists (select 1 from public.email_log l where l.dedupe_key = worker_email_claim.dedupe_key) then
    return '{"status": "duplicate"}';
  end if;
  if worker_email_claim.template = 'wish_digest' then
    wishes := (select count(*) from public.guestbook_entries e where e.page_id = worker_email_claim.page_id and e.status = 'pending');
  end if;
  if exists (select 1 from public.email_suppressions s where s.address_hash = worker_email_claim.recipient_hash) then
    insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status, wish_count)
      values (worker_email_claim.page_id, worker_email_claim.dedupe_key, worker_email_claim.template,
        worker_email_claim.recipient_hash, 'suppressed', wishes);
    return '{"status": "suppressed"}';
  end if;
  if public.email_sent_today() >= public.email_daily_cap() then
    return '{"status": "cap_reached"}';
  end if;
  -- Member mail (T3.6b review): stops at 80 a day, so the owner's reminders and digest keep the last 10 of the 90, and
  -- an address gets at most 3 resets and 4 verification mails (one registration and its 3 resends) in 24 hours.
  if worker_email_claim.template in ('join', 'reset') then
    if public.email_sent_today() >= public.email_daily_cap() - 10 then
      return '{"status": "cap_reached"}';
    end if;
    select * into t from public.wish_bucket('mail_' || worker_email_claim.template::text, worker_email_claim.recipient_hash);
    if t.hits > (case worker_email_claim.template when 'reset' then 3 else 4 end) then
      return jsonb_build_object('status', 'rate_limited', 'retry_after', ceil(extract(epoch from t.ends - now()))::int);
    end if;
  end if;
  insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status, wish_count)
    values (worker_email_claim.page_id, worker_email_claim.dedupe_key, worker_email_claim.template,
      worker_email_claim.recipient_hash, 'queued', wishes)
    returning id into log_id;
  if worker_email_claim.template = 'wish_digest' then
    insert into public.page_email_settings as s (page_id, last_wish_digest_at) values (worker_email_claim.page_id, now())
      on conflict on constraint page_email_settings_pkey do update set last_wish_digest_at = excluded.last_wish_digest_at;
    return jsonb_build_object('status', 'claimed', 'id', log_id, 'wish_count', wishes);
  end if;
  return jsonb_build_object('status', 'claimed', 'id', log_id);
end
$$;

revoke all on function public.invite_codes_changed(), public.invite_codes_member_gone(), public.pending_registrations_cleanup(), public.join_address_taken(text),
  public.join_live(public.pending_registrations, public.invite_codes), public.join_code(bytea, bytea, bytea),
  public.join_register(bytea, bytea, text, text, public.lang, bytea, bytea), public.join_verify_open(bytea),
  public.join_verify_start(bytea, boolean, boolean, int), public.join_verify_release(bytea), public.join_finish(uuid, uuid),
  public.join_verify_finish(bytea, uuid), public.join_stale_user(bytea), public.member_reset_target(text),
  public.session_keep_add(uuid, uuid), public.session_keep_reset(uuid, uuid), public.session_keep_until(), public.session_keep_end(),
  public.worker_member_sweep(), public.account_page(), public.account_open(),
  public.account_list(public.section_id, numeric, uuid), public.account_guestbook_list(timestamptz, uuid),
  public.account_item(uuid), public.account_media(uuid[], public.media_variant),
  public.account_guestbook_post(uuid, text, text, public.lang, int) from public;
grant execute on function public.join_code(bytea, bytea, bytea),
  public.join_register(bytea, bytea, text, text, public.lang, bytea, bytea), public.join_verify_open(bytea),
  public.join_verify_start(bytea, boolean, boolean, int), public.join_verify_release(bytea),
  public.join_verify_finish(bytea, uuid), public.join_stale_user(bytea), public.member_reset_target(text),
  public.session_keep_add(uuid, uuid), public.session_keep_reset(uuid, uuid), public.worker_member_sweep() to vegenus_server;
grant execute on function public.account_open(), public.account_list(public.section_id, numeric, uuid),
  public.account_guestbook_list(timestamptz, uuid), public.account_item(uuid), public.account_media(uuid[], public.media_variant),
  public.account_guestbook_post(uuid, text, text, public.lang, int), public.session_keep_until(), public.session_keep_end()
  to authenticated;
