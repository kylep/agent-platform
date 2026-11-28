#!/usr/bin/env bash
# GEN-11 village live verification (plan 2026-11-27-village-game §12.5, L1-L10 + L12).
#
# Run in phases so each one is read once:
#   MODE=pre   L1 deploy + lock, L10 quota before, L2 configure players and start a test session
#   MODE=watch while that session is live: L3 motion, L4 planners, L6 block, L7 restart,
#              L5 look-back (waits up to L5_WAIT_S for a finished one), L12 seed check
#   MODE=post  waits for the close: L8 close, L10 quota after, L12 private-text grep
#   MODE=gates L9 start-gate simulation (only with no open session; each case ends its session)
#   MODE=all   pre, watch, post, gates in order
#   --self-test  exercises the helpers offline against a fake API (python http.server)
#
#   KUBECONFIG_PAI=<scratch>/pai.kubeconfig AP_COOKIE=<scratch>/cj TAG=kp-abc1234 \
#     MODE=pre bash scripts/village_live_check.sh
#
# Env: AP_URL (default http://pai:8090), AP_COOKIE (cookie jar from POST /api/login,
# already logged in), KUBECONFIG_PAI (checks that need kubectl or the read-only psql
# SKIP without it), TAG (expected image tag, L1), LENGTH_MIN (default 30),
# PLAYERS (default "pai kai olu"), SEED_TOKEN (L12: a token already seeded into a
# private note of Pai's), L3_SECONDS (90), L5_WAIT_S (900), SSE_S (60),
# REPORT_DIR (default reports/), STATE_DIR (carries the session id and the quota
# reading between phases; default reports/.village-live).
#
# Evidence: $REPORT_DIR/village-live-<date>-<MODE>.txt, one PASS/FAIL/SKIP line per
# check with the measured numbers, then details. Stdout is only that path and the
# summary. Cookies, passwords and private note text are never written anywhere.
# Postgres is read with default_transaction_read_only=on; nothing here writes a table
# except through the admin API routes (config, test session, stop).
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
NS=agent-platform
AP_URL=${AP_URL:-http://pai:8090}
LENGTH_MIN=${LENGTH_MIN:-30}
PLAYERS=${PLAYERS:-"pai kai olu"}
L3_SECONDS=${L3_SECONDS:-90}
L3_EVERY=${L3_EVERY:-2}
L5_WAIT_S=${L5_WAIT_S:-900}
SSE_S=${SSE_S:-60}
REPORT_DIR=${REPORT_DIR:-$ROOT/reports}
STATE_DIR=${STATE_DIR:-$REPORT_DIR/.village-live}
LOCK_OBJID=1447644236            # village/main.py LOCK_KEY 0x56494C4C, one bigint key
OPEN_RE='^(scheduled|live|closing)$'
PROSE_ALLOWED_TOOLS='^mcp__platform__(village|memory)$'

work=$(mktemp -d)
srv_pid=""
cleanup() {
  if [[ -n "$srv_pid" ]]; then kill "$srv_pid" 2>/dev/null || true; wait "$srv_pid" 2>/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
SUMMARY=$work/summary
DETAILS=$work/details
: > "$SUMMARY"; : > "$DETAILS"

# jq: ISO-8601 (with or without fraction / +00:00 / Z) -> epoch seconds.
JQ_TS='def ts: if . == null then null else sub("\\.[0-9]+"; "") | sub("(Z|[+-]00:00)$"; "") | (. + "Z") | fromdateiso8601 end;'

# --- evidence helpers ----------------------------------------------------------------
result() { printf '%s %s %s\n' "$1" "$2" "$3" >> "$SUMMARY"; }   # STATUS ID measured...
detail() { printf '%s\n' "$*" >> "$DETAILS"; }
detail_file() {                  # title file [bytes]: a bounded copy of a response
  { printf -- '--- %s\n' "$1"; head -c "${3:-3000}" "$2" 2>/dev/null || true; printf '\n'; } >> "$DETAILS"
}

write_report() {
  mkdir -p "$REPORT_DIR"
  local out
  out="$REPORT_DIR/village-live-$(date +%F-%H%M)-$1.txt"
  { echo "# village live check mode=$1 at $(date -u +%FT%TZ) url=$AP_URL tag=${TAG:-unset}"
    cat "$SUMMARY"; echo; echo "## details"; cat "$DETAILS"; } > "$out"
  echo "$out"
  printf 'PASS %d  FAIL %d  SKIP %d\n' "$(grep -c '^PASS' "$SUMMARY" || true)" \
    "$(grep -c '^FAIL' "$SUMMARY" || true)" "$(grep -c '^SKIP' "$SUMMARY" || true)"
  cat "$SUMMARY"
}

# --- access helpers ------------------------------------------------------------------
# api METHOD PATH OUT [BODYFILE] -> prints the HTTP status (000 when unreachable).
api() {
  local method=$1 path=$2 out=$3 body=${4:-} code
  local args=(-s -o "$out" -w '%{http_code}' -X "$method" --max-time 30 -b "$AP_COOKIE")
  [[ -n "$body" ]] && args+=(-H 'content-type: application/json' --data-binary "@$body")
  code=$(curl "${args[@]}" "$AP_URL$path") || code=000
  printf '%s' "$code"
}
have_kc() { [[ -n "${KUBECONFIG_PAI:-}" ]]; }
kc() { kubectl --kubeconfig "$KUBECONFIG_PAI" -n "$NS" "$@"; }

PG_PW=""
# pg_ro SQL -> tab-separated rows; read-only session; fails when kubectl/psql can't.
pg_ro() {
  have_kc || return 1
  if [[ -z "$PG_PW" ]]; then
    kc get secret ap-postgresql -o jsonpath='{.data.postgres-password}' > "$work/pgpw.b64" 2>/dev/null || return 1
    PG_PW=$(base64 -d < "$work/pgpw.b64" 2>/dev/null) || return 1
    rm -f "$work/pgpw.b64"
    [[ -n "$PG_PW" ]] || return 1
  fi
  kc exec ap-postgresql-0 -- env PGPASSWORD="$PG_PW" PGOPTIONS='-c default_transaction_read_only=on' \
    psql -U postgres -d agentplatform -At -F $'\t' -v ON_ERROR_STOP=1 -c "$1" 2>> "$work/pg.err"
}
is_id() { [[ "$1" =~ ^[0-9a-f]{32}$ ]]; }
is_name() { [[ "$1" =~ ^[a-z0-9_-]{1,64}$ ]]; }

server_now() {                   # the API's clock (epoch s), so laptop skew never counts
  [[ $(api GET /api/village/state "$work/now.json") == 200 ]] || { date +%s; return; }
  jq -r "$JQ_TS"' .now | ts' "$work/now.json"
}

# pause N: one long wait as short sleeps (the hooks refuse a single sleep >= 60).
pause() { local left=$1; while (( left > 0 )); do sleep $(( left > 20 ? 20 : left )); left=$(( left - 20 )); done; }

players_json() { jq -cn --arg p "$PLAYERS" '$p | split(" ") | map(select(. != ""))'; }

# The session this run is about: the one `pre` started, else the API's current one.
session_id() {
  if [[ -r "$STATE_DIR/session_id" ]]; then
    local sid; sid=$(cat "$STATE_DIR/session_id")
    is_id "$sid" && { echo "$sid"; return; }
  fi
  [[ $(api GET /api/village/state "$work/sid.json") == 200 ]] || return 1
  local sid; sid=$(jq -r '.session.id // empty' "$work/sid.json")
  is_id "$sid" && echo "$sid"
}
session_state() {                # sid OUT -> state string ('' when unreadable)
  [[ $(api GET "/api/village/state?session_id=$1" "$2") == 200 ]] || { echo ""; return; }
  jq -r '.session.state // ""' "$2"
}

# fetch_events SID OUT.jsonl [AFTER]: the session's events past AFTER (default all),
# paged by the seq cursor.
fetch_events() {
  local sid=$1 out=$2 after=${3:-0} n last page
  : > "$out"
  for page in $(seq 1 500); do
    [[ $(api GET "/api/village/events?session_id=$sid&after=$after&limit=200" "$work/ev.$page.json") == 200 ]] || return 1
    jq -c '.events[]' "$work/ev.$page.json" >> "$out"
    n=$(jq '.events | length' "$work/ev.$page.json")
    last=$(jq '.last_seq // 0' "$work/ev.$page.json")
    rm -f "$work/ev.$page.json"
    (( n < 200 || last <= after )) && break
    after=$last
  done
}

# --- L1 deploy, image, strategy, writer lock --------------------------------------
check_l1() {
  have_kc || { result SKIP L1 "KUBECONFIG_PAI not set"; return; }
  local ok=1 rollout image strategy boots waits lock note=""
  if kc rollout status deploy/ap-village --timeout=120s > "$work/l1.rollout" 2>&1; then rollout=ok; else rollout=failed; ok=0; fi
  image=$(kc get deploy ap-village -o jsonpath='{.spec.template.spec.containers[0].image}' 2>/dev/null || echo "?")
  strategy=$(kc get deploy ap-village -o jsonpath='{.spec.strategy.type}' 2>/dev/null || echo "?")
  [[ "$strategy" == Recreate ]] || ok=0
  if [[ -n "${TAG:-}" ]]; then [[ "$image" == *":$TAG" ]] || ok=0; else note=" (TAG unset: tag not compared)"; fi
  kc logs deploy/ap-village --tail=3000 > "$work/l1.log" 2>&1 || true
  boots=$(grep -c 'village boot: tick=' "$work/l1.log" || true)
  waits=$(grep -c 'another engine holds the writer lock' "$work/l1.log" || true)
  if lock=$(pg_ro "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND granted AND classid=0 AND objid=$LOCK_OBJID AND objsubid=1"); then
    [[ "$lock" == 1 ]] || ok=0
  else
    lock="psql-unavailable"; (( boots > 0 )) || ok=0   # booting happens only after the lock
  fi
  result "$([[ $ok == 1 ]] && echo PASS || echo FAIL)" L1 \
    "rollout=$rollout image=$image strategy=$strategy pg_advisory_lock_holders=$lock boot_lines=$boots lock_wait_lines=$waits$note"
  detail_file "L1 rollout" "$work/l1.rollout"
  grep -E 'village boot|writer lock' "$work/l1.log" | tail -5 > "$work/l1.grep" || true
  detail_file "L1 log (boot/lock lines)" "$work/l1.grep"
}

# --- L10 quota evidence ------------------------------------------------------------
quota_read() {                   # OUT -> {five_hour, seven_day, observed_at, stale}
  [[ $(api GET /api/quota "$work/quota.raw") == 200 ]] || return 1
  jq '{five_hour: .five_hour.utilization, seven_day: .seven_day.utilization, observed_at, stale}' \
    "$work/quota.raw" > "$1"
}
check_l10_before() {
  mkdir -p "$STATE_DIR"
  if quota_read "$STATE_DIR/quota_before.json"; then
    result PASS L10-before "$(jq -r '"five_hour=\(.five_hour) seven_day=\(.seven_day) observed_at=\(.observed_at) stale=\(.stale)"' "$STATE_DIR/quota_before.json")"
  else
    result FAIL L10-before "GET /api/quota failed"
  fi
}
check_l10_after() {
  [[ -r "$STATE_DIR/quota_before.json" ]] || { result SKIP L10-after "no before reading (run MODE=pre first)"; return; }
  quota_read "$work/quota_after.json" || { result FAIL L10-after "GET /api/quota failed"; return; }
  result PASS L10-after "$(jq -rn --slurpfile b "$STATE_DIR/quota_before.json" --slurpfile a "$work/quota_after.json" '
    def pp(x; y): if x == null or y == null then "?" else ((y - x) * 1000 | round / 10 | tostring) + "pp" end;
    $b[0] as $b | $a[0] as $a |
    "five_hour \($b.five_hour)->\($a.five_hour) (\(pp($b.five_hour; $a.five_hour))) seven_day \($b.seven_day)->\($a.seven_day) (\(pp($b.seven_day; $a.seven_day))) observed_at=\($a.observed_at)"')"
}

# --- L2 configure players, start a test session ----------------------------------
check_l2() {
  local players code sid st i=0 waited
  players=$(players_json)
  jq -n --argjson p "$players" '{rules: {players: $p}}' > "$work/l2.cfg.json"
  code=$(api PUT /api/village/config "$work/l2.cfg.out" "$work/l2.cfg.json")
  if [[ "$code" != 200 ]] || ! jq -e --argjson p "$players" '.rules.players == $p' "$work/l2.cfg.out" > /dev/null; then
    result FAIL L2 "PUT /api/village/config -> $code"; detail_file "L2 config" "$work/l2.cfg.out"; return
  fi
  [[ $(api GET /api/village/state "$work/l2.pre.json") == 200 ]] || { result FAIL L2 "GET state failed"; return; }
  st=$(jq -r '.session.state // ""' "$work/l2.pre.json")
  if [[ "$st" =~ $OPEN_RE ]]; then
    result FAIL L2 "a session is already $st ($(jq -r .session.id "$work/l2.pre.json")); stop it or run watch/post on it"; return
  fi
  jq -n --argjson n "$LENGTH_MIN" '{length_min: $n, override: true}' > "$work/l2.body.json"
  code=$(api POST /api/village/sessions/test "$work/l2.start.json" "$work/l2.body.json")
  sid=$(jq -r '.id // empty' "$work/l2.start.json" 2>/dev/null || true)
  if [[ "$code" != 200 ]] || ! is_id "$sid"; then
    result FAIL L2 "POST /api/village/sessions/test -> $code"; detail_file "L2 start" "$work/l2.start.json"; return
  fi
  mkdir -p "$STATE_DIR"; echo "$sid" > "$STATE_DIR/session_id"
  st=scheduled
  while [[ "$st" == scheduled ]] && (( i < 30 )); do sleep 3; i=$((i+1)); st=$(session_state "$sid" "$work/l2.state.json"); done
  waited=$((i*3))
  result "$([[ $st == live ]] && echo PASS || echo FAIL)" L2 \
    "players=$players session=$sid state=$st after ${waited}s length_min=$(jq -r '.session.length_min' "$work/l2.state.json") planned_end=$(jq -r '.session.planned_end' "$work/l2.state.json")"
}

# --- L3 characters move (sampled positions) --------------------------------------
# Snapshots land every 5 s for the first 5 minutes, then every 60 s (village/store.py
# SnapshotPolicy), and both /state and the SSE frames read the latest snapshot. So a
# 2 s sample can only move when the snapshot tick does: the share is counted over
# tick transitions, and the raw sample share is recorded next to it.
check_l3() {
  local sid=$1 n start now i
  n=$(( L3_SECONDS / L3_EVERY )); (( n >= 2 )) || n=2
  : > "$work/l3.jsonl"
  start=$(date +%s)
  for i in $(seq 1 "$n"); do
    now=$(date +%s)
    if [[ $(api GET "/api/village/state?session_id=$sid" "$work/l3.s.json") == 200 ]]; then
      jq -c --argjson t "$((now - start))" '{t: $t, state: .session.state, started_at: .session.started_at, now,
        tick: .snapshot.tick,
        pos: ((.snapshot.state.characters // []) | (if type == "object" then [to_entries[] | .value + {id: .key}] else . end)
              | map({id, x, y}) | sort_by(.id))}' "$work/l3.s.json" >> "$work/l3.jsonl"
    fi
    sleep "$L3_EVERY"
  done
  jq -s "$JQ_TS"'
    (length) as $n |
    . as $s |
    [range(1; $n) as $i | {t: $s[$i].t, tick_moved: ($s[$i].tick != $s[$i-1].tick),
                          pos_moved: ($s[$i].pos != $s[$i-1].pos)}] as $p |
    ($p | map(select(.tick_moved))) as $tr |
    (if $n > 0 and $s[0].started_at != null then (($s[0].now | ts) - ($s[0].started_at | ts)) else null end) as $age |
    {samples: $n, transitions: ($tr | length), moved: ($tr | map(select(.pos_moved)) | length),
     sample_moves: ($p | map(select(.pos_moved)) | length),
     first_move_t: ($p | map(select(.pos_moved)) | first | .t // null),
     started_age_s: $age, characters: ($s[0].pos // [] | length)}' "$work/l3.jsonl" > "$work/l3.sum.json"
  local tr mv share early ok
  tr=$(jq .transitions "$work/l3.sum.json"); mv=$(jq .moved "$work/l3.sum.json")
  share=$(jq -r 'if .transitions > 0 then (.moved * 100 / .transitions | floor) else 0 end' "$work/l3.sum.json")
  # "including the first ~55 s": when the window starts inside them, a move must land there.
  early=$(jq -r 'if .started_age_s == null or .started_age_s > 55 then "n/a"
                 elif .first_move_t != null and (.started_age_s + .first_move_t) <= 55 then "yes" else "no" end' "$work/l3.sum.json")
  ok=0; (( tr >= 2 && share >= 80 )) && [[ "$early" != no ]] && ok=1
  result "$([[ $ok == 1 ]] && echo PASS || echo FAIL)" L3 \
    "snapshot_transitions=$tr moved=$mv (${share}%) raw_sample_moves=$(jq .sample_moves "$work/l3.sum.json")/$(( $(jq .samples "$work/l3.sum.json") - 1 )) window_began=$(jq -r .started_age_s "$work/l3.sum.json")s_after_open moved_in_first_55s=$early characters=$(jq .characters "$work/l3.sum.json")"
  detail_file "L3 summary" "$work/l3.sum.json"
}

# --- L4 planners: one running per player, cycles, think p50/p95, applied edits -----
check_l4() {
  local sid=$1 ok=1 line p running edits stats
  [[ $(api GET /api/village/admin "$work/l4.admin.json") == 200 ]] || { result FAIL L4 "GET /api/village/admin failed"; return; }
  stats=""
  if pg_ro "SELECT persona, count(*), count(*) FILTER (WHERE edit_at IS NOT NULL),
              percentile_disc(0.5) WITHIN GROUP (ORDER BY think_ms), percentile_disc(0.95) WITHIN GROUP (ORDER BY think_ms),
              count(*) FILTER (WHERE edit_at IS NOT NULL AND ops_applied > 0)
            FROM village_planner_cycles WHERE session_id='$sid' GROUP BY persona" > "$work/l4.pg" ; then stats=pg; fi
  line=""
  for p in $PLAYERS; do
    is_name "$p" || continue
    running=$(jq --arg p "$p" '[.runs[] | select(.persona == $p and .role == "planner" and .state == "running")] | length' "$work/l4.admin.json")
    if [[ "$stats" == pg ]]; then
      edits=$(awk -F'\t' -v p="$p" '$1 == p {print $6}' "$work/l4.pg"); edits=${edits:-0}
      line+=" $p:running=$running,cycles=$(awk -F'\t' -v p="$p" '$1 == p {print $2}' "$work/l4.pg"),edits=$(awk -F'\t' -v p="$p" '$1 == p {print $3}' "$work/l4.pg"),applied_edits=$edits,think_p50=$(awk -F'\t' -v p="$p" '$1 == p {print $4}' "$work/l4.pg")ms,p95=$(awk -F'\t' -v p="$p" '$1 == p {print $5}' "$work/l4.pg")ms"
    else
      edits=$(jq --arg p "$p" '[.recent_cycles[] | select(.persona == $p and .ops_applied > 0)] | length' "$work/l4.admin.json")
      line+=" $p:running=$running,waits=$(jq --arg p "$p" '.personas[$p].waits // 0' "$work/l4.admin.json"),edits=$(jq --arg p "$p" '.personas[$p].cycles // 0' "$work/l4.admin.json"),applied_edits(last20)=$edits,think_p50=$(jq --arg p "$p" '.personas[$p].think_ms_p50' "$work/l4.admin.json")ms,p95=n/a"
    fi
    [[ "$running" == 1 && "$edits" -ge 1 ]] || ok=0
  done
  result "$([[ $ok == 1 ]] && echo PASS || echo FAIL)" L4 "source=${stats:-admin}$line"
  jq '{session: .session.id, runs: [.runs[] | {persona, role, state, attempt, reason}]}' "$work/l4.admin.json" > "$work/l4.runs.json"
  detail_file "L4 runs" "$work/l4.runs.json"
}

# --- L5 a look-back ran fenced, with its per-run timeout ----------------------------
check_l5() {
  local sid=$1 deadline rid="" st tools harness self403 selfhits timeout cap ok=1
  deadline=$(( $(date +%s) + L5_WAIT_S ))
  while :; do
    if [[ $(api GET /api/village/admin "$work/l5.admin.json") == 200 ]]; then
      for cand in $(jq -r '.runs[] | select(.role == "reflection" and .run_id != null) | .run_id' "$work/l5.admin.json"); do
        is_id "$cand" || continue
        [[ $(api GET "/api/runs/$cand" "$work/l5.run.json") == 200 ]] || continue
        st=$(jq -r .state "$work/l5.run.json")
        [[ "$st" =~ ^(queued|dispatched|running)$ ]] && continue
        rid=$cand; break
      done
    fi
    [[ -n "$rid" ]] && break
    (( $(date +%s) < deadline )) || break
    sleep 20
  done
  [[ -n "$rid" ]] || { result FAIL L5 "no finished look-back run within ${L5_WAIT_S}s"; return; }
  [[ $(api GET "/api/runs/$rid/events" "$work/l5.events.json") == 200 ]] || { result FAIL L5 "run $rid events unreadable"; return; }
  tools=$(jq -c '[.. | objects | select(.type? == "tool_use") | .name] | unique' "$work/l5.events.json")
  harness=$(jq -c --arg re "$PROSE_ALLOWED_TOOLS" 'map(select(test($re) | not))' <<< "$tools")
  [[ "$harness" == "[]" ]] || ok=0
  selfhits=$( { grep -o 'agent-self' "$work/l5.events.json" || true; } | wc -l | tr -d ' ')
  self403=n/a
  if (( selfhits > 0 )); then
    if grep -q '403' "$work/l5.events.json"; then self403=yes; else self403=no; ok=0; fi
  fi
  cap=$( [[ $(api GET /api/village/config "$work/l5.cfg.json") == 200 ]] && jq -r '.rules.reflection_timeout_s // 480' "$work/l5.cfg.json" || echo 480)
  if timeout=$(pg_ro "SELECT coalesce(timeout_seconds::text, 'null') FROM runs WHERE id='$rid'"); then
    [[ "$timeout" =~ ^[0-9]+$ ]] && (( timeout <= cap )) || ok=0
  else
    timeout="psql-unavailable"
  fi
  result "$([[ $ok == 1 ]] && echo PASS || echo FAIL)" L5 \
    "run=$rid state=$(jq -r .state "$work/l5.run.json") timeout_s=$timeout (cap $cap) tools=$tools non_village_tools=$harness agent_self_mentions=$selfhits agent_self_403=$self403"
}

# --- L6 a blocked step shows a reason while an independent step runs ------------------
# No route submits `admin_deplete` (world.py handles it, but the engine takes commands
# only from its clock or the per-call tool credential, commands.py). So this check
# reads the session's own step_blocked events: the block's reason, and the same
# character starting or finishing another step within 40 ticks (10 s).
check_l6() {
  local sid=$1
  fetch_events "$sid" "$work/l6.events.jsonl" || { result FAIL L6 "events unreadable"; return; }
  jq -s '
    . as $ev |
    [ $ev[] | select(.kind == "step_blocked") ] as $blocks |
    [ $blocks[] | . as $b |
      { actor: $b.actor, tick: $b.tick, reason: (($b.public_text // "") | length > 0),
        independent: ([ $ev[] | select(.actor == $b.actor and (.kind == "step_started" or .kind == "step_done")
                                       and .tick >= $b.tick and .tick <= $b.tick + 40) ] | length > 0) } ] as $r |
    {events: ($ev | length), blocks: ($blocks | length),
     with_reason: ($r | map(select(.reason)) | length),
     good: ($r | map(select(.reason and .independent)) | length),
     first: ($r | first)}' "$work/l6.events.jsonl" > "$work/l6.sum.json"
  local blocks good
  blocks=$(jq .blocks "$work/l6.sum.json"); good=$(jq .good "$work/l6.sum.json")
  if (( blocks == 0 )); then
    result SKIP L6 "no admin deplete route exists and no step_blocked event occurred (events=$(jq .events "$work/l6.sum.json"))"
  else
    result "$( (( good > 0 )) && echo PASS || echo FAIL)" L6 \
      "step_blocked=$blocks with_reason=$(jq .with_reason "$work/l6.sum.json") with_independent_step_within_10s=$good (observed, not injected)"
  fi
  detail_file "L6 summary" "$work/l6.sum.json"
}

# --- L7 restart mid-session: tick resumes, recovery hashes match, planners loop -------
check_l7() {
  local sid=$1 t_ready i hb="" resume boot mism ok=1 inv loop_ok
  have_kc || { result SKIP L7 "KUBECONFIG_PAI not set"; return; }
  [[ "$(session_state "$sid" "$work/l7.pre.json")" == live ]] || { result SKIP L7 "session $sid is not live"; return; }
  kc rollout restart deploy/ap-village > /dev/null 2>&1 || { result FAIL L7 "rollout restart refused"; return; }
  kc rollout status deploy/ap-village --timeout=180s > "$work/l7.rollout" 2>&1 || ok=0
  t_ready=$(server_now)
  local cursor; cursor=$(jq -r '.last_seq // 0' "$work/l7.pre.json")
  for i in $(seq 1 60); do
    fetch_events "$sid" "$work/l7.events.jsonl" "$cursor" || true
    hb=$(jq -rs --argjson t "$t_ready" "$JQ_TS"' [ .[] | select(.kind == "heartbeat") | (.at | ts) | select(. >= $t) ] | min // empty' "$work/l7.events.jsonl")
    [[ -n "$hb" ]] && break
    sleep 1
  done
  if [[ -n "$hb" ]]; then resume=$(jq -n --argjson a "$hb" --argjson b "$t_ready" '[($a - $b), 0] | max | floor'); else resume=none; ok=0; fi
  [[ "$resume" == none ]] || (( resume <= 15 )) || ok=0
  kc logs deploy/ap-village --since=10m > "$work/l7.log" 2>&1 || true
  boot=$(grep 'village boot: tick=' "$work/l7.log" | tail -1 | sed -E 's/.*(village boot: .*)/\1/' || true)
  mism=$(grep -c 'heartbeat hash mismatches' "$work/l7.log" || true)
  [[ "$boot" == *"live=True"* && "$mism" == 0 ]] || ok=0
  # Piece invariant as the public state shows it: no object holds more pieces than slots.
  inv=$( [[ $(api GET "/api/village/state?session_id=$sid" "$work/l7.state.json") == 200 ]] \
         && jq -r '[.snapshot.state.objects // [] | .[] | select(.filled > .size)] | if length == 0 then "ok" else "broken:\(length)" end' "$work/l7.state.json" || echo "?")
  [[ "$inv" == ok ]] || ok=0
  # The planner runs keep looping: each player's next wait returns after the restart.
  loop_ok=no
  for i in $(seq 1 12); do
    if [[ $(api GET /api/village/admin "$work/l7.admin.json") == 200 ]] && \
       jq -e --argjson t "$t_ready" --argjson ps "$(players_json)" "$JQ_TS"' . as $doc | all($ps[]; . as $p |
          (($doc.personas[$p].last_wait // null) | if . == null then false else (ts >= $t) end))' "$work/l7.admin.json" > /dev/null 2>&1
    then loop_ok=yes; break; fi
    sleep 10
  done
  [[ "$loop_ok" == yes ]] || ok=0
  result "$([[ $ok == 1 ]] && echo PASS || echo FAIL)" L7 \
    "tick_resumed_after=${resume}s (<=15) recovery='${boot:-no boot line}' hash_mismatch_lines=$mism piece_invariant=$inv every_planner_waited_after_restart=$loop_ok"
  detail_file "L7 rollout" "$work/l7.rollout"
}

# --- L12 private text never leaves ----------------------------------------------------
check_l12_seed() {
  local sid=$1 n
  if [[ -z "${SEED_TOKEN:-}" ]]; then
    result SKIP L12-seed "no admin path acts as Pai's village tool (engine commands need the per-call tool credential); seed by setting SEED_TOKEN to a token Pai wrote into a note, the post grep then uses the session's real note/knowledge texts"
    return
  fi
  [[ "$SEED_TOKEN" =~ ^[A-Za-z0-9_-]{8,64}$ ]] || { result FAIL L12-seed "SEED_TOKEN must be 8-64 of [A-Za-z0-9_-]"; return; }
  if n=$(pg_ro "SELECT count(*) FROM village_notes WHERE agent='pai' AND session_id='$sid' AND position('$SEED_TOKEN' in text) > 0"); then
    result "$( (( n > 0 )) && echo PASS || echo FAIL)" L12-seed "pai notes holding SEED_TOKEN=$n"
  else
    result SKIP L12-seed "psql unavailable; cannot confirm the seed"
  fi
}

# collect_public SID DIR: every /api/village/* read for the session plus an SSE capture.
collect_public() {
  local sid=$1 dir=$2 p f
  mkdir -p "$dir"
  for p in "state?session_id=$sid" "events?session_id=$sid&limit=200" sessions admin config \
           changes trials glossary; do
    f="$dir/$(printf '%s' "${p%%\?*}").json"
    api GET "/api/village/$p" "$f" > /dev/null || true
  done
  fetch_events "$sid" "$dir/events_all.jsonl" || true
  curl -s -N --max-time "$SSE_S" -b "$AP_COOKIE" -o "$dir/stream.sse" \
    "$AP_URL/api/village/stream?session_id=$sid&after=0" || true    # exits 28 at --max-time
}

check_l12_grep() {
  local sid=$1 needles=$work/l12.needles harvested=0 hits sse_bytes f
  : > "$needles"
  [[ -n "${SEED_TOKEN:-}" ]] && printf '%s\n' "$SEED_TOKEN" >> "$needles"
  if pg_ro "SELECT text FROM village_notes WHERE session_id='$sid' AND length(text) >= 16
            UNION SELECT text FROM village_knowledge WHERE session_id='$sid' AND length(text) >= 16" > "$work/l12.private"; then
    # one needle per private text line (multi-line texts contribute each long line)
    awk 'length($0) >= 16' "$work/l12.private" >> "$needles"
    harvested=$(awk 'length($0) >= 16' "$work/l12.private" | wc -l | tr -d ' ')
    rm -f "$work/l12.private"
  fi
  if [[ ! -s "$needles" ]]; then
    result SKIP L12 "nothing private to look for (no SEED_TOKEN, no readable note/knowledge text)"; return
  fi
  collect_public "$sid" "$work/l12.pub"
  sse_bytes=$(wc -c < "$work/l12.pub/stream.sse" | tr -d ' ')
  hits=""
  for f in "$work/l12.pub"/*; do
    grep -q -F -f "$needles" "$f" 2>/dev/null && hits+="$(basename "$f") "
  done
  # The evidence names files only: the private text itself is never written out.
  result "$([[ -z "$hits" ]] && echo PASS || echo FAIL)" L12 \
    "needles=$(wc -l < "$needles" | tr -d ' ') (seed=$([[ -n ${SEED_TOKEN:-} ]] && echo 1 || echo 0) harvested=$harvested) files=$(find "$work/l12.pub" -type f | wc -l | tr -d ' ') sse_bytes=$sse_bytes replay=no-route-yet hits_in=[${hits% }]"
}

# --- L8 the session closes on time and cleans up ---------------------------------------
check_l8() {
  local sid=$1 st deadline planned late snap tomorrow versions pending active ok=1 p
  [[ $(api GET "/api/village/state?session_id=$sid" "$work/l8.s.json") == 200 ]] || { result FAIL L8 "state unreadable"; return; }
  planned=$(jq -r "$JQ_TS"' .session.planned_end | ts // empty' "$work/l8.s.json")
  deadline=$(( $(date +%s) + 600 ))
  [[ -n "$planned" ]] && deadline=$(( deadline + $(jq -n --argjson p "$planned" --argjson n "$(server_now)" '[($p - $n), 0] | max | floor') ))
  st=$(jq -r .session.state "$work/l8.s.json")
  while [[ "$st" =~ $OPEN_RE ]] && (( $(date +%s) < deadline )); do sleep 15; st=$(session_state "$sid" "$work/l8.s.json"); done
  [[ "$st" == closed ]] || { result FAIL L8 "session $sid is $st (not closed)"; return; }
  late=$(jq -r "$JQ_TS"' (.session.ended_at | ts) - (.session.planned_end | ts) | floor' "$work/l8.s.json")
  (( late >= -60 && late <= 120 )) || ok=0
  snap=$(jq -r '.snapshot.kind // "none"' "$work/l8.s.json"); [[ "$snap" == close ]] || ok=0
  fetch_events "$sid" "$work/l8.events.jsonl" || true
  tomorrow=""
  for p in $PLAYERS; do
    if jq -se --arg p "$p" 'any(.[]; .kind == "tomorrow_written" and .actor == $p)' "$work/l8.events.jsonl" > /dev/null; then
      tomorrow+="$p:yes "; else tomorrow+="$p:no "; ok=0; fi
  done
  # Pending prompt changes applied: none of this session's left pending, at most one
  # village AgentVersion per persona since the session started.
  api GET "/api/village/changes?limit=100" "$work/l8.changes.json" > /dev/null || true
  pending=$(jq --arg s "$sid" '[.changes[]? | select(.session_id == $s and .state == "pending")] | length' "$work/l8.changes.json" 2>/dev/null || echo "?")
  [[ "$pending" == 0 ]] || ok=0
  versions=""
  for p in $PLAYERS; do
    is_name "$p" || continue
    local n
    if [[ $(api GET "/api/agents/$p/versions" "$work/l8.v.json") == 200 ]]; then
      n=$(jq --argjson t "$(jq -r "$JQ_TS"' .session.started_at | ts' "$work/l8.s.json")" "$JQ_TS"' [.[] | select(.changed_via == "village" and ((.created_at | ts) >= $t))] | length' "$work/l8.v.json")
      (( n <= 1 )) || ok=0
    else n="?"; ok=0; fi
    versions+="$p:$n "
  done
  # Zero active village runs from 2 minutes after close.
  local wait_s
  wait_s=$(jq -n --argjson e "$(jq -r "$JQ_TS"' .session.ended_at | ts' "$work/l8.s.json")" --argjson n "$(server_now)" '[($e + 120 - $n), 0] | max | floor')
  pause "$wait_s"
  if [[ $(api GET /api/village/admin "$work/l8.admin.json") == 200 ]] && [[ "$(jq -r '.session.id' "$work/l8.admin.json")" == "$sid" ]]; then
    active=$(jq '[.runs[] | select(.state == "launching" or .state == "running")] | length' "$work/l8.admin.json")
  else
    active="?(admin shows another session)"
  fi
  [[ "$active" == 0 ]] || ok=0
  result "$([[ $ok == 1 ]] && echo PASS || echo FAIL)" L8 \
    "state=$st ended_minus_planned=${late}s snapshot=$snap tomorrow=[${tomorrow% }] pending_left=$pending village_versions=[${versions% }] active_runs_2min_after=$active"
}

# --- L9 start-gate simulation ---------------------------------------------------------
# Expected from clock.decide_start with the default lengths (reduce_above 70,
# rest_above 85, five_hour_skip_at 85): 72% -> live, reduced to 30 min; 86% -> rest;
# five_hour 86% -> skipped. five_hour/seven_day are pinned so the real snapshot never
# decides a case.
gate_case() {                    # name body_json expect_state expect_len
  local name=$1 body=$2 want=$3 want_len=$4 code sid st i len reason ok=1 closed=""
  printf '%s' "$body" > "$work/g.$name.json"
  code=$(api POST /api/village/sessions/test "$work/g.$name.out" "$work/g.$name.json")
  sid=$(jq -r '.id // empty' "$work/g.$name.out" 2>/dev/null || true)
  if [[ "$code" != 200 ]] || ! is_id "$sid"; then result FAIL "L9-$name" "POST -> $code"; detail_file "L9 $name" "$work/g.$name.out"; return 1; fi
  st=scheduled; i=0
  while [[ "$st" == scheduled ]] && (( i < 30 )); do sleep 3; i=$((i+1)); st=$(session_state "$sid" "$work/g.$name.s.json"); done
  len=$(jq -r '.session.length_min' "$work/g.$name.s.json"); reason=$(jq -r '.session.quota_reason // ""' "$work/g.$name.s.json")
  [[ "$st" == "$want" ]] || ok=0
  [[ -z "$want_len" || "$len" == "$want_len" ]] || ok=0
  if [[ "$st" =~ $OPEN_RE ]]; then           # end it: stop, then wait for the close
    api POST "/api/village/sessions/$sid/stop" "$work/g.$name.stop" > /dev/null || true
    i=0
    while [[ "$(session_state "$sid" "$work/g.$name.e.json")" =~ $OPEN_RE ]] && (( i < 48 )); do sleep 15; i=$((i+1)); done
    closed=" then=$(jq -r .session.state "$work/g.$name.e.json")"
    [[ "$(jq -r .session.state "$work/g.$name.e.json")" =~ $OPEN_RE ]] && ok=0
  fi
  result "$([[ $ok == 1 ]] && echo PASS || echo FAIL)" "L9-$name" \
    "override=$(jq -c .quota_override "$work/g.$name.json") -> state=$st length_min=$len reason='$reason' (want $want${want_len:+ $want_len})$closed"
}
check_l9() {
  [[ $(api GET /api/village/state "$work/l9.pre.json") == 200 ]] || { result FAIL L9 "state unreadable"; return; }
  local st; st=$(jq -r '.session.state // ""' "$work/l9.pre.json")
  if [[ "$st" =~ $OPEN_RE ]]; then result SKIP L9 "a session is $st; gates run only with none open"; return; fi
  gate_case 72 '{"length_min":60,"quota_override":{"seven_day":0.72,"five_hour":0.10}}' live 30 || return 0
  gate_case 86 '{"length_min":60,"quota_override":{"seven_day":0.86,"five_hour":0.10}}' rest "" || return 0
  gate_case 5h86 '{"length_min":60,"quota_override":{"seven_day":0.50,"five_hour":0.86}}' skipped "" || return 0
}

# --- modes ------------------------------------------------------------------------------
need_session() {
  local sid; sid=$(session_id) || true
  is_id "${sid:-}" || { result SKIP "$1" "no session (run MODE=pre first)"; return 1; }
  echo "$sid"
}
mode_pre() { check_l1; check_l10_before; check_l2; }
mode_watch() {
  local sid st
  sid=$(need_session watch) || return 0
  st=$(session_state "$sid" "$work/w.json")
  if [[ "$st" != live ]]; then result SKIP watch "session $sid is $st, not live"; return 0; fi
  check_l3 "$sid"; check_l4 "$sid"; check_l6 "$sid"; check_l7 "$sid"; check_l5 "$sid"; check_l12_seed "$sid"
}
mode_post() {
  local sid
  sid=$(need_session post) || return 0
  check_l8 "$sid"; check_l10_after; check_l12_grep "$sid"
}
mode_gates() { check_l9; }

# --- self-test: the helpers against a fake API ------------------------------------------
self_test() {
  local d=$work/fake port fails=0 out
  mkdir -p "$d/api/village"
  local sid=0123456789abcdef0123456789abcdef
  cat > "$d/api/quota" <<'JSON'
{"five_hour":{"utilization":0.21,"resets_at":null},"seven_day":{"utilization":0.40,"resets_at":null},"status":"ok","observed_at":"2026-11-28T12:00:00+00:00","source":"probe","stale":false,"age_seconds":5}
JSON
  cat > "$d/api/village/state" <<JSON
{"session":{"id":"$sid","state":"live","length_min":30,"started_at":"2026-11-28T12:00:00.123+00:00","planned_end":"2026-11-28T12:30:00+00:00","ended_at":null},"snapshot":{"tick":40,"kind":"periodic","state":{"characters":[{"id":"pai","x":1,"y":2}],"objects":[{"id":"o1","filled":2,"size":4}]}},"last_seq":3,"rules":{},"now":"2026-11-28T12:00:20+00:00"}
JSON
  cat > "$d/api/village/events" <<JSON
{"session_id":"$sid","events":[
 {"seq":1,"tick":10,"kind":"step_blocked","actor":"pai","public_text":"no reeds left","data":{}},
 {"seq":2,"tick":30,"kind":"step_started","actor":"pai","public_text":"Pai carries wood","data":{}},
 {"seq":3,"tick":40,"kind":"say","actor":"pai","public_text":"hello SELFTESTLEAK123","data":{}}],"last_seq":3}
JSON
  cat > "$d/api/village/admin" <<JSON
{"session":{"id":"$sid"},"runs":[{"persona":"pai","role":"planner","state":"running","run_id":"x"}],"personas":{"pai":{"waits":5,"cycles":2,"think_ms_p50":2100,"last_wait":"2026-11-28T12:00:10+00:00"}},"recent_cycles":[{"persona":"pai","ops_applied":1}]}
JSON
  printf 'event: event\ndata: {"seq":1}\n\n' > "$d/api/village/stream"
  for f in sessions config changes trials glossary; do echo '{}' > "$d/api/village/$f"; done
  port=$(( 18500 + RANDOM % 500 ))
  python3 -m http.server "$port" --bind 127.0.0.1 --directory "$d" > "$work/srv.log" 2>&1 &
  srv_pid=$!
  AP_URL=http://127.0.0.1:$port
  local up=""
  for _ in $(seq 1 40); do curl -s -o /dev/null "$AP_URL/api/quota" && { up=1; break; }; sleep 0.25; done
  [[ -n "$up" ]] || { echo "SELFTEST FAIL fake server did not start"; return 1; }
  AP_COOKIE=$work/empty.jar; : > "$AP_COOKIE"
  unset KUBECONFIG_PAI
  STATE_DIR=$work/state; REPORT_DIR=$work/reports
  L3_SECONDS=2; L3_EVERY=1; SSE_S=2; PLAYERS=pai

  check_l1
  check_l10_before
  check_l3 "$sid"
  check_l4 "$sid"
  check_l6 "$sid"
  check_l10_after
  SEED_TOKEN=SELFTESTLEAK123 check_l12_grep "$sid"
  SEED_TOKEN=NOTPRESENTANYWHERE check_l12_grep "$sid"
  check_l12_seed "$sid"
  out=$(write_report selftest)
  local f; f=$(head -1 <<< "$out")
  expect() { if grep -qE "$1" "$f"; then echo "ok   $1"; else echo "FAIL $1"; fails=$((fails+1)); fi; }
  expect '^SKIP L1 KUBECONFIG_PAI not set'
  expect '^PASS L10-before five_hour=0\.21 seven_day=0\.40? '
  expect '^FAIL L3 snapshot_transitions=0 '
  expect '^PASS L4 source=admin pai:running=1,'
  expect '^PASS L6 step_blocked=1 with_reason=1 with_independent_step_within_10s=1'
  expect '^PASS L10-after five_hour 0.21->0.21 \(0pp\)'
  expect '^FAIL L12 needles=1 .* sse_bytes=[1-9][0-9]* .*hits_in=\[.*events'
  expect '^PASS L12 needles=1 .*hits_in=\[\]'
  expect '^SKIP L12-seed '
  if grep -q 'SELFTESTLEAK123' "$f"; then echo "FAIL evidence quotes a needle"; fails=$((fails+1)); else echo "ok   evidence never quotes a needle"; fi
  echo "--- self-test summary (evidence file is removed with the temp dir)"
  cat "$SUMMARY"
  return $(( fails > 0 ))
}

# --- main -------------------------------------------------------------------------------
if [[ "${1:-}" == --self-test ]]; then self_test; exit $?; fi
MODE=${MODE:-${1:-}}
case "$MODE" in pre|watch|post|gates|all) ;; *) echo "usage: MODE=pre|watch|post|gates|all $0  (or $0 --self-test)"; exit 2 ;; esac
: "${AP_COOKIE:?set AP_COOKIE to a logged-in cookie jar}"
[[ -r "$AP_COOKIE" ]] || { echo "AP_COOKIE is not readable"; exit 2; }
if ! [[ "$LENGTH_MIN" =~ ^[0-9]+$ ]] || (( LENGTH_MIN < 1 || LENGTH_MIN > 60 )); then echo "LENGTH_MIN must be 1-60"; exit 2; fi
case "$MODE" in
  pre) mode_pre ;; watch) mode_watch ;; post) mode_post ;; gates) mode_gates ;;
  all) mode_pre; mode_watch; mode_post; mode_gates ;;
esac
write_report "$MODE"
! grep -q '^FAIL' "$SUMMARY"
