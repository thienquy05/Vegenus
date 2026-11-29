-- T3.6a: invite codes and Members, owner side (token flow §10.3; data model §3.2, §3.6, §3.8; PRD E33, E38, Q38, Q79).
-- The owner lists, creates and revokes codes (O16) and lists and removes Members (O15). A code exists only as the
-- app's keyed hash (HMAC with the server's secret): it is drawn and hashed in the route and shown once. Sign-up
-- (join_register, join_verify, pending_registrations, email_prefs, account_*) comes in T3.6b; invite_codes already
-- carries the reservation and redemption columns it needs. Removing a Member enqueues its exact Auth id in
-- auth_deletion_outbox before the row goes; the daily job deletes that Auth user and marks the row done only once Auth
-- no longer has it. Owner functions: 42501 without a page, 55000 before Finish (email_owner_page). Worker functions run
-- as vegenus_server only; helpers are granted to nobody; RLS on, no table grants.
-- ponytail: one page per owner (tenancy deferred, Q84); these take a page id when an owner can have several

create type public.invite_code_state as enum ('open', 'reserved', 'redeemed', 'revoked');
create type public.auth_deletion_state as enum ('pending', 'done');

-- A Member: one Auth user bound to one page. Created only by join_verify (T3.6b), removed only by owner_remove_members.
create table public.guest_accounts (
  user_id uuid primary key references auth.users on delete cascade,
  page_id uuid not null references public.pages on delete cascade,
  display_name text check (char_length(display_name) between 1 and 40),
  tour_seen_version smallint not null default 0,
  created_at timestamptz not null default now()
);
create index guest_accounts_page on public.guest_accounts (page_id, created_at desc);
alter table public.guest_accounts enable row level security;

-- Expiry is evaluated at read and use (no job): see invite_shown_state.
create table public.invite_codes (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.pages on delete cascade,
  code_hash bytea not null unique check (octet_length(code_hash) = 32),
  state public.invite_code_state not null default 'open',
  label text check (char_length(label) between 1 and 40),
  expires_at timestamptz,
  reserved_until timestamptz,
  reserved_for_hash bytea check (octet_length(reserved_for_hash) = 32),
  redeemed_user_id uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  redeemed_at timestamptz,
  check (state <> 'reserved' or (reserved_until is not null and reserved_for_hash is not null)),
  check (state <> 'redeemed' or redeemed_at is not null)
);
create index invite_codes_page on public.invite_codes (page_id, created_at desc, id);
alter table public.invite_codes enable row level security;

-- Durable cleanup intent (data model §3.8): the exact Auth id, written before the row naming it goes. No foreign key,
-- so it outlives the page and the Member; no address, password or token. last_error: the Auth error code only.
-- source 'registration' is for T3.6b's abandoned confirmations.
create table public.auth_deletion_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  page_id uuid not null,
  source text not null check (source in ('member', 'registration')),
  state public.auth_deletion_state not null default 'pending',
  attempts int not null default 0,
  last_error text check (last_error ~ '^[a-z0-9_]{1,60}$'),
  requested_at timestamptz not null default now(),
  attempted_at timestamptz,
  done_at timestamptz,
  check ((state = 'done') = (done_at is not null))
);
create unique index auth_deletion_outbox_pending on public.auth_deletion_outbox (user_id) where state = 'pending';
alter table public.auth_deletion_outbox enable row level security;

-- An owner account or a Member, never both (data model §3.2, E33), and an id waiting for Auth cleanup is not reused.
-- Both triggers take the same per-account transaction lock first, so a Member row and a membership inserted at once for
-- one account are checked one after the other and the second sees the first (invites_race.test.sql).
create function public.guest_accounts_exclusive() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  if exists (select 1 from public.memberships m where m.user_id = new.user_id)
    or exists (select 1 from public.auth_deletion_outbox o where o.user_id = new.user_id and o.state = 'pending') then
    raise exception 'this account cannot be a Member' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger guest_accounts_exclusive before insert or update of user_id on public.guest_accounts
  for each row execute function public.guest_accounts_exclusive();

create function public.memberships_exclusive() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  if exists (select 1 from public.guest_accounts g where g.user_id = new.user_id)
    or exists (select 1 from public.auth_deletion_outbox o where o.user_id = new.user_id and o.state = 'pending') then
    raise exception 'a Member cannot hold a membership' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger memberships_exclusive before insert or update of user_id on public.memberships
  for each row execute function public.memberships_exclusive();

-- Direct deletion is denied (data model §3.8): a Member row goes only once its Auth id is enqueued, so a direct delete,
-- a page delete or an Auth delete that skips owner_remove_members (or a future page deletion that records its Members
-- first) is refused.
create function public.guest_accounts_deletable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.auth_deletion_outbox o where o.user_id = old.user_id and o.state = 'pending') then
    raise exception 'a Member is removed only through owner_remove_members' using errcode = '42501';
  end if;
  return old;
end
$$;
create trigger guest_accounts_deletable before delete on public.guest_accounts
  for each row execute function public.guest_accounts_deletable();

-- Q38: Members plus live codes per page.
create function public.members_cap() returns int language sql immutable set search_path = '' as 'select 50';

-- What the owner sees: redeemed and revoked as stored; a live reservation (reserved_until not passed) is reserved; any
-- other open or reserved code is expired once its deadline has passed, otherwise open (a lapsed reservation reopens).
create function public.invite_shown_state(state public.invite_code_state, expires_at timestamptz, reserved_until timestamptz)
returns text language sql stable set search_path = '' as $$
  select case
    when state in ('redeemed', 'revoked') then state::text
    when state = 'reserved' and reserved_until >= now() then 'reserved'
    when expires_at <= now() then 'expired'
    else 'open' end
$$;

-- The cap rule (data model §3.6): Members plus open and reserved codes that have not expired.
create function public.members_used(page uuid) returns int
language sql stable set search_path = '' as $$
  select ((select count(*) from public.guest_accounts g where g.page_id = page)
    + (select count(*) from public.invite_codes c where c.page_id = page
        and public.invite_shown_state(c.state, c.expires_at, c.reserved_until) in ('open', 'reserved')))::int
$$;

-- member_user_id: the live Member a redeemed code made on this page, so O16 can offer Remove account; null once removed
-- (redeemed_user_id outlives removal until the Auth cleanup).
create function public.invites_summary(page uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('cap', public.members_cap(), 'used', public.members_used(page),
    'codes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'label', c.label,
        'state', public.invite_shown_state(c.state, c.expires_at, c.reserved_until), 'created_at', public.iso_utc(c.created_at),
        'expires_at', public.iso_utc(c.expires_at), 'reserved_until', public.iso_utc(c.reserved_until),
        'redeemed_at', public.iso_utc(c.redeemed_at), 'member_user_id', g.user_id) order by c.created_at desc, c.id desc)
      from public.invite_codes c
      left join public.guest_accounts g on c.state = 'redeemed' and g.user_id = c.redeemed_user_id and g.page_id = c.page_id
      where c.page_id = page), '[]'))
$$;

-- deletions_failing (data model §3.8): this page's removed accounts whose Auth deletion has failed at least once and is
-- still pending, so the owner sees a stuck cleanup that the daily job keeps retrying. A sign-up cleanup (T3.6b) is not a
-- removed account and is left out.
create function public.members_summary(page uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('cap', public.members_cap(), 'used', public.members_used(page),
    'deletions_failing', (select count(*) from public.auth_deletion_outbox o
      where o.page_id = page and o.source = 'member' and o.state = 'pending' and (o.attempts >= 1 or o.last_error is not null)),
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('user_id', g.user_id, 'display_name', g.display_name,
        'created_at', public.iso_utc(g.created_at)) order by g.created_at desc, g.user_id desc)
      from public.guest_accounts g where g.page_id = page), '[]'))
$$;

create function public.owner_invites_get() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.invites_summary(public.email_owner_page())
$$;

create function public.owner_members_get() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.members_summary(public.email_owner_page())
$$;

-- O16's create: {invites} or {error: cap_reached} (nothing written). code_hash: the app's HMAC of the code, in hex.
-- expires_in_days: null, 7 or 30 (O16's choices). The label rules match owner_save_page's names. Under the page row
-- lock, so two creates cannot both take the last place.
create function public.owner_create_invite_code(label text, expires_in_days int, code_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.email_owner_page();
begin
  if coalesce(owner_create_invite_code.code_hash, '') !~ '^[0-9a-f]{64}$'
    or owner_create_invite_code.expires_in_days is not null and owner_create_invite_code.expires_in_days not in (7, 30)
    or owner_create_invite_code.label is not null and (char_length(owner_create_invite_code.label) not between 1 and 40
      or owner_create_invite_code.label is not nfc normalized
      or owner_create_invite_code.label ~ '[\x01-\x1f\x7f-\x9f؜‎‏  ‪-‮⁦-⁩]|^\s|\s$') then
    raise exception 'owner_create_invite_code needs a 64-hex hash, 7, 30 or no days, and a 1-40 character label or none'
      using errcode = '22023';
  end if;
  perform 1 from public.pages p where p.id = page for update;
  if public.members_used(page) >= public.members_cap() then
    return '{"error": "cap_reached"}';
  end if;
  insert into public.invite_codes (page_id, code_hash, label, expires_at)
    values (page, decode(owner_create_invite_code.code_hash, 'hex'), owner_create_invite_code.label,
      now() + make_interval(days => owner_create_invite_code.expires_in_days));
  return jsonb_build_object('invites', public.invites_summary(page));
end
$$;

-- O16's revoke: an open or reserved code becomes revoked (a pending registration then fails at join_verify); a
-- redeemed, revoked or expired one stays as it is. Answers the list; another page's or an unknown id is P0002.
create function public.owner_revoke_invite_code(code_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.email_owner_page();
  c public.invite_codes;
begin
  perform 1 from public.pages p where p.id = page for update;
  select * into c from public.invite_codes i where i.id = owner_revoke_invite_code.code_id and i.page_id = page for update;
  if not found then
    raise exception 'no such invite code' using errcode = 'P0002';
  end if;
  if public.invite_shown_state(c.state, c.expires_at, c.reserved_until) in ('open', 'reserved') then
    update public.invite_codes set state = 'revoked' where id = c.id;
  end if;
  return public.invites_summary(page);
end
$$;

-- O15's Remove account: for each id that is still this page's Member, in the page-locked transaction, enqueue its exact
-- Auth id, then delete the row (access ends on the next call). Ids already gone or of another page count as nothing.
-- Answers {members, removed}. Wishes keep no link to the account yet (guestbook_entries.account_id comes in T3.6b).
create function public.owner_remove_members(user_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.email_owner_page();
  removed int;
begin
  if cardinality(owner_remove_members.user_ids) is null or cardinality(owner_remove_members.user_ids) not between 1 and 50
    or array_position(owner_remove_members.user_ids, null) is not null then
    raise exception 'owner_remove_members needs 1 to 50 ids' using errcode = '22023';
  end if;
  perform 1 from public.pages p where p.id = page for update;
  insert into public.auth_deletion_outbox (user_id, page_id, source)
    select g.user_id, page, 'member' from public.guest_accounts g
    where g.page_id = page and g.user_id = any (owner_remove_members.user_ids)
    on conflict (user_id) where state = 'pending' do nothing;
  delete from public.guest_accounts g where g.page_id = page and g.user_id = any (owner_remove_members.user_ids);
  get diagnostics removed = row_count;
  return jsonb_build_object('members', public.members_summary(page), 'removed', removed);
end
$$;

-- The daily job's due cleanups, least tried first, re-checked: never an id that holds a membership or a Member row
-- (the triggers above already refuse both while a row is pending).
create function public.worker_auth_deletions_due(max int) returns table (id uuid, user_id uuid)
language sql stable security definer set search_path = '' as $$
  select o.id, o.user_id from public.auth_deletion_outbox o
  where o.state = 'pending'
    and not exists (select 1 from public.memberships m where m.user_id = o.user_id)
    and not exists (select 1 from public.guest_accounts g where g.user_id = o.user_id)
  order by o.attempts, o.requested_at, o.id
  limit greatest(coalesce(worker_auth_deletions_due.max, 0), 0)
$$;

-- After each Auth call: done only when Auth's own table no longer has the user (true); otherwise an attempt is counted
-- with the Auth error code (any other text is stored as unknown) and the row stays pending (false). null: the row is not
-- pending (an overlapping run finished it, or no such row), so this run neither finished nor failed it.
create function public.worker_auth_deletion_done(outbox_id uuid, error text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  o public.auth_deletion_outbox;
begin
  select * into o from public.auth_deletion_outbox x where x.id = worker_auth_deletion_done.outbox_id and x.state = 'pending' for update;
  if not found then
    return null;
  end if;
  if not exists (select 1 from auth.users u where u.id = o.user_id) then
    update public.auth_deletion_outbox set state = 'done', done_at = now(), attempted_at = now(), attempts = attempts + 1,
      last_error = null where id = o.id;
    return true;
  end if;
  update public.auth_deletion_outbox set attempted_at = now(), attempts = attempts + 1,
    last_error = case when worker_auth_deletion_done.error ~ '^[a-z0-9_]{1,60}$' then worker_auth_deletion_done.error
      when worker_auth_deletion_done.error is null then 'still_present' else 'unknown' end
  where id = o.id;
  return false;
end
$$;

revoke all on function public.guest_accounts_exclusive(), public.memberships_exclusive(), public.guest_accounts_deletable(),
  public.members_cap(), public.invite_shown_state(public.invite_code_state, timestamptz, timestamptz), public.members_used(uuid),
  public.invites_summary(uuid), public.members_summary(uuid), public.owner_invites_get(), public.owner_members_get(),
  public.owner_create_invite_code(text, int, text), public.owner_revoke_invite_code(uuid), public.owner_remove_members(uuid[]),
  public.worker_auth_deletions_due(int), public.worker_auth_deletion_done(uuid, text) from public;
grant execute on function public.owner_invites_get(), public.owner_members_get(), public.owner_create_invite_code(text, int, text),
  public.owner_revoke_invite_code(uuid), public.owner_remove_members(uuid[]) to authenticated;
grant execute on function public.worker_auth_deletions_due(int), public.worker_auth_deletion_done(uuid, text) to vegenus_server;
