#!/usr/bin/env python3
"""Verify the newrelic-api-key secret by asking NerdGraph which accounts the key
can see. Runs in a sandboxed subprocess with only this secret's keys in the
environment. Exit 0 = valid; stdout is the detail line. NerdGraph can return
HTTP 200 for a failure, so the GraphQL envelope is checked too."""
import json
import os
import sys
import urllib.error
import urllib.request


def main() -> int:
    key = os.environ.get("NEW_RELIC_API_KEY", "").strip()
    if not key:
        print("NEW_RELIC_API_KEY is empty")
        return 1
    if not key.startswith("NRAK-"):
        print("not a user key — it must start with NRAK- (license keys can't query)")
        return 1
    req = urllib.request.Request(
        "https://api.newrelic.com/graphql", method="POST",
        data=json.dumps({"query": "{ actor { accounts { id } } }"}).encode(),
        headers={"API-Key": key, "Content-Type": "application/json",
                 "User-Agent": "agent-platform"})
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            payload = json.load(r)
    except urllib.error.HTTPError as e:
        print(f"new relic {e.code}: {e.reason}")
        return 1
    except urllib.error.URLError as e:
        print(f"unreachable: {e.reason}")
        return 1
    if payload.get("errors"):
        print(f"rejected: {str(payload['errors'][0].get('message', 'unknown error'))[:120]}")
        return 1
    accounts = ((payload.get("data") or {}).get("actor") or {}).get("accounts") or []
    if not accounts:
        print("the key works but can see no accounts")
        return 1
    print(f"ok — key can read {len(accounts)} account(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
