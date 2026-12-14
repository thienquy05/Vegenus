-- T6.2 (Q173, Q183, Q188): shared daily budgets keep a share for the people they exist for. The functions are replaced
-- with their signatures and grants unchanged; only the marked rules differ.
-- 1. join_code: a valid code is checked before the global day budget, so wrong answers cannot block invitees; a wrong
--    answer still charges its IP and device first, and past 500 a day it is answered rate_limited.
-- 2. email_claim: subscription confirmations stop at 50 of the day's mail (the digest keeps its 70).
-- 3. wish_post: visitors by a Published page's name use at most 30 of the page's 50 a day.
-- 4. worker_purge_wishes: the visitors' share is purged with its page day.

-- 1. The code check (E38): ok for an open or live-reserved code; wrong, used, revoked and expired are one invalid. Only
-- wrong answers count: 5 per IP and per device in a rolling hour, and the fifth starts a one-hour lockout; past 500 a
-- UTC day for everyone, wrong answers are refused. A locked caller learns nothing about the code.
create or replace function public.join_code(code_hash bytea, ip_key bytea, device_key bytea) returns text
language plpgsql security definer set search_path = '' as $$
declare
  day_key constant bytea := sha256('join_code_day'::bytea);
  day_start timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  k record;
  spent int;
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
      and ((h.scope = 'join_code_ip' and h.key_hash = join_code.ip_key) or (h.scope = 'join_code_device' and h.key_hash = join_code.device_key))) then
    return 'rate_limited';
  end if;
  -- T6.2: before the day budget. A code has 50 random bits, so the per-caller lockout bounds guessing on its own.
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
    on conflict (scope, key_hash, window_start) do update set count = h.count + 1
    returning h.count into spent;
  return case when spent > 500 then 'rate_limited' else 'invalid' end;
end
$$;

-- 2. The claim behind worker_email_claim and worker_updates_claim: the digest stops at 70 a day, the Member mails at 80,
-- so account mail keeps 10 and the owner's own mail the last 10 (the owner's mail is also sent first in the run). T6.2:
-- a subscription confirmation (anyone may ask for one) stops at 50, so the digest keeps 20 that confirmations cannot
-- use. No per-page limit (Q190): on an event day one page may use the whole share.
create or replace function public.email_claim(dedupe_key text, page_id uuid, template public.email_template, recipient_hash bytea)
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
    - (case email_claim.template when 'subscribe' then 40 when 'updates' then 20 when 'join' then 10 when 'reset' then 10 else 0 end) then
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

-- 3. A wish by token or by a Published page's name (unchanged but for the visitors' share, T6.2: 30 of the page's 50 a
-- page day, charged with the other buckets and undone with them, so tag guests and Members always keep 20).
create or replace function public.wish_post(token text, page_selector text, submission_id uuid, device_key bytea, ip_key bytea,
  display_name text, body text, lang public.lang, consent int) returns jsonb
language plpgsql set search_path = '' as $$
declare
  name text := public.wish_text(wish_post.display_name, 40, false);
  msg text := public.wish_text(wish_post.body, 500, true);
  page uuid;
  tz text;
  day_start timestamptz;
  day_end timestamptz;
  page_key bytea;
  d record;
  i record;
  page_hits int;
  visitor_hits int := 0;
  wait timestamptz;
  shared boolean;
begin
  if octet_length(wish_post.device_key) is distinct from 32 or octet_length(wish_post.ip_key) is distinct from 32
    or wish_post.submission_id is null or wish_post.lang is null then
    raise exception 'a wish needs a submission id, a language and two 32-byte keys' using errcode = '22023';
  end if;
  -- (1) The page, locked, then named again under the lock, so a rotation, a visibility change or Wishes turned off
  -- that committed meanwhile wins, also over a stored submission (design 3 §3.9).
  page := case when wish_post.token is not null then public.token_page(wish_post.token) else public.published_page(wish_post.page_selector) end;
  if page is null then
    return null;
  end if;
  select p.timezone into tz from public.pages p where p.id = page for update;
  if page is distinct from (case when wish_post.token is not null then public.token_page(wish_post.token)
      else public.published_page(wish_post.page_selector) end)
    or not public.page_is_live(page, 'guestbook') then
    return null;
  end if;
  -- (2) A stored submission answers its first result and charges nothing (Q73).
  if exists (select 1 from public.guestbook_entries e where e.page_id = page and e.submission_id = wish_post.submission_id) then
    return '{"status": "sent"}';
  end if;
  -- (2b) Consent to the current notice (privacy design §4.1): missing or older stores and charges nothing, like a
  -- replay; the client unticks the box and asks again.
  if wish_post.consent is distinct from public.privacy_notice_version() then
    return '{"status": "needs_consent"}';
  end if;
  -- (3) Any bucket over its limit undoes them all and answers the latest expiry among the exceeded ones.
  select w.day_start, w.day_end into day_start, day_end from public.wish_day(now(), tz) w;
  page_key := sha256(uuid_send(page));
  begin
    select * into d from public.wish_bucket('wish_device', wish_post.device_key);
    select * into i from public.wish_bucket('wish_ip', wish_post.ip_key);
    delete from public.rate_limit_hits h where h.scope = 'wish_page' and h.key_hash = page_key and h.window_start < day_start;
    insert into public.rate_limit_hits as h (scope, key_hash, window_start) values ('wish_page', page_key, day_start)
      on conflict (scope, key_hash, window_start) do update set count = h.count + 1
      returning h.count into page_hits;
    if wish_post.token is null then
      delete from public.rate_limit_hits h where h.scope = 'wish_page_visitor' and h.key_hash = page_key and h.window_start < day_start;
      insert into public.rate_limit_hits as h (scope, key_hash, window_start) values ('wish_page_visitor', page_key, day_start)
        on conflict (scope, key_hash, window_start) do update set count = h.count + 1
        returning h.count into visitor_hits;
    end if;
    if d.hits > 3 or i.hits > 20 or page_hits > 50 or visitor_hits > 30 then
      wait := greatest(case when d.hits > 3 then d.ends end, case when i.hits > 20 then i.ends end,
        case when page_hits > 50 or visitor_hits > 30 then day_end end);
      shared := i.hits > 20;
      raise exception 'rate limited' using errcode = 'VG429';
    end if;
  exception when sqlstate 'VG429' then
    return jsonb_build_object('status', 'rate_limited', 'retry_after', ceil(extract(epoch from wait - now()))::int, 'shared', shared);
  end;
  -- (4) Stored pending; a token wish keeps its link version (design 1 §6).
  insert into public.guestbook_entries (page_id, display_name, body, lang, submission_id, author_kind, token_version, consent_version)
  values (page, name, msg, wish_post.lang, wish_post.submission_id,
    case when wish_post.token is not null then 'token' else 'visitor' end::public.author_kind,
    (select t.version from public.guest_tokens t
      where wish_post.token is not null and t.token_hash = sha256(convert_to(wish_post.token, 'UTF8')) and t.active),
    wish_post.consent);
  return '{"status": "sent"}';
end
$$;

-- 4. Retention (Q45, design 3 §7): unchanged but for the visitors' share, which goes with its page day (T6.2).
create or replace function public.worker_purge_wishes() returns int
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  delete from public.guestbook_entries e where e.status = 'rejected' and e.moderated_at < now() - interval '30 days';
  get diagnostics n = row_count;
  delete from public.rate_limit_hits h
    where (h.scope in ('wish_device', 'wish_ip') and h.window_start <= now() - interval '24 hours')
       or (h.scope in ('wish_page', 'wish_page_visitor') and h.window_start < now() - interval '25 hours');
  return n;
end
$$;
