#!/usr/bin/env bash
# Cases for the development seed (T5.4, scripts/seed-dev.mjs) against the local Supabase stack (`npx supabase start`).
# Usage: scripts/tests/seed_dev_test.sh. Each run seeds a fresh page id and address and deletes them afterwards.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
eval "$(node_modules/.bin/supabase status -o env 2>/dev/null | grep -E '^(API_URL|SECRET_KEY|DB_URL)=')" || true
[ -n "${DB_URL:-}" ] || { echo "SKIP: no local Supabase stack"; exit 0; }
PAGE=$(node -e 'console.log(crypto.randomUUID())'); VANITY="seedtest-${PAGE:0:8}"; fail=0; n=0
q(){ docker exec -i "$(docker ps --format '{{.Names}}' | grep supabase_db)" psql -U postgres -AtX -c "$1"; }
seed(){ SUPABASE_URL=$API_URL SUPABASE_SECRET_KEY=$SECRET_KEY SUPABASE_DB_URL=$DB_URL SEED_PAGE=$PAGE SEED_VANITY=$VANITY "$@" node scripts/seed-dev.mjs; }
t(){ n=$((n + 1)); [ "$2" = "$3" ] || { echo "FAIL $1: got '$2', want '$3'"; fail=1; return 1; }; }
cleanup(){
  [ -n "${FIXTURE:-}" ] && kill "$FIXTURE" 2>/dev/null; [ -n "${TLS:-}" ] && rm -rf "$TLS"
  SUPABASE_URL=$API_URL SUPABASE_SECRET_KEY=$SECRET_KEY node -e '
    const s = require("@supabase/supabase-js").createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
    (async () => { for (const b of ["media-thumb", "media-display"]) {
      const { data: dirs } = await s.storage.from(b).list(`pages/${process.argv[1]}/media`);
      await s.storage.from(b).remove((dirs ?? []).map((d) => `pages/${process.argv[1]}/media/${d.name}/${b.slice(6)}`)); } })();' "$PAGE"
  q "drop trigger if exists seed_test_break on public.guestbook_entries; drop function if exists public.seed_test_break();
     delete from public.storage_deletions where path like 'pages/$PAGE/%'; delete from public.pages where id in ('$PAGE', '${OTHER:-$PAGE}');
     delete from auth.users where email = 'owner-$VANITY@example.test';" >/dev/null
}
trap cleanup EXIT
OTHER=$(q "with made as (insert into public.pages (id, theme, default_lang, visibility, timezone) select gen_random_uuid(), 'a_dreamy', 'en', 'private', 'UTC'
   where not exists (select 1 from public.pages) returning id) select id from made") # the refusal case needs another page; removed afterwards if made here

out=$(SUPABASE_URL= node scripts/seed-dev.mjs 2>&1); t missing-env "$?" 2
out=$(seed env 2>&1); t other-pages-refused "$?" 1
t other-pages-nothing-written "$(q "select count(*) from public.pages where id = '$PAGE'")" 0
# The database and the API of two different projects (a production key in the shell next to the dev database URL).
out=$(seed env SEED_ALLOW_OTHER_PAGES=1 SUPABASE_URL=https://abcdefghijklmnopqrst.supabase.co 2>&1); t other-project-refused "$?:${out%%:*}" "1:Refused"
t other-project-nothing-written "$(q "select count(*) from auth.users where email = 'owner-$VANITY@example.test'")" 0
# Phase 5 security review: the hosted API only over https, the local-test override only on the local stack, the project
# ref matched as a whole label (not inside another ref), and one database host (the driver reads a list from a comma).
REF=abcdefghijklmnopqrst
out=$(seed env SUPABASE_URL=http://$REF.supabase.co SUPABASE_DB_URL=postgres://u:p@db.$REF.supabase.co/x 2>&1); t hosted-api-needs-https "$?:$(grep -c https <<<"$out")" "1:1"
out=$(seed env SEED_ALLOW_OTHER_PAGES=1 SUPABASE_URL=https://$REF.supabase.co SUPABASE_DB_URL=postgres://u:p@db.$REF.supabase.co/x 2>&1); t override-local-only "$?:$(grep -c 'local stack only' <<<"$out")" "1:1"
out=$(seed env SUPABASE_URL=https://$REF.supabase.co SUPABASE_DB_URL=postgres://u:p@db.x${REF}x.supabase.co/x 2>&1); t project-ref-whole "$?:$(grep -c 'different projects' <<<"$out")" "1:1"
out=$(seed env SUPABASE_URL=https://db.$REF.supabase.co SUPABASE_DB_URL=postgres://u:p@db.$REF.supabase.co/x 2>&1); t api-address-is-a-project "$?:$(grep -c 'project API address' <<<"$out")" "1:1"
out=$(seed timeout 20 env SUPABASE_DB_URL="postgres://u:p@127.0.0.3:1,y@localhost/x" 2>&1); t one-database-host "$?:$(grep -c 'one host' <<<"$out")" "1:1"
out=$(seed env SUPABASE_URL=https://$REF.supabase.co SUPABASE_DB_URL="postgres://u:p@db.$REF.supabase.co%2C127.0.0.3/x" 2>&1); t one-database-host-encoded "$?:$(grep -c 'one host' <<<"$out")" "1:1"
# A hosted database must prove it is the project's (its certificate, SUPABASE_DB_CA) before the password is sent:
# without a readable certificate the seed refuses before connecting. 127.0.0.2 counts as hosted here.
hosted(){ seed timeout 20 env -u SEED_ALLOW_OTHER_PAGES SUPABASE_URL=https://127.0.0.2 SUPABASE_DB_URL=postgres://u:p@127.0.0.2:15433/x "$@"; }
TLS=$(mktemp -d); : > "$TLS/empty.pem"
out=$(hosted env -u SUPABASE_DB_CA 2>&1); t hosted-db-needs-certificate "$?:${out%%:*}" "1:Refused"
out=$(hosted SUPABASE_DB_CA="$TLS/missing.pem" 2>&1); t unreadable-certificate-refused "$?:${out%%:*}" "1:Refused"
out=$(hosted SUPABASE_DB_CA="$TLS/empty.pem" 2>&1); t empty-certificate-refused "$?:${out%%:*}" "1:Refused"
# With a certificate, a server that cannot prove it (self-signed, another CA) is dropped before anything is sent over TLS.
for c in server other; do openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$c" -keyout "$TLS/$c.key" -out "$TLS/$c.pem" 2>/dev/null; done
node -e '
  const [dir] = process.argv.slice(1), fs = require("fs"), tls = require("tls");
  require("net").createServer((s) => s.once("data", () => { fs.writeFileSync(dir + "/asked", "yes"); s.write("S"); // SSLRequest answer, then TLS
    const t = new tls.TLSSocket(s, { isServer: true, key: fs.readFileSync(dir + "/server.key"), cert: fs.readFileSync(dir + "/server.pem") });
    t.on("data", () => { fs.writeFileSync(dir + "/received", "yes"); t.destroy(); }); t.on("error", () => {}); }))
    .listen(15433, "127.0.0.2", () => fs.writeFileSync(dir + "/ready", "yes"));' "$TLS" &
FIXTURE=$!; for _ in $(seq 50); do [ -e "$TLS/ready" ] && break; sleep 0.1; done
t fixture-listening "$([ -e "$TLS/ready" ] && echo yes)" yes # 127.0.0.2:15433 must be free (on macOS add the alias first)
out=$(hosted SUPABASE_DB_CA="$TLS/other.pem" 2>&1)
t unverified-server-refused "$?:$([ -e "$TLS/asked" ] && echo connected):$(grep -qi certificate <<<"$out" && echo cert)" "1:connected:cert"
t unverified-server-sent-nothing "$([ -e "$TLS/received" ] && echo sent || echo none)" none
kill "$FIXTURE" 2>/dev/null; rm -rf "$TLS"; unset FIXTURE TLS

# A run that fails partway (here at the wishes) leaves no page behind, and the next run completes with the same owner.
q "create function public.seed_test_break() returns trigger language plpgsql as \$\$ begin raise exception 'seed test break'; end \$\$;
   create trigger seed_test_break before insert on public.guestbook_entries for each row when (new.page_id = '$PAGE') execute function public.seed_test_break();" >/dev/null
out=$(seed env SEED_ALLOW_OTHER_PAGES=1 2>&1); t broken-run-fails "$?" 1
t broken-run-leaves-no-page "$(q "select count(*) from public.pages where id = '$PAGE'")" 0
q "drop trigger seed_test_break on public.guestbook_entries; drop function public.seed_test_break();" >/dev/null

out=$(seed env SEED_ALLOW_OTHER_PAGES=1 2>&1); t seeded "$?" 0 || echo "$out"
t published-at-address "$(q "select visibility || ' ' || vanity_name from public.pages where id = '$PAGE'")" "published $VANITY"
t every-section-on "$(q "select count(*) filter (where enabled) || '/' || count(*) from public.page_sections where page_id = '$PAGE'")" "5/5"
t memories "$(q "select count(*) from public.items where page_id = '$PAGE' and kind = 'memory' and status = 'published'")" 8
t places-pinned "$(q "select count(*) || '/' || count(map_slot) from public.items where page_id = '$PAGE' and kind in ('milestone', 'anniversary') and status = 'published'")" "4/3"
t photos-ready "$(q "select count(*) from public.media where page_id = '$PAGE' and state = 'ready'")" 7
t variants "$(q "select count(*) from public.media_variants where page_id = '$PAGE'")" 14
t home-picks "$(q "select count(published_position) from public.home_picks where page_id = '$PAGE'")" 3
t wishes "$(q "select count(*) from public.guestbook_entries where page_id = '$PAGE' and status = 'approved'")" 5
t zodiac-guests-see "$(q "select jsonb_array_length(public.page_summary('$PAGE') -> 'zodiac' -> 'partners')")" 2
t guest-summary-sections "$(q "select jsonb_array_length(public.page_summary('$PAGE') -> 'sections')")" 5
t photo-file-stored "$(q "select count(*) from storage.objects where name like 'pages/$PAGE/media/%'")" 14

out=$(seed env SEED_ALLOW_OTHER_PAGES=1 2>&1); t second-run-ok "$?" 0
t second-run-changes-nothing "$(q "select count(*) from public.items where page_id = '$PAGE'")" 13

[ "$fail" = 0 ] && echo "ok: $n cases"
exit "$fail"
