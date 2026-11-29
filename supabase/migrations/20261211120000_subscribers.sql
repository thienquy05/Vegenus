-- T3.7: email subscribers and the updates digest (token flow §10.5, §11; data model §3.7, §7; privacy design §4.2; PRD
-- S18, S19a, Q81, E48, E50, E58). A token guest, a visitor on a Published page or a signed-in Member leaves an address
-- (subscribe_request, vegenus_server only, keyed by the app's HMACs) and confirms it from the mail with a button
-- (subscribe_confirm); the confirm secret is stored only as its SHA-256, for 24 hours. Every digest carries an
-- unsubscribe link the app derives from the recipient with the server's secret, so no unsubscribe secret is stored
-- (data model §3.7 lists unsubscribe_secret_hash; the digest must put the secret in every mail); email_unsubscribe takes
-- the id (and for a subscription its confirmation time) the app verified. An unsubscribe is per page (owner, 2026-11-29): the row keeps its address hash as
-- unsubscribed and its address for 30 days, a Member's email_prefs.updates goes off, and no global suppression is
-- written (it would also stop the address's account mail on every page). The daily digest re-checks each recipient
-- inside its claim under the page row (FOR SHARE, after the send lock), which every change that ends eligibility locks
-- FOR UPDATE: an unsubscribe, the owner removing a subscriber or a Member, a Member's switch, the Private switch, a page
-- deletion and O14's notify switch. RLS on, no table grants; helpers are granted to nobody.
-- ponytail: one page per owner (tenancy deferred, Q84)

alter type public.email_template add value 'subscribe';
alter type public.email_template add value 'updates';
create type public.subscription_state as enum ('pending', 'active', 'unsubscribed');

-- S19a. email: needed to send; null once an unsubscribed row is 30 days old (the hash stays, so a later subscribe of the
-- same address finds its row). sends: confirmation mails so far, the n of their dedupe key subscribe:<id>:<n>.
-- confirm_secret_hash stays on an active row, so a repeated confirmation is a no-op; an unsubscribe clears it.
create table public.email_subscriptions (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.pages on delete cascade,
  email text check (char_length(email) between 3 and 254),
  address_hash bytea not null check (octet_length(address_hash) = 32),
  state public.subscription_state not null default 'pending',
  confirm_secret_hash bytea unique check (octet_length(confirm_secret_hash) = 32),
  confirm_expires_at timestamptz,
  lang public.lang not null,
  source text not null check (source in ('wish', 'settings')),
  consent_version smallint not null check (consent_version > 0),
  consent_at timestamptz not null default now(),
  sends smallint not null default 0 check (sends >= 0),
  last_sent_at timestamptz not null default now(),
  confirmed_at timestamptz,
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (page_id, address_hash),
  check (state <> 'pending' or (email is not null and confirm_secret_hash is not null and confirm_expires_at is not null)),
  check (state <> 'active' or (email is not null and confirmed_at is not null)),
  check (state <> 'unsubscribed' or unsubscribed_at is not null)
);
create index email_subscriptions_active on public.email_subscriptions (page_id, confirmed_at desc) where state = 'active';
alter table public.email_subscriptions enable row level security;

-- O14's switch (default off). last_digest_at: where the count of news starts; set when the switch is turned on and
-- when a digest finishes. Only an owner change moves the version.
alter table public.page_email_settings
  add column notify_subscribers boolean not null default false,
  add column last_digest_at timestamptz;
drop trigger page_email_settings_version on public.page_email_settings;
create trigger page_email_settings_version before update on public.page_email_settings
  for each row when ((old.reminder_lead_days, old.digest_enabled, old.notify_subscribers)
    is distinct from (new.reminder_lead_days, new.digest_enabled, new.notify_subscribers))
  execute function public.bump_version();

-- Every dedupe key the log takes, one definition for the table and the claim: subscribe:<subscription>:<n> and
-- updates:<page>:<the page's day>:<recipient hash>.
create function public.email_key_ok(key text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(key ~ '^(reminder:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|wish_digest:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|test:[0-9a-f-]{36}|join:[0-9a-f-]{36}:[0-3]|reset:[0-9a-f-]{36}|subscribe:[0-9a-f-]{36}:\d{1,5}|updates:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})$', false)
$$;
alter table public.email_log drop constraint email_log_dedupe_key_check,
  add constraint email_log_dedupe_key_check check (public.email_key_ok(dedupe_key));

-- Q81: active subscribers per page.
create function public.subscribers_cap() returns int language sql immutable set search_path = '' as 'select 50';

-- The claim behind worker_email_claim and worker_updates_claim (T3.10, T3.6b, unchanged but for the keys and the cap
-- rules): the digest and the subscription confirmation (anyone may ask for one) stop at 70 a day, the Member mails at 80,
-- so account mail keeps 10 and the owner's own mail the last 10 (the owner's mail is also sent first in the run).
create function public.email_claim(dedupe_key text, page_id uuid, template public.email_template, recipient_hash bytea)
returns jsonb
language plpgsql set search_path = '' as $$
declare
  t record;
  log_id uuid;
  wishes int;
begin
  if email_claim.page_id is null or email_claim.template is null or octet_length(email_claim.recipient_hash) is distinct from 32
    or not public.email_key_ok(email_claim.dedupe_key) or split_part(email_claim.dedupe_key, ':', 1) <> email_claim.template::text then
    raise exception 'worker_email_claim needs a key of its template, a page, a template and a 32-byte hash' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('email_send', 0));
  if email_claim.template = 'test' then
    begin
      select * into t from public.wish_bucket('email_test', sha256(uuid_send(email_claim.page_id)));
      if t.hits > 3 then
        raise exception 'rate limited' using errcode = 'VG429';
      end if;
    exception when sqlstate 'VG429' then
      return jsonb_build_object('status', 'rate_limited', 'retry_after', ceil(extract(epoch from t.ends - now()))::int);
    end;
  end if;
  if exists (select 1 from public.email_log l where l.dedupe_key = email_claim.dedupe_key) then
    return '{"status": "duplicate"}';
  end if;
  if email_claim.template = 'wish_digest' then
    wishes := (select count(*) from public.guestbook_entries e where e.page_id = email_claim.page_id and e.status = 'pending');
  end if;
  if exists (select 1 from public.email_suppressions s where s.address_hash = email_claim.recipient_hash) then
    insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status, wish_count)
      values (email_claim.page_id, email_claim.dedupe_key, email_claim.template, email_claim.recipient_hash, 'suppressed', wishes);
    return '{"status": "suppressed"}';
  end if;
  if public.email_sent_today() >= public.email_daily_cap()
    - (case when email_claim.template in ('updates', 'subscribe') then 20 when email_claim.template in ('join', 'reset') then 10 else 0 end) then
    return '{"status": "cap_reached"}';
  end if;
  if email_claim.template in ('join', 'reset') then
    select * into t from public.wish_bucket('mail_' || email_claim.template::text, email_claim.recipient_hash);
    if t.hits > (case email_claim.template when 'reset' then 3 else 4 end) then
      return jsonb_build_object('status', 'rate_limited', 'retry_after', ceil(extract(epoch from t.ends - now()))::int);
    end if;
  end if;
  insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status, wish_count)
    values (email_claim.page_id, email_claim.dedupe_key, email_claim.template, email_claim.recipient_hash, 'queued', wishes)
    returning id into log_id;
  if email_claim.template = 'wish_digest' then
    insert into public.page_email_settings as s (page_id, last_wish_digest_at) values (email_claim.page_id, now())
      on conflict on constraint page_email_settings_pkey do update set last_wish_digest_at = excluded.last_wish_digest_at;
    return jsonb_build_object('status', 'claimed', 'id', log_id, 'wish_count', wishes);
  end if;
  return jsonb_build_object('status', 'claimed', 'id', log_id);
end
$$;

-- The digest goes only through worker_updates_claim, which re-checks the recipient first (E50).
create or replace function public.worker_email_claim(dedupe_key text, page_id uuid, template public.email_template, recipient_hash bytea)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if worker_email_claim.template = 'updates' then
    raise exception 'an updates digest is claimed through worker_updates_claim' using errcode = '22023';
  end if;
  return public.email_claim(worker_email_claim.dedupe_key, worker_email_claim.page_id, worker_email_claim.template,
    worker_email_claim.recipient_hash);
end
$$;

-- The page a subscribe request names: by token, by a Published page's name, or a Member's own page.
create function public.subscribe_page(token text, page_selector text, member uuid) returns uuid
language sql stable set search_path = '' as $$
  select case when subscribe_page.token is not null then public.token_page(subscribe_page.token)
    when subscribe_page.page_selector is not null then public.published_page(subscribe_page.page_selector)
    else (select g.page_id from public.guest_accounts g where g.user_id = subscribe_page.member) end
$$;

-- 1. A subscribe request (G26 after a wish, G8 Settings). Answers send (a confirmation mail to queue, with what it
-- needs), quiet (the same 200 with nothing sent: an active address, a pending one that got a link within the last
-- minute, or the address's limit of 3 confirmation mails a day), needs_consent (missing or another notice version:
-- nothing stored or charged), rate_limited (3 per device, 20 per IP, rolling 24 hours, like wishes; a refusal charges
-- nothing) or null (the credential opens no live page). A new, lapsed or unsubscribed address gets a pending row with a
-- new link (the old one stops working) and its consent; under the page row lock, so the page is named again first. An
-- unsubscribed row keeps its unsubscribed_at, so if nobody confirms it returns to unsubscribed (worker_subscriber_sweep).
create function public.subscribe_request(token text, page_selector text, member uuid, address_hash bytea, email text,
  lang public.lang, source text, consent int, confirm_secret_hash bytea, device_key bytea, ip_key bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  addr text := lower(btrim(subscribe_request.email));
  page uuid;
  tz text;
  d record;
  i record;
  s public.email_subscriptions;
begin
  if octet_length(subscribe_request.address_hash) is distinct from 32 or octet_length(subscribe_request.confirm_secret_hash) is distinct from 32
    or octet_length(subscribe_request.device_key) is distinct from 32 or octet_length(subscribe_request.ip_key) is distinct from 32
    or subscribe_request.lang is null or coalesce(subscribe_request.source, '') not in ('wish', 'settings')
    or addr is null or char_length(addr) > 254 or addr !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'
    or num_nonnulls(subscribe_request.token, subscribe_request.page_selector, subscribe_request.member) <> 1 then
    raise exception 'subscribe_request needs one credential, an address, a language, a source and 32-byte keys' using errcode = '22023';
  end if;
  page := public.subscribe_page(subscribe_request.token, subscribe_request.page_selector, subscribe_request.member);
  if page is null then
    return null;
  end if;
  select p.timezone into tz from public.pages p where p.id = page for update;
  if page is distinct from public.subscribe_page(subscribe_request.token, subscribe_request.page_selector, subscribe_request.member)
    or not public.page_is_live(page) then
    return null;
  end if;
  if subscribe_request.consent is distinct from public.privacy_notice_version() then
    return '{"status": "needs_consent"}';
  end if;
  begin
    select * into d from public.wish_bucket('subscribe_device', subscribe_request.device_key);
    select * into i from public.wish_bucket('subscribe_ip', subscribe_request.ip_key);
    if d.hits > 3 or i.hits > 20 then
      raise exception 'rate limited' using errcode = 'VG429';
    end if;
  exception when sqlstate 'VG429' then
    return '{"status": "rate_limited"}';
  end;
  select * into s from public.email_subscriptions x where x.page_id = page and x.address_hash = subscribe_request.address_hash for update;
  if s.state = 'active' or (s.state = 'pending' and s.confirm_expires_at >= now() and s.last_sent_at > now() - interval '1 minute') then
    return '{"status": "quiet"}';
  end if;
  -- Charged only when a mail would go.
  if (select w.hits from public.wish_bucket('subscribe_address', subscribe_request.address_hash) w) > 3 then
    return '{"status": "quiet"}';
  end if;
  if s.id is null then
    insert into public.email_subscriptions (page_id, email, address_hash, confirm_secret_hash, confirm_expires_at, lang, source, consent_version)
      values (page, addr, subscribe_request.address_hash, subscribe_request.confirm_secret_hash, now() + interval '24 hours',
        subscribe_request.lang, subscribe_request.source, subscribe_request.consent)
      returning * into s;
  else
    update public.email_subscriptions x set state = 'pending', email = addr, confirm_secret_hash = subscribe_request.confirm_secret_hash,
        confirm_expires_at = now() + interval '24 hours', lang = subscribe_request.lang, source = subscribe_request.source,
        consent_version = subscribe_request.consent, consent_at = now(), sends = x.sends + 1, last_sent_at = now(),
        confirmed_at = null
      where x.id = s.id returning * into s;
  end if;
  return jsonb_build_object('status', 'send', 'subscription_id', s.id, 'n', s.sends, 'email', s.email, 'lang', s.lang,
    'page_id', page, 'timezone', tz, 'expires_at', public.iso_utc(s.confirm_expires_at));
end
$$;

-- 2. The confirmation (E48): a POST from the landing's button, never a GET. ok (also when already active), full (the
-- page has its 50, counted under the page row lock) or gone (unknown, replaced, past its 24 hours, unsubscribed). The
-- consent is recorded at the confirmation (token flow §10.5).
create function public.subscribe_confirm(confirm_secret_hash bytea) returns text
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := (select s.page_id from public.email_subscriptions s where s.confirm_secret_hash = subscribe_confirm.confirm_secret_hash);
  s public.email_subscriptions;
begin
  if page is null then
    return 'gone';
  end if;
  perform 1 from public.pages p where p.id = page for update;
  select * into s from public.email_subscriptions x where x.confirm_secret_hash = subscribe_confirm.confirm_secret_hash for update;
  if s.state = 'active' then
    return 'ok';
  end if;
  if s.id is null or s.state <> 'pending' or s.confirm_expires_at < now() then
    return 'gone';
  end if;
  if (select count(*) from public.email_subscriptions x where x.page_id = page and x.state = 'active') >= public.subscribers_cap() then
    return 'full';
  end if;
  update public.email_subscriptions x set state = 'active', confirmed_at = now(), consent_at = now(), unsubscribed_at = null where x.id = s.id;
  return 'ok';
end
$$;

-- 3. Unsubscribe (no sign-in): kind s a subscription, m a Member, by the id the app verified with its stamp (epoch
-- seconds): a subscription's confirmation time, a Member's consent time (renewed at every switch-on). A link acts only
-- while its subscription is active or its Member's updates are on with that same stamp, so an old link never stops a
-- later opt-in. Under the page row lock, the subscription and the Member's updates of that page with the same address
-- both stop, so one link is enough for an address that is both. Anything unknown is nothing.
create function public.email_unsubscribe(kind text, target uuid, confirmed bigint default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  page uuid;
  addr text;
begin
  if email_unsubscribe.kind = 's' then
    select s.page_id, s.email into page, addr from public.email_subscriptions s
      where s.id = email_unsubscribe.target and s.state = 'active' and floor(extract(epoch from s.confirmed_at))::bigint = email_unsubscribe.confirmed;
  elsif email_unsubscribe.kind = 'm' then
    select g.page_id, lower(u.email) into page, addr from public.guest_accounts g join auth.users u on u.id = g.user_id
      join public.email_prefs e on e.user_id = g.user_id and e.updates
      where g.user_id = email_unsubscribe.target and floor(extract(epoch from e.consent_at))::bigint = email_unsubscribe.confirmed;
  end if;
  if page is null then
    return;
  end if;
  perform 1 from public.pages p where p.id = page for update;
  update public.email_subscriptions s set state = 'unsubscribed', unsubscribed_at = now(), confirm_secret_hash = null
    where s.page_id = page and s.state <> 'unsubscribed'
      and ((email_unsubscribe.kind = 's' and s.id = email_unsubscribe.target) or s.email = addr);
  update public.email_prefs e set updates = false
    where e.page_id = page and e.updates and ((email_unsubscribe.kind = 'm' and e.user_id = email_unsubscribe.target)
      or e.user_id in (select g.user_id from public.guest_accounts g join auth.users u on u.id = g.user_id
        where g.page_id = page and lower(u.email) = addr));
end
$$;

-- O14's read gains the subscriber digest: the switch, the active count, the cap and where the count of news starts.
create or replace function public.email_settings(page uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'address', (select u.email from auth.users u where u.id = auth.uid()),
    'reminder_lead_days', coalesce(s.reminder_lead_days, 7), 'digest_enabled', coalesce(s.digest_enabled, true),
    'version', coalesce(s.version, 1), 'sent_today', public.email_sent_today(), 'daily_cap', public.email_daily_cap(),
    'sends', coalesce((select jsonb_agg(jsonb_build_object('template', l.template, 'status', l.status, 'attempts', l.attempts,
        'created_at', public.iso_utc(l.created_at), 'sent_at', public.iso_utc(l.sent_at)) order by l.created_at desc, l.id desc)
      from (select * from public.email_log l where l.page_id = x.page order by l.created_at desc, l.id desc limit 20) l), '[]'),
    'subscribers', jsonb_build_object('notify', coalesce(s.notify_subscribers, false),
      'active', (select count(*) from public.email_subscriptions e where e.page_id = x.page and e.state = 'active'),
      'cap', public.subscribers_cap(), 'last_digest_at', public.iso_utc(s.last_digest_at)))
  from (select page) x left join public.page_email_settings s on s.page_id = x.page
$$;

-- O14's save gains the notify switch; left out (null) it stays as it is, so the earlier three-field save still works.
-- Every switch-on starts the count of news, so what was published before it, or while it was off, is never announced. Under the page row
-- lock, so a digest claim (which reads the switch under that row) is serialized with it (E50).
drop function public.owner_email_save(int, boolean, int);
create function public.owner_email_save(reminder_lead_days int, digest_enabled boolean, expected_version int,
  notify_subscribers boolean default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.email_owner_page();
  s public.page_email_settings;
  notify boolean;
begin
  if owner_email_save.reminder_lead_days is null or owner_email_save.reminder_lead_days not between 1 and 30
    or owner_email_save.digest_enabled is null or owner_email_save.expected_version is null then
    raise exception 'owner_email_save needs a lead of 1 to 30 days, the digest switch and a version' using errcode = '22023';
  end if;
  perform 1 from public.pages p where p.id = page for update;
  insert into public.page_email_settings (page_id) values (page) on conflict (page_id) do nothing;
  select * into s from public.page_email_settings where page_id = page for update;
  notify := coalesce(owner_email_save.notify_subscribers, s.notify_subscribers);
  if s.version <> owner_email_save.expected_version
    and (s.reminder_lead_days, s.digest_enabled, s.notify_subscribers)
      is distinct from (owner_email_save.reminder_lead_days::smallint, owner_email_save.digest_enabled, notify) then
    return null;
  end if;
  update public.page_email_settings x set reminder_lead_days = owner_email_save.reminder_lead_days,
    digest_enabled = owner_email_save.digest_enabled, notify_subscribers = notify,
    last_digest_at = case when notify and not x.notify_subscribers then now() else x.last_digest_at end
  where x.page_id = page;
  return public.email_settings(page);
end
$$;

-- O15's read gains the active subscribers (address and confirmation time, newest first) and their cap.
create or replace function public.owner_members_get() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.members_summary(x.page) || jsonb_build_object('subscriber_cap', public.subscribers_cap(),
    'subscribers', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'email', s.email, 'confirmed_at', public.iso_utc(s.confirmed_at))
        order by s.confirmed_at desc, s.id desc)
      from public.email_subscriptions s where s.page_id = x.page and s.state = 'active'), '[]'))
  from (select public.email_owner_page() as page) x
$$;

-- O15's Remove subscriber: the rows of this page go at once, under the page row lock; other pages' and unknown ids count
-- as gone. The address may subscribe again (a new double opt-in).
create function public.owner_remove_subscribers(ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.email_owner_page();
  removed int;
begin
  if cardinality(owner_remove_subscribers.ids) is null or cardinality(owner_remove_subscribers.ids) not between 1 and 50
    or array_position(owner_remove_subscribers.ids, null) is not null then
    raise exception 'owner_remove_subscribers needs 1 to 50 ids' using errcode = '22023';
  end if;
  perform 1 from public.pages p where p.id = page for update;
  delete from public.email_subscriptions s where s.page_id = page and s.id = any (owner_remove_subscribers.ids);
  get diagnostics removed = row_count;
  return jsonb_build_object('removed', removed,
    'gone', (select count(distinct i) from unnest(owner_remove_subscribers.ids) i) - removed);
end
$$;

-- The Member's summary says whether its updates are on (Account sheet).
create or replace function public.account_open() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.page_summary(g.page_id) || jsonb_build_object('account', jsonb_build_object('display_name', g.display_name,
    'updates', coalesce(e.updates, false)))
  from public.guest_accounts g left join public.email_prefs e on e.user_id = g.user_id
  where g.user_id = auth.uid()
$$;

-- The Member's updates switch (Q81): on needs consent to the current notice (else needs_consent, nothing stored); off
-- needs nothing and keeps the consent record. Under the page row lock (E50).
create function public.account_set_updates(updates boolean, consent_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  page uuid := public.account_page();
begin
  if account_set_updates.updates is null then
    raise exception 'account_set_updates needs the switch' using errcode = '22023';
  end if;
  if page is null then
    raise exception 'not a Member' using errcode = '42501';
  end if;
  perform 1 from public.pages p where p.id = page for update;
  if account_set_updates.updates and account_set_updates.consent_version is distinct from public.privacy_notice_version() then
    return '{"error": "needs_consent"}';
  end if;
  insert into public.email_prefs as e (user_id, page_id, updates, consent_version, consent_at)
    values (me, page, account_set_updates.updates, case when account_set_updates.updates then account_set_updates.consent_version end,
      case when account_set_updates.updates then now() end)
    on conflict (user_id) do update set updates = excluded.updates,
      consent_version = coalesce(excluded.consent_version, e.consent_version), consent_at = coalesce(excluded.consent_at, e.consent_at);
  return jsonb_build_object('updates', account_set_updates.updates);
end
$$;

-- The digest's rules, shared by the due list, the claim and the retry. News: memories and Together items published
-- now, in sections that are on, first published after since (a republished item keeps its first time).
create function public.updates_new(page uuid, since timestamptz) returns int
language sql stable set search_path = '' as $$
  select count(*)::int from public.items i
  join public.page_sections s on s.page_id = i.page_id and s.section = i.section and s.enabled
  where i.page_id = updates_new.page and i.status = 'published' and i.section in ('memories', 'together')
    and i.published_at > coalesce(updates_new.since, '-infinity')
$$;

-- A page that may get a digest: it exists, is finished and live (not Private), and the owner's switch is on.
create function public.updates_page_ok(page uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.pages p join public.page_email_settings s on s.page_id = p.id
    where p.id = updates_page_ok.page and s.notify_subscribers and p.setup_completed_at is not null and public.page_is_live(p.id))
$$;

-- Recipients: active subscribers and Members with updates on, one row per address (lowercased); a Member's language is
-- the page's default, a subscriber's own wins. confirmed: the stamp of the unsubscribe link (the subscription's
-- confirmation time when there is one, else the Member's consent time).
create function public.updates_recipients(page uuid)
returns table (address text, lang public.lang, subscription uuid, confirmed bigint, member uuid)
language sql stable set search_path = '' as $$
  select r.address, (array_agg(r.lang order by r.subscription is null))[1],
    (array_agg(r.subscription) filter (where r.subscription is not null))[1],
    coalesce(max(r.confirmed) filter (where r.subscription is not null), max(r.confirmed)),
    (array_agg(r.member) filter (where r.member is not null))[1]
  from (
    select lower(btrim(s.email)) as address, s.lang, s.id as subscription, floor(extract(epoch from s.confirmed_at))::bigint as confirmed,
      null::uuid as member
    from public.email_subscriptions s where s.page_id = updates_recipients.page and s.state = 'active'
    union all
    select lower(btrim(u.email)), p.default_lang, null, floor(extract(epoch from e.consent_at))::bigint, g.user_id
    from public.guest_accounts g
    join public.email_prefs e on e.user_id = g.user_id and e.updates
    join auth.users u on u.id = g.user_id
    join public.pages p on p.id = g.page_id
    where g.page_id = updates_recipients.page and u.email is not null
  ) r
  group by r.address
$$;

-- 4. The daily job's due pages, the page waiting longest first: news since the baseline, the Published address (null
-- on a Token-only page) and the recipients. A page with news and nobody eligible is listed with no recipients, so its
-- baseline moves and nothing is claimed (E58).
create function public.worker_updates_pages() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('page_id', p.id, 'count', c.n,
      'vanity_name', case when p.visibility = 'published' then p.vanity_name end,
      'recipients', coalesce((select jsonb_agg(jsonb_build_object('address', r.address, 'lang', r.lang, 'subscription', r.subscription,
          'confirmed', r.confirmed, 'member', r.member) order by r.address) from public.updates_recipients(p.id) r), '[]'))
    order by s.last_digest_at nulls first, p.id), '[]')
  from public.pages p
  join public.page_email_settings s on s.page_id = p.id
  cross join lateral (select public.updates_new(p.id, s.last_digest_at) as n) c
  where public.updates_page_ok(p.id) and c.n > 0
$$;

-- 5. The dispatch gate (E50): before a digest is claimed, under the send lock and then the page row (FOR SHARE), the page
-- may get a digest, it has news now and the address is still a recipient. News is counted per recipient from the later
-- of the baseline and its own last digest of this page, so a page left part-way (cap or time) or more news the same day
-- loses nothing. Then the shared claim (dedupe key, suppression, cap). Answers ineligible or duplicate (nothing new for
-- this address: done), held (news, but today's key is taken: wait for tomorrow, the page is not done), or the claim's
-- answer; claimed adds the key and the address's count.
create function public.worker_updates_claim(page uuid, recipient_hash bytea, address text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  addr text := lower(btrim(worker_updates_claim.address));
  tz text;
  since timestamptz;
  n int;
  key text;
  r jsonb;
begin
  if worker_updates_claim.page is null or octet_length(worker_updates_claim.recipient_hash) is distinct from 32 or addr is null then
    raise exception 'worker_updates_claim needs a page, a 32-byte hash and the address' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('email_send', 0));
  select p.timezone into tz from public.pages p where p.id = worker_updates_claim.page for share;
  if not found or not public.updates_page_ok(worker_updates_claim.page) then
    return '{"status": "ineligible"}';
  end if;
  since := (select s.last_digest_at from public.page_email_settings s where s.page_id = worker_updates_claim.page);
  if public.updates_new(worker_updates_claim.page, since) = 0
    or not exists (select 1 from public.updates_recipients(worker_updates_claim.page) x where x.address = addr) then
    return '{"status": "ineligible"}';
  end if;
  n := public.updates_new(worker_updates_claim.page, greatest(since, (select max(l.created_at) from public.email_log l
    where l.page_id = worker_updates_claim.page and l.template = 'updates' and l.recipient_hash = worker_updates_claim.recipient_hash
      and l.status <> 'failed')));  -- a failed mail told nobody anything
  if n = 0 then
    return '{"status": "duplicate"}';
  end if;
  key := 'updates:' || worker_updates_claim.page || ':' || to_char((now() at time zone tz)::date, 'YYYY-MM-DD') || ':'
    || encode(worker_updates_claim.recipient_hash, 'hex');
  r := public.email_claim(key, worker_updates_claim.page, 'updates', worker_updates_claim.recipient_hash);
  return case r ->> 'status' when 'claimed' then r || jsonb_build_object('key', key, 'count', n)
    when 'duplicate' then '{"status": "held"}' else r end;
end
$$;

-- Before the one retry of a digest (E50): the same checks under the same locks, and the address not suppressed since.
-- true: retry; false: no retry, and a queued row is failed so no later run resends it.
create function public.worker_updates_retry(log_id uuid, address text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  l public.email_log;
begin
  perform pg_advisory_xact_lock(hashtextextended('email_send', 0));
  select * into l from public.email_log x where x.id = worker_updates_retry.log_id;
  if not found or l.status <> 'queued' or l.template <> 'updates' then
    return false;
  end if;
  perform 1 from public.pages p where p.id = l.page_id for share;
  if found and public.updates_page_ok(l.page_id)
    and public.updates_new(l.page_id, (select s.last_digest_at from public.page_email_settings s where s.page_id = l.page_id)) > 0
    and exists (select 1 from public.updates_recipients(l.page_id) x where x.address = lower(btrim(worker_updates_retry.address)))
    and not exists (select 1 from public.email_suppressions s where s.address_hash = l.recipient_hash) then
    return true;
  end if;
  update public.email_log x set status = 'failed' where x.id = l.id and x.status = 'queued';
  return false;
end
$$;

-- 6. A page's digest is done (every recipient mailed or told of everything already): the count of news starts again now.
-- shortcut: an item first published during the seconds of its page's run is not announced (it is on the page); store
-- the listing time as the baseline if that ever matters
create function public.worker_updates_done(page uuid) returns void
language sql security definer set search_path = '' as $$
  update public.page_email_settings s set last_digest_at = now() where s.page_id = worker_updates_done.page
$$;

-- 7. The daily purge (data model §7): pending rows past their 24 hours (one that was unsubscribed before returns to
-- unsubscribed with no address, keeping its hash), unsubscribed addresses after 30 days (the hash and the row stay),
-- day-old limiter rows.
create function public.worker_subscriber_sweep() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  expired int;
  cleared int;
begin
  update public.email_subscriptions s set state = 'unsubscribed', email = null, confirm_secret_hash = null, confirm_expires_at = null
    where s.state = 'pending' and s.confirm_expires_at < now() and s.unsubscribed_at is not null;
  get diagnostics expired = row_count;
  delete from public.email_subscriptions s where s.state = 'pending' and s.confirm_expires_at < now();
  get diagnostics cleared = row_count;
  expired := expired + cleared;
  update public.email_subscriptions s set email = null
    where s.state = 'unsubscribed' and s.unsubscribed_at < now() - interval '30 days' and s.email is not null;
  get diagnostics cleared = row_count;
  delete from public.rate_limit_hits h where h.scope like 'subscribe\_%' and h.window_start <= now() - interval '24 hours';
  return jsonb_build_object('expired', expired, 'cleared', cleared);
end
$$;

revoke all on function public.email_key_ok(text), public.subscribers_cap(),
  public.email_claim(text, uuid, public.email_template, bytea), public.subscribe_page(text, text, uuid),
  public.subscribe_request(text, text, uuid, bytea, text, public.lang, text, int, bytea, bytea, bytea), public.subscribe_confirm(bytea),
  public.email_unsubscribe(text, uuid, bigint), public.owner_email_save(int, boolean, int, boolean), public.owner_remove_subscribers(uuid[]),
  public.account_set_updates(boolean, int), public.updates_new(uuid, timestamptz), public.updates_page_ok(uuid),
  public.updates_recipients(uuid), public.worker_updates_pages(), public.worker_updates_claim(uuid, bytea, text),
  public.worker_updates_retry(uuid, text), public.worker_updates_done(uuid), public.worker_subscriber_sweep() from public;
grant execute on function public.subscribe_request(text, text, uuid, bytea, text, public.lang, text, int, bytea, bytea, bytea),
  public.subscribe_confirm(bytea), public.email_unsubscribe(text, uuid, bigint), public.worker_updates_pages(),
  public.worker_updates_claim(uuid, bytea, text), public.worker_updates_retry(uuid, text), public.worker_updates_done(uuid),
  public.worker_subscriber_sweep() to vegenus_server;
grant execute on function public.owner_email_save(int, boolean, int, boolean), public.owner_remove_subscribers(uuid[]),
  public.account_set_updates(boolean, int) to authenticated;
