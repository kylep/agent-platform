"""new_relic tool: read-only New Relic queries over NerdGraph (GraphQL).

The API key is a user key, which can also write. What keeps this tool read-only
is that every GraphQL document below is a constant query: the model supplies
variables, never GraphQL. NRQL itself has no write statements. Don't add a raw
GraphQL action here.

NerdGraph answers HTTP 200 for most failures, with the reason in `errors`.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

URL = "https://api.newrelic.com/graphql"
# Under the executor's 256 KiB cap, and small enough for a model to read.
MAX_BYTES = 100_000
SINCE = re.compile(r"^\d{1,4} (second|minute|hour|day|week|month)s? ago$", re.I)
EVENT_TYPE = re.compile(r"^[A-Za-z_][A-Za-z0-9_:.]{0,254}$")


def fail(message: str):
    print(message, file=sys.stderr)
    raise SystemExit(2)


def gql(query: str, variables: dict | None = None) -> dict:
    key = os.environ.get("NEW_RELIC_API_KEY", "").strip()
    if not key:
        fail("newrelic-api-key secret is not configured")
    req = urllib.request.Request(
        URL, data=json.dumps({"query": query, "variables": variables or {}}).encode(),
        headers={"API-Key": key, "Content-Type": "application/json",
                 "User-Agent": "agent-platform"},
        method="POST")
    try:
        with urllib.request.urlopen(req, timeout=50) as r:
            payload = json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        fail(f"New Relic HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:500]}")
    except (urllib.error.URLError, TimeoutError) as e:
        fail(f"New Relic unreachable: {getattr(e, 'reason', e)}")
    if payload.get("errors"):
        fail("New Relic error: " + "; ".join(
            str(e.get("message")) for e in payload["errors"])[:1000])
    return payload.get("data") or {}


def account_id() -> int:
    """The one real account. New Relic also shows the org's storage account."""
    actor = gql("{ actor { accounts { id } organization { storageAccountId } } }")["actor"]
    storage = (actor.get("organization") or {}).get("storageAccountId")
    ids = [a["id"] for a in actor.get("accounts") or [] if a["id"] != storage]
    if len(ids) != 1:
        fail(f"expected exactly one New Relic account for this key, found {ids}")
    return ids[0]


def quote(value: str) -> str:
    return "'" + value.replace("\\", "\\\\").replace("'", "\\'") + "'"


def since(args: dict, default: str) -> str:
    value = (args.get("since") or default).strip()
    if not SINCE.match(value):
        fail(f"since must look like '3 hours ago', got {value!r}")
    return value


def need(args: dict, key: str) -> str:
    value = (args.get(key) or "").strip()
    if not value:
        fail(f"{args['action']} needs {key}")
    return value


def limit(args: dict) -> int:
    return max(1, min(int(args.get("limit") or 50), 500))


def iso(ms):
    if ms is None:
        return None
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ms / 1000))


def fit(rows: list) -> dict:
    """Rows from the front until the size budget is spent."""
    kept, used = [], 0
    for row in rows:
        used += len(json.dumps(row).encode()) + 2
        if used > MAX_BYTES:
            break
        kept.append(row)
    out = {"count": len(kept), "rows": kept}
    if len(kept) < len(rows):
        out.update(truncated=True, total_rows=len(rows))
    return out


def nrql(query: str) -> list[dict]:
    data = gql("""query($account: Int!, $nrql: Nrql!) {
        actor { account(id: $account) { nrql(query: $nrql, timeout: 45) { results } } } }""",
        {"account": account_id(), "nrql": query})
    return data["actor"]["account"]["nrql"]["results"] or []


def logs_query(args: dict) -> str:
    where = []
    if args.get("contains"):
        where.append(f"message LIKE {quote('%' + args['contains'] + '%')}")
    if args.get("level"):
        levels = [v.strip() for v in args["level"].split(",") if v.strip()]
        where.append(f"level IN ({', '.join(quote(v) for v in levels)})")
    if args.get("hostname"):
        where.append(f"hostname = {quote(args['hostname'])}")
    if args.get("unit"):
        where.append(f"systemd_unit = {quote(args['unit'])}")
    clause = f" WHERE {' AND '.join(where)}" if where else ""
    return (f"SELECT timestamp, level, hostname, systemd_unit, syslog_identifier, message "
            f"FROM Log{clause} SINCE {since(args, '1 hour ago')} LIMIT {limit(args)}")


def act_logs(args: dict) -> dict:
    rows = nrql(logs_query(args))
    return fit([{**{k: v for k, v in r.items() if v is not None},
                 "timestamp": iso(r.get("timestamp"))} for r in rows])


def act_nrql(args: dict) -> dict:
    return fit(nrql(need(args, "query")))


def act_event_types(args: dict) -> dict:
    rows = nrql(f"SHOW EVENT TYPES SINCE {since(args, '1 day ago')}")
    return {"event_types": [r["eventType"] for r in rows]}


def act_attributes(args: dict) -> dict:
    event_type = need(args, "event_type")
    if not EVENT_TYPE.match(event_type):
        fail(f"not an event type: {event_type!r}")
    rows = nrql(f"SELECT keyset() FROM `{event_type}` SINCE {since(args, '1 day ago')}")
    found: dict[str, set] = {}
    for r in rows:
        found.setdefault(r["key"], set()).add(r["type"])
    return {"event_type": event_type,
            "attributes": {k: "|".join(sorted(v)) for k, v in sorted(found.items())}}


def act_entities(args: dict) -> dict:
    clauses = []
    if args.get("name"):
        clauses.append(f"name LIKE {quote(args['name'])}")
    if args.get("domain"):
        clauses.append(f"domain = {quote(args['domain'].upper())}")
    search = " AND ".join(clauses) or "id IS NOT NULL"
    found, cursor, most = [], None, limit(args)
    while len(found) < most:
        page = gql("""query($q: String!, $cursor: String) { actor { entitySearch(query: $q) {
            results(cursor: $cursor) { nextCursor entities {
              guid name domain type reporting alertSeverity } } } } }""",
            {"q": search, "cursor": cursor})["actor"]["entitySearch"]["results"]
        found += page["entities"] or []
        cursor = page["nextCursor"]
        if not cursor:
            break
    out = fit(found[:most])
    if cursor or len(found) > most:
        out["truncated"] = True
    return out


def act_entity(args: dict) -> dict:
    guid = need(args, "guid")
    entity = gql("""query($guid: EntityGuid!) { actor { entity(guid: $guid) {
        guid name domain type reporting alertSeverity permalink tags { key values }
        recentAlertViolations(count: 5) { label level openedAt closedAt }
        goldenMetrics { metrics { title unit query } } } } }""",
        {"guid": guid})["actor"]["entity"]
    if not entity:
        fail(f"no entity {guid}")
    for v in entity.get("recentAlertViolations") or []:
        v["openedAt"], v["closedAt"] = iso(v["openedAt"]), iso(v["closedAt"])
    return entity


def act_issues(args: dict) -> dict:
    states = {"open": ["CREATED", "ACTIVATED"], "closed": ["CLOSED"], "all": None}[
        args.get("state") or "open"]
    now = int(time.time() * 1000)
    hours = max(1, min(int(args.get("hours") or 72), 720))
    variables = {"account": account_id(),
                 # An explicit null filter field can match nothing; leave it out.
                 "filter": {"states": states} if states else {},
                 "window": {"startTime": now - hours * 3_600_000, "endTime": now}}
    found, cursor, most = [], None, limit(args)
    while len(found) < most:
        page = gql("""query($account: Int!, $cursor: String, $filter: AiIssuesFilterIssues,
                            $window: TimeWindowInput) {
            actor { account(id: $account) { aiIssues {
              issues(cursor: $cursor, filter: $filter, timeWindow: $window) { nextCursor issues {
                issueId title priority state createdAt closedAt acknowledgedAt
                entityNames policyName conditionName totalIncidents } } } } } }""",
            {**variables, "cursor": cursor})["actor"]["account"]["aiIssues"]["issues"]
        found += page["issues"]
        cursor = page["nextCursor"]
        if not cursor:
            break
    for i in found:
        for key in ("createdAt", "closedAt", "acknowledgedAt"):
            i[key] = iso(i[key])
    out = fit(found[:most])
    if cursor or len(found) > most:
        out["truncated"] = True
    return out


def act_conditions(args: dict) -> dict:
    account, found, cursor = account_id(), [], None
    while True:
        page = gql("""query($account: Int!, $cursor: String) {
            actor { account(id: $account) { alerts { nrqlConditionsSearch(cursor: $cursor) {
              nextCursor nrqlConditions { id name type enabled policyId nrql { query }
                terms { priority operator threshold thresholdDuration thresholdOccurrences }
              } } } } } }""",
            {"account": account, "cursor": cursor}
        )["actor"]["account"]["alerts"]["nrqlConditionsSearch"]
        found += page["nrqlConditions"]
        cursor = page["nextCursor"]
        if not cursor:
            return fit(found)


ACTIONS = {
    "logs": act_logs, "nrql": act_nrql, "event_types": act_event_types,
    "attributes": act_attributes, "entities": act_entities, "entity": act_entity,
    "issues": act_issues, "conditions": act_conditions,
}


def act(args: dict) -> dict:
    handler = ACTIONS.get(args.get("action"))
    if not handler:
        fail(f"unknown action {args.get('action')!r}")
    return handler(args)


def main() -> int:
    print(json.dumps(act(json.load(sys.stdin))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
