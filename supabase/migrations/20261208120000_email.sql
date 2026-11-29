-- T3.10: owner email (data model §3.7, §7; token flow §11; PRD S18, E39, E58, Q37, Q42). Phase A, owner only: the
-- anniversary reminder, the new-wish digest and O14's test send, to the owner account's own sign-in address (read from
-- auth.users, never copied). The app sends through the provider only once it is configured (Q37, owner 2026-11-28).
-- email_log keeps a keyed hash of the address (HMAC with the server's secret, computed by the app), never the address,
-- a subject, a body, a token or memory text. Worker functions run as vegenus_server only (the daily job, the test send
-- and the bounce webhook); the owner reads and changes the settings and reads the log only through owner_email_*.
-- ponytail: one page per owner (tenancy deferred, Q84); these take a page id when an owner can have several

create type public.email_template as enum ('reminder', 'wish_digest', 'test');
create type public.email_status as enum ('queued', 'sent', 'failed', 'suppressed');
create type public.suppression_reason as enum ('bounce', 'complaint', 'unsubscribe');

-- O14. No row means the defaults; the first save creates it. last_wish_digest_at is the job's, so only an owner change
-- moves the version.
create table public.page_email_settings (
  page_id uuid primary key references public.pages on delete cascade,
  reminder_lead_days smallint not null default 7 check (reminder_lead_days between 1 and 30),
  digest_enabled boolean not null default true,
  last_wish_digest_at timestamptz,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create trigger page_email_settings_version before update on public.page_email_settings
  for each row when ((old.reminder_lead_days, old.digest_enabled) is distinct from (new.reminder_lead_days, new.digest_enabled))
  execute function public.bump_version();
alter table public.page_email_settings enable row level security;

-- One row per message. The dedupe key is also the provider's Idempotency-Key (kept 24 hours), so the one retry, a
-- few seconds later in the same run with the same body, cannot double-send; a row is never resent in a later run.
-- wish_count: the number the digest stated.
create table public.email_log (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.pages on delete cascade,
  dedupe_key text not null unique check (dedupe_key ~ '^(reminder:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|wish_digest:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|test:[0-9a-f-]{36})$'),
  template public.email_template not null check (split_part(dedupe_key, ':', 1) = template::text),
  recipient_hash bytea not null check (octet_length(recipient_hash) = 32),
  status public.email_status not null,
  attempts smallint not null default 0 check (attempts between 0 and 2),
  wish_count int check ((template = 'wish_digest') = (wish_count is not null) and wish_count >= 0),
  provider_id text check (char_length(provider_id) between 1 and 200),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index email_log_page on public.email_log (page_id, created_at desc, id);
create index email_log_day on public.email_log (created_at) where status in ('queued', 'sent');
alter table public.email_log enable row level security;

-- A bounce, complaint or unsubscribe stops mail to that address from every page (E39).
create table public.email_suppressions (
  address_hash bytea primary key check (octet_length(address_hash) = 32),
  reason public.suppression_reason not null,
  created_at timestamptz not null default now()
);
alter table public.email_suppressions enable row level security;

-- The daily cap and O14's sent_today, one definition: today's queued or sent rows of every page (the provider's quota
-- is per account). 90 under the provider's free 100 a day, so the owner's mail fits; subscriber mail (phase B) must
-- stop lower and leave the owner's room.
-- shortcut: today is the UTC day (the provider's reset zone is unverified) and a claim counts once, so its in-run retry
-- uses no second slot; the 10 spare sends cover both. Check against the provider's dashboard once sending is live.
create function public.email_daily_cap() returns int language sql immutable set search_path = '' as 'select 90';
create function public.email_sent_today() returns int
language sql stable set search_path = '' as $$
  select count(*)::int from public.email_log l
  where l.status in ('queued', 'sent') and l.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
$$;

-- The next occurrence of an anniversary on or after today: a yearly one never before its first date, and 29 February
-- on 28 February in a common year (Q42); a one-off one only on its date.
create function public.email_next_occurrence(event date, recurs boolean, today date) returns date
language plpgsql immutable set search_path = '' as $$
declare
  base date := greatest(event, today);
  m int := extract(month from event);
  d int := extract(day from event);
  y int;
  at date;
begin
  if not recurs then
    return case when event >= today then event end;
  end if;
  for y in extract(year from base)::int .. extract(year from base)::int + 1 loop
    at := make_date(y, m, case when m = 2 and d = 29 and not (y % 4 = 0 and (y % 100 <> 0 or y % 400 = 0)) then 28 else d end);
    if at >= base then
      return at;
    end if;
  end loop;
  return null;
end
$$;

-- What a mail to a page's owner needs: the page, the sign-in address and the default language (owner mail is fixed
-- text; the page's email.greeting is for guests). Null before Finish or without an address.
create function public.email_target(page uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('page_id', p.id, 'address', u.email, 'lang', p.default_lang)
  from public.pages p
  join public.memberships m on m.page_id = p.id and m.role = 'owner'
  join auth.users u on u.id = m.user_id
  where p.id = page and p.setup_completed_at is not null and u.email is not null
$$;

-- O14's read for a page: the settings, the caller's address, today's count against the cap and the last 20 sends
-- (template, status, attempts and times only).
create function public.email_settings(page uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'address', (select u.email from auth.users u where u.id = auth.uid()),
    'reminder_lead_days', coalesce(s.reminder_lead_days, 7), 'digest_enabled', coalesce(s.digest_enabled, true),
    'version', coalesce(s.version, 1), 'sent_today', public.email_sent_today(), 'daily_cap', public.email_daily_cap(),
    'sends', coalesce((select jsonb_agg(jsonb_build_object('template', l.template, 'status', l.status, 'attempts', l.attempts,
        'created_at', public.iso_utc(l.created_at), 'sent_at', public.iso_utc(l.sent_at)) order by l.created_at desc, l.id desc)
      from (select * from public.email_log l where l.page_id = x.page order by l.created_at desc, l.id desc limit 20) l), '[]'))
  from (select page) x left join public.page_email_settings s on s.page_id = x.page
$$;

-- The caller's finished page, or 42501 (no page) / 55000 (before Finish).
create function public.email_owner_page() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  page uuid := public.owner_page_id();
begin
  if page is null then
    raise exception 'not the owner of a page' using errcode = '42501';
  end if;
  if (select p.setup_completed_at from public.pages p where p.id = page) is null then
    raise exception 'setup is not finished' using errcode = '55000';
  end if;
  return page;
end
$$;

create function public.owner_email_get() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.email_settings(public.email_owner_page())
$$;

-- Answers the settings, or null when the version moved (nothing written). A stale version whose saved values already
-- equal the sent ones is a retry of a committed save and answers saved.
create function public.owner_email_save(reminder_lead_days int, digest_enabled boolean, expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.email_owner_page();
  s public.page_email_settings;
begin
  if owner_email_save.reminder_lead_days is null or owner_email_save.reminder_lead_days not between 1 and 30
    or owner_email_save.digest_enabled is null or owner_email_save.expected_version is null then
    raise exception 'owner_email_save needs a lead of 1 to 30 days, the digest switch and a version' using errcode = '22023';
  end if;
  insert into public.page_email_settings (page_id) values (page) on conflict (page_id) do nothing;
  select * into s from public.page_email_settings where page_id = page for update;
  if s.version <> owner_email_save.expected_version
    and (s.reminder_lead_days, s.digest_enabled) is distinct from (owner_email_save.reminder_lead_days::smallint, owner_email_save.digest_enabled) then
    return null;
  end if;
  update public.page_email_settings set reminder_lead_days = owner_email_save.reminder_lead_days,
    digest_enabled = owner_email_save.digest_enabled where page_id = page;
  return public.email_settings(page);
end
$$;

-- The test send's target (O14): the owner's own page and address, nothing another owner could name.
create function public.owner_email_target() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.email_target(public.email_owner_page())
$$;

-- The daily job's due work, per finished page: its target, the pending wish count, the reminders due (anniversaries
-- with remind_owner, drafts included, whose next occurrence in the page's zone is within today .. today + lead days
-- and not logged yet, so a missed run or a longer lead catches up and nothing repeats) and the digest key when the
-- switch is on and a wish arrived since the last digest.
create function public.worker_email_pages() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(tt.t || jsonb_build_object(
    'pending', (select count(*) from public.guestbook_entries e where e.page_id = p.id and e.status = 'pending'),
    'reminders', coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'date', r.d) order by r.d, r.key) from (
        select 'reminder:' || i.id || ':' || to_char(o.at, 'YYYY-MM-DD') as key, to_char(o.at, 'YYYY-MM-DD') as d
        from public.items i
        cross join lateral (select public.email_next_occurrence(i.event_date, i.recurs_yearly, x.today) as at) o
        where i.page_id = p.id and i.kind = 'anniversary' and i.remind_owner and o.at is not null
          and o.at <= x.today + coalesce(s.reminder_lead_days, 7)) r
      where not exists (select 1 from public.email_log l where l.dedupe_key = r.key)), '[]'),
    'digest', (select d.k from (select 'wish_digest:' || p.id || ':' || to_char(x.today, 'YYYY-MM-DD') as k) d
      where coalesce(s.digest_enabled, true)
        and exists (select 1 from public.guestbook_entries e where e.page_id = p.id and e.status = 'pending'
          and e.created_at > coalesce(s.last_wish_digest_at, '-infinity'))
        and not exists (select 1 from public.email_log l where l.dedupe_key = d.k))
  ) order by p.id), '[]')
  from public.pages p
  cross join lateral (select (now() at time zone p.timezone)::date as today) x
  cross join lateral (select public.email_target(p.id) as t) tt
  left join public.page_email_settings s on s.page_id = p.id
  where tt.t is not null
$$;

-- Before each send: {status: claimed, id} (a queued row, attempts 0; a digest adds its wish_count and marks the pending
-- wishes digested), duplicate (the key has a row: nothing repeats), suppressed (a suppressed row is written),
-- cap_reached (nothing written; the job tries again tomorrow), or for a test send rate_limited with the seconds to
-- wait (3 per page per rolling 24 hours; a refusal is not charged). Serialized, so two callers cannot both take the
-- last place under the cap.
create function public.worker_email_claim(dedupe_key text, page_id uuid, template public.email_template, recipient_hash bytea)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  log_id uuid;
  wishes int;
begin
  if worker_email_claim.page_id is null or worker_email_claim.template is null
    or octet_length(worker_email_claim.recipient_hash) is distinct from 32
    or coalesce(worker_email_claim.dedupe_key, '') !~ '^(reminder:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|wish_digest:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}|test:[0-9a-f-]{36})$'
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

-- After each attempt: a provider id means sent; otherwise a failure, queued for the one retry in the same run after
-- the first and failed after the second (E39). Answers the new status, or null when the row is not queued.
create function public.worker_email_result(log_id uuid, provider_id text) returns text
language sql security definer set search_path = '' as $$
  update public.email_log l set
    attempts = l.attempts + 1,
    status = case when worker_email_result.provider_id is not null then 'sent'
      when l.attempts >= 1 then 'failed' else 'queued' end::public.email_status,
    provider_id = worker_email_result.provider_id,
    sent_at = case when worker_email_result.provider_id is not null then now() end
  where l.id = worker_email_result.log_id and l.status = 'queued'
  returning l.status::text
$$;

-- The daily sweep, before the run's sends: retention (email_log 90 days, Q45; ended test-send windows), then every row
-- still queued more than 10 minutes after its claim (a run that crashed, or a reply lost on the retry; a newer one may
-- still be in flight) is failed, never resent: a later resend could pass the provider's 24-hour Idempotency-Key and
-- deliver twice. Answers how many it failed.
create function public.worker_email_sweep() returns int
language plpgsql security definer set search_path = '' as $$
declare
  closed int;
begin
  delete from public.email_log l where l.created_at < now() - interval '90 days';
  delete from public.rate_limit_hits h where h.scope = 'email_test' and h.window_start <= now() - interval '24 hours';
  update public.email_log l set status = 'failed' where l.status = 'queued' and l.created_at < now() - interval '10 minutes';
  get diagnostics closed = row_count;
  return closed;
end
$$;

-- A permanent bounce or a complaint (the provider's webhook). A second report keeps the first reason.
create function public.worker_email_suppress(address_hash bytea, reason public.suppression_reason) returns void
language sql security definer set search_path = '' as $$
  insert into public.email_suppressions (address_hash, reason) values (worker_email_suppress.address_hash, worker_email_suppress.reason)
    on conflict do nothing
$$;

revoke all on function public.email_daily_cap(), public.email_sent_today(), public.email_next_occurrence(date, boolean, date),
  public.email_target(uuid), public.email_settings(uuid), public.email_owner_page(),
  public.owner_email_get(), public.owner_email_save(int, boolean, int), public.owner_email_target(),
  public.worker_email_pages(), public.worker_email_claim(text, uuid, public.email_template, bytea),
  public.worker_email_result(uuid, text), public.worker_email_sweep(),
  public.worker_email_suppress(bytea, public.suppression_reason) from public;
grant execute on function public.owner_email_get(), public.owner_email_save(int, boolean, int), public.owner_email_target()
  to authenticated;
grant execute on function public.worker_email_pages(), public.worker_email_claim(text, uuid, public.email_template, bytea),
  public.worker_email_result(uuid, text), public.worker_email_sweep(),
  public.worker_email_suppress(bytea, public.suppression_reason) to vegenus_server;
