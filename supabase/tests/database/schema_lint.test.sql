-- Schema lint (T1.3; design 3 §1, §5, §9; E6, E36): deny by default for every table and function in `public`.
begin;
select plan(11);

select tables_are('public', array['pages', 'page_sections', 'memberships', 'guest_tokens', 'items', 'guestbook_entries', 'rate_limit_hits',
  'copy_keys', 'page_copy', 'item_tombstones', 'media', 'media_variants', 'upload_reservations', 'storage_deletions', 'home_picks', 'job_runs', 'settings_saves', 'page_vanity_names', 'retired_vanity_names', 'page_email_settings', 'email_log', 'email_suppressions',
  'guest_accounts', 'invite_codes', 'auth_deletion_outbox', 'pending_registrations', 'email_prefs', 'session_keep', 'email_subscriptions', 'partner_profiles'],
  'the T1.3, T1.4, T2.7, T2.2, T2.3a, T2.4, T2.5, T2.6, T3.1p, T3.10, T3.6a, T3.6b, T3.7 and T3.9a tables exist');

select ok(exists (
  select 1 from pg_roles where rolname = 'vegenus_server'
    and not rolcanlogin and not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb
), 'vegenus_server exists without login, superuser, BYPASSRLS or role creation');

select is((
  select array_agg(c.relname::text order by c.relname) from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity
), null, 'every table in public has RLS enabled');

-- Tables without page_id must be on design 3 §1's exception list; later units add theirs here.
-- `pages` is the tenant itself: its `id` is the page id. `rate_limit_hits` is operational (design 3 §1).
-- `copy_keys` is reference data shared by every page (design 3 §3.12). `job_runs` is operational: the daily job runs for
-- every page at once (design 3 §3.9, Q145). `retired_vanity_names` outlives the page it came from (only fingerprints of
-- deleted pages' addresses, owner decision 2026-11-27). `email_suppressions` is keyed by an address hash: a bounce
-- stops mail to that address from every page (design 3 §3.7, T3.10). `session_keep` belongs to a sign-in session, owner or
-- Member, not to a page (privacy design §7, T3.6b).
select is((
  select array_agg(c.relname::text order by c.relname) from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
    and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'page_id' and not a.attisdropped)
    and c.relname <> all (array['pages', 'rate_limit_hits', 'copy_keys', 'job_runs', 'retired_vanity_names', 'email_suppressions', 'session_keep']::name[])
), null, 'every table has page_id or is a listed exception');

select is((
  select array_agg(r || ':' || c.relname order by r, c.relname) from pg_class c
  cross join unnest(array['anon', 'authenticated', 'vegenus_server']) r
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and (has_table_privilege(r, c.oid, 'select, insert, update, delete, truncate, references, trigger')
      or has_any_column_privilege(r, c.oid, 'select, insert, update, references'))
), null, 'anon, authenticated and vegenus_server hold no table privileges');

select is((
  select array_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text) from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosecdef
    and not coalesce('search_path=""' = any (p.proconfig), false)
), null, 'every SECURITY DEFINER function sets an empty search_path');

select is((
  select array_agg(p.proname::text order by p.proname) from pg_proc p
  where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
), array['guest_guestbook_list', 'guest_item', 'guest_list', 'guest_media', 'guest_open', 'guest_together_item', 'public_guestbook_list', 'public_item', 'public_list', 'public_media', 'public_open', 'public_together_item'],
  'anon executes exactly the guest_* and public_* read functions');

select is((
  select array_agg(p.proname::text order by p.proname) from pg_proc p
  where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')
), array['account_guestbook_list', 'account_guestbook_post', 'account_item', 'account_list', 'account_media', 'account_open', 'account_set_updates', 'account_together_item', 'owner_copy_accept_defaults', 'owner_copy_drafts', 'owner_copy_get', 'owner_copy_publish', 'owner_copy_save', 'owner_create_invite_code', 'owner_email_get', 'owner_email_save', 'owner_email_target', 'owner_home_get', 'owner_home_photos', 'owner_home_save', 'owner_invites_get', 'owner_item_delete', 'owner_item_get', 'owner_item_move_pin', 'owner_item_save', 'owner_item_set_status', 'owner_items_list', 'owner_map_anchors', 'owner_media_delete', 'owner_media_readable', 'owner_members_get', 'owner_page', 'owner_remove_members', 'owner_remove_subscribers', 'owner_revoke_invite_code', 'owner_rotate_token', 'owner_save_page', 'owner_save_partner', 'owner_save_sections', 'owner_save_settings', 'owner_set_visibility', 'owner_token_shown', 'owner_upload_admitted', 'owner_upload_begin', 'owner_upload_cancel', 'owner_upload_complete', 'owner_upload_files', 'owner_usage', 'owner_wish_delete', 'owner_wish_moderate', 'owner_wishes', 'owner_zodiac', 'owner_zodiac_publish', 'owner_zodiac_system', 'owner_zodiac_unpublish', 'session_keep_end', 'session_keep_until'],
  'authenticated executes only the owner functions, the account_* functions and reading or ending its own kept session (T3.6b), and the Member''s updates switch (T3.7)');

select is((
  select array_agg(p.proname::text order by p.proname) from pg_proc p
  where p.pronamespace = 'public'::regnamespace and has_function_privilege('vegenus_server', p.oid, 'execute')
), array['email_unsubscribe', 'guest_exchange_attempt', 'guest_guestbook_post', 'health_ok', 'join_code', 'join_register', 'join_stale_user', 'join_verify_finish', 'join_verify_open', 'join_verify_release', 'join_verify_start', 'login_attempt', 'member_reset_target', 'public_guestbook_post', 'session_keep_add', 'session_keep_reset', 'subscribe_confirm', 'subscribe_request', 'worker_auth_deletion_done', 'worker_auth_deletions_due', 'worker_deletion_done', 'worker_due_deletions', 'worker_email_claim', 'worker_email_pages', 'worker_email_result', 'worker_email_suppress', 'worker_email_sweep', 'worker_expire_uploads', 'worker_job_record', 'worker_member_sweep', 'worker_purge_wishes', 'worker_reconcile', 'worker_subscriber_sweep', 'worker_updates_claim', 'worker_updates_done', 'worker_updates_pages', 'worker_updates_retry'],
  'vegenus_server executes only the login and exchange limiters, the wish posts (T3.2), the storage worker and wish purge, its run record and health, the email job (T3.10), the Auth cleanup (T3.6a), Member sign-up, reset, kept sessions and their sweep (T3.6b), and subscribers and the updates digest (T3.7)');

select is((
  select array_agg(p.oid::regprocedure::text) from pg_proc p
  where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
    and 'page_id' = any (p.proargnames)
), null, 'no anon-executable function takes a page_id');

-- Future functions: the default must not let PUBLIC (and so anon) execute a new function.
create function public.lint_probe() returns int language sql security definer set search_path = '' as 'select 1';
select ok(not has_function_privilege('anon', 'public.lint_probe()', 'execute')
  and not has_function_privilege('authenticated', 'public.lint_probe()', 'execute'),
  'a newly created function is not executable by anon or authenticated');

select * from finish();
rollback;
