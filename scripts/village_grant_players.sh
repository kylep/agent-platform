#!/usr/bin/env bash
# GEN-11 T5: grant the village tool to the players (default kai and olu).
#
# For each agent: GET its whole definition, add mcp__platform__village to
# platform_tools if missing, PUT the whole definition back (PUT /api/agents/{name}
# replaces the definition, so every AgentDefIn field is sent as it was). An agent
# that already holds the tool is left alone, so the script is safe to re-run.
#
#   AP_COOKIE=/path/admin.jar bash scripts/village_grant_players.sh          # an admin cookie jar
#   EXPORTS_FILE=~/gh/agent-platform/exports.sh bash scripts/village_grant_players.sh   # logs in
#   KUBECONFIG_PAI=/path/pai.kubeconfig ...  # no AP_URL: port-forwards svc/agent-platform-api
#                                            # on PF_PORT (18090; refused if already in use)
#   DRY_RUN=1 ...                            # show the new tool list, write nothing
#
# Env: AP_URL (default http://pai:8090 unless KUBECONFIG_PAI is set), AP_COOKIE
# (cookie jar from POST /api/login) or AGENT_PLATFORM_ADMIN / EXPORTS_FILE to log
# in, AGENTS (space-separated, default "kai olu").
set -euo pipefail
TOOL=mcp__platform__village
AGENTS=${AGENTS:-"kai olu"}
work=$(mktemp -d)
pf_pid=""
cleanup() { [[ -n "$pf_pid" ]] && kill "$pf_pid" 2>/dev/null; rm -rf "$work"; }
trap cleanup EXIT

if [[ -z "${AP_URL:-}" && -n "${KUBECONFIG_PAI:-}" ]]; then
  PF_PORT=${PF_PORT:-18090}
  # Fail closed: if something already answers on the port, the password would
  # go to whatever that is, not to the platform.
  if nc -z 127.0.0.1 "$PF_PORT" 2>/dev/null; then
    echo "FAIL port $PF_PORT is already in use; set PF_PORT to a free one"; exit 1
  fi
  kubectl --kubeconfig "$KUBECONFIG_PAI" -n agent-platform port-forward svc/agent-platform-api \
    "$PF_PORT:8000" > "$work/pf.log" 2>&1 &
  pf_pid=$!
  AP_URL=http://127.0.0.1:$PF_PORT
  up=""
  for _ in $(seq 1 30); do
    kill -0 "$pf_pid" 2>/dev/null || break
    if curl -s -o /dev/null "$AP_URL/"; then up=1; break; fi   # any HTTP answer: the forward is up
    sleep 0.5
  done
  [[ -n "$up" ]] || { echo "FAIL port-forward did not come up"; exit 1; }
fi
AP_URL=${AP_URL:-http://pai:8090}

jar=${AP_COOKIE:-}
if [[ -z "$jar" ]]; then
  if [[ -z "${AGENT_PLATFORM_ADMIN:-}" && -n "${EXPORTS_FILE:-}" ]]; then
    # Read the one variable; never execute the file.
    line=$(grep -E '^(export[[:space:]]+)?AGENT_PLATFORM_ADMIN=' "$EXPORTS_FILE" | tail -n 1 || true)
    AGENT_PLATFORM_ADMIN=${line#*=}
    AGENT_PLATFORM_ADMIN=${AGENT_PLATFORM_ADMIN%\"}; AGENT_PLATFORM_ADMIN=${AGENT_PLATFORM_ADMIN#\"}
    AGENT_PLATFORM_ADMIN=${AGENT_PLATFORM_ADMIN%\'}; AGENT_PLATFORM_ADMIN=${AGENT_PLATFORM_ADMIN#\'}
  fi
  : "${AGENT_PLATFORM_ADMIN:?set AP_COOKIE, or AGENT_PLATFORM_ADMIN / EXPORTS_FILE to log in}"
  jar="$work/admin.jar"
  jq -n --arg p "$AGENT_PLATFORM_ADMIN" '{principal:"admin",password:$p}' > "$work/login.json"
  code=$(curl -s -o /dev/null -w '%{http_code}' -c "$jar" -H 'content-type: application/json' \
    --data-binary @"$work/login.json" "$AP_URL/api/login")
  [[ "$code" == 200 ]] || { echo "FAIL login ($code)"; exit 1; }
fi
[[ -r "$jar" ]] || { echo "FAIL cookie jar $jar is not readable"; exit 1; }

# The AgentDefIn fields (api/schemas.py; extra=forbid): GET returns more.
FIELDS='["prompt","description","agent_type","runtime","model","backup_runtime","backup_model",
"role","system","responds_to_all","can_invoke","accept_scheduled_tasks","concurrency",
"timeout_seconds","result_topic","transcript_retention_days","harness_tools","platform_tools",
"external_observer","discord_identity_id","skills","secrets","entrypoints","enabled",
"push_path_globs","may_delete_tests","quota_5h_max_pct","quota_7d_max_pct"]'

fails=0
for agent in $AGENTS; do
  got="$work/$agent.get.json"
  code=$(curl -s -o "$got" -w '%{http_code}' -b "$jar" "$AP_URL/api/agents/$agent")
  if [[ "$code" != 200 ]]; then echo "FAIL $agent: GET $code"; fails=$((fails+1)); continue; fi
  if jq -e --arg t "$TOOL" '.platform_tools | index($t)' "$got" > /dev/null; then
    echo "OK $agent already holds $TOOL"; continue
  fi
  put="$work/$agent.put.json"
  jq --arg t "$TOOL" --argjson keep "$FIELDS" \
    'with_entries(select(.key as $k | $keep | index($k))) | .platform_tools += [$t]' "$got" > "$put"
  if [[ -n "${DRY_RUN:-}" ]]; then
    echo "DRY $agent platform_tools -> $(jq -c .platform_tools "$put")"; continue
  fi
  out="$work/$agent.out.json"
  code=$(curl -s -o "$out" -w '%{http_code}' -b "$jar" -X PUT -H 'content-type: application/json' \
    --data-binary @"$put" "$AP_URL/api/agents/$agent")
  if [[ "$code" == 200 ]] && jq -e --arg t "$TOOL" '.platform_tools | index($t)' "$out" > /dev/null; then
    echo "GRANTED $agent $TOOL"
  else
    echo "FAIL $agent: PUT $code"; fails=$((fails+1))
  fi
done
exit $((fails > 0))
