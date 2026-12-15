#!/usr/bin/env bash
# Cases for the abuse drills (T6.3, scripts/abuse-drill.mjs). Usage: scripts/tests/abuse_drill_test.sh.
# The full drill runs only when the app answers on localhost:3000 against the local Supabase stack; it seeds a fresh page
# with scripts/seed-dev.mjs and deletes it afterwards. Setup, as for the e2e run (e2e/global-setup.ts, playwright.config.ts):
#   node_modules/.bin/supabase start
#   give vegenus_server its local password: alter role vegenus_server login password '<the one in VEGENUS_SERVER_DB_URL>'
#   npm run build, then start the app with the mail sink so the reset checks run and no mail leaves:
#   RESEND_API_KEY=re_e2e_stub VEGENUS_MAIL_FROM="Vegenus <noreply@example.test>" VEGENUS_SITE_URL=http://localhost:3000 \
#     VEGENUS_MAIL_SINK=<a file> NODE_OPTIONS="--import ./e2e/mail-sink.mjs" scripts/run-bg.sh drill-app npm run start
#   afterwards: scripts/run-bg.sh --stop drill-app; alter role vegenus_server nologin password null
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
fail=0; n=0
t(){ n=$((n + 1)); [ "$2" = "$3" ] || { echo "FAIL $1: got '$2', want '$3'"; fail=1; return 1; }; }

# A deployment is refused unless DRILL_REMOTE names its host, before any request (example.test never resolves).
out=$(DRILL_BASE=https://drill.example.test node scripts/abuse-drill.mjs 2>&1); t remote-refused "$?:$(grep -c '^Refused' <<<"$out")" "2:1"
# The opt-in names the host: one for another host refuses as well.
out=$(DRILL_BASE=https://drill.example.test DRILL_REMOTE=1 node scripts/abuse-drill.mjs 2>&1); t remote-needs-host "$?:$(grep -c '^Refused' <<<"$out")" "2:1"

# A server that limits nothing: every limit check fails, so the drill can fail.
PORT=$(node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})')
node -e 'require("http").createServer((q,r)=>{q.resume();r.writeHead(200,{"content-type":"application/json"});r.end("{\"status\":\"sent\",\"entries\":[]}")}).listen(+process.argv[1])' "$PORT" &
STUB=$!
trap 'kill "$STUB" 2>/dev/null' EXIT
for _ in $(seq 50); do (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.1; done
out=$(DRILL_BASE=http://127.0.0.1:$PORT node scripts/abuse-drill.mjs 2>&1); code=$?
kill "$STUB" 2>/dev/null
t no-limits-fails "$code" 1
t no-limits-device "$(grep -c '^FAIL E11 one device' <<<"$out")" 1
t no-limits-address "$(grep -c "^FAIL E46 the address's 21st" <<<"$out")" 1
t no-limits-code "$(grep -c '^FAIL E38 the 6th try' <<<"$out")" 1

eval "$(node_modules/.bin/supabase status -o env 2>/dev/null | grep -E '^(API_URL|SECRET_KEY|DB_URL)=')" || true
# Any answer means the app is up (/api/health is 503 until the daily job has run, which it never does locally).
if [ -z "${DB_URL:-}" ] || [ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://localhost:3000/)" = 000 ]; then
  echo "SKIP: the full drill needs the local Supabase stack and the app on localhost:3000"
else
  PAGE=$(node -e 'console.log(crypto.randomUUID())'); VANITY="drill-${PAGE:0:8}"
  q(){ docker exec -i "$(docker ps --format '{{.Names}}' | grep supabase_db)" psql -U postgres -AtX -c "$1"; }
  cleanup(){
    SUPABASE_URL=$API_URL SUPABASE_SECRET_KEY=$SECRET_KEY node -e '
      const s = require("@supabase/supabase-js").createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
      (async () => { for (const b of ["media-thumb", "media-display"]) {
        const { data: dirs } = await s.storage.from(b).list(`pages/${process.argv[1]}/media`);
        await s.storage.from(b).remove((dirs ?? []).map((d) => `pages/${process.argv[1]}/media/${d.name}/${b.slice(6)}`)); } })();' "$PAGE"
    # The page first: deleting it queues its files in storage_deletions, which then go too.
    q "delete from public.pages where id = '$PAGE'; delete from public.storage_deletions where path like 'pages/$PAGE/%';
       delete from auth.users where email = 'owner-$VANITY@example.test';" >/dev/null
  }
  trap 'kill "$STUB" 2>/dev/null; cleanup' EXIT
  SUPABASE_URL=$API_URL SUPABASE_SECRET_KEY=$SECRET_KEY SUPABASE_DB_URL=$DB_URL SEED_PAGE=$PAGE SEED_VANITY=$VANITY SEED_ALLOW_OTHER_PAGES=1 \
    node scripts/seed-dev.mjs >/dev/null || { echo "FAIL seed"; exit 1; }
  out=$(DRILL_PAGE=$VANITY node scripts/abuse-drill.mjs 2>&1); code=$?
  echo "$out"
  t drill-passes "$code" 0
  t drill-no-fail "$(grep -c '^FAIL' <<<"$out")" 0
  # What the drill left: its 30 visitor wishes wait in the queue, and its script text is stored as typed.
  t drill-queued "$(q "select count(*) from public.guestbook_entries where page_id = '$PAGE' and status = 'pending'")" 30
  t drill-plain-text "$(q "select count(*) from public.guestbook_entries where page_id = '$PAGE' and body like '<script>%'")" 1
fi

[ "$fail" = 0 ] && echo "PASS: $n abuse drill cases" || exit 1
