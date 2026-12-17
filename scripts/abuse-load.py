#!/usr/bin/env python3
"""Load test driven by the threat model: does abuse degrade honest users or break invariants?

1. Read flood (resource exhaustion): 8 threads signed in as Bob hammer the widest
   search page, a one-year statement and the monthly report while Alice runs the
   measure-latency workload. Alice's p95 must stay within the same 500 ms budget and
   no request may fail with a 5xx.
2. Replay storm (double spend): 20 concurrent identical transfers with one
   idempotency key must create one transfer and move the money once.
3. Password-guessing flood (runs last; it exhausts the sign-in limit for a minute):
   150 concurrent wrong passwords must get only 401 or 429, at least one 429, and
   no more 401s than the limit allows.
Writes real (fictional) transfers: run it only against a disposable stack
(scripts/test-e2e.sh does). Standard library only.
Usage: abuse-load.py BASE_URL [LOGIN_LIMIT]
"""

import importlib.util
import json
import pathlib
import sys
import threading
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

spec = importlib.util.spec_from_file_location(
    "latency", pathlib.Path(__file__).with_name("measure-latency.py")
)
latency = importlib.util.module_from_spec(spec)
spec.loader.exec_module(latency)

BASE = latency.BASE
LOGIN_LIMIT = int(sys.argv[2]) if len(sys.argv) > 2 else 100
ATTACKERS, HONEST_ROUNDS = 8, 15


def request(method, path, token=None, body=None, headers=None):
    """Like latency.call, but returns status and JSON body instead of raising on 4xx/5xx."""
    req = urllib.request.Request(
        BASE + "/api/v1" + path,
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={
            "Origin": BASE,
            "Content-Type": "application/json",
            **({"Authorization": "Bearer " + token} if token else {}),
            **(headers or {}),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            return response.status, json.loads(response.read() or b"null")
    except urllib.error.HTTPError as error:
        return error.code, None


def sign_in(email):
    status, body = request("POST", "/auth/login", body={"email": email, "password": "DemoPass123!"})
    assert status == 200, f"sign-in as {email} returned {status}"
    return body["access_token"]


def read_flood():
    alice, bob = sign_in("alice@example.test"), sign_in("bob@example.test")
    today = date.today()
    month = datetime.now(timezone.utc).strftime("%Y-%m")
    heavy = [
        "/transfers/search?page_size=50&reference=a",
        f"/accounts/{latency.BOB}/statement/summary"
        f"?date_from={today - timedelta(days=365)}&date_to={today}",
        "/analytics/monthly?month=" + month,
    ]
    done = threading.Event()
    statuses = {}
    lock = threading.Lock()

    def attacker(index):
        n = index
        while not done.is_set():
            status, _ = request("GET", heavy[n % len(heavy)], bob)
            n += 1
            with lock:
                statuses[status] = statuses.get(status, 0) + 1

    latency.ROUNDS = HONEST_ROUNDS
    with ThreadPoolExecutor(ATTACKERS) as pool:
        for index in range(ATTACKERS):
            pool.submit(attacker, index)
        try:
            timings = latency.client(alice)
        finally:
            done.set()
    print(f"Read flood: {ATTACKERS} attackers sent {sum(statuses.values())} requests {statuses}")
    print(f"{'honest endpoint':26} {'n':>4} {'p50 ms':>8} {'p95 ms':>8} {'max ms':>8}")
    over = []
    for name, values in timings.items():
        p50, p95 = latency.percentile(values, 0.5), latency.percentile(values, 0.95)
        print(f"{name:26} {len(values):4} {p50:8.1f} {p95:8.1f} {max(values):8.1f}")
        if p95 > latency.BUDGET_P95_MS:
            over.append(f"{name} p95 {p95:.0f} ms")
    failures = [f"{count} x {status}" for status, count in statuses.items() if status >= 500]
    assert not failures, "attack traffic caused server errors: " + ", ".join(failures)
    assert not over, "honest latency budget exceeded under attack: " + "; ".join(over)


def balance(token, account):
    status, body = request("GET", f"/accounts/{account}", token)
    assert status == 200, f"account read returned {status}"
    return body["balance_vnd"]


def replay_storm():
    alice = sign_in("alice@example.test")
    before = balance(alice, latency.ALICE)
    body = {
        "source_account_id": latency.ALICE,
        "destination_account_id": latency.BOB,
        "amount_vnd": 7,
    }
    key = {"Idempotency-Key": "replay-storm-" + uuid.uuid4().hex}
    with ThreadPoolExecutor(20) as pool:
        results = list(
            pool.map(lambda _: request("POST", "/transfers", alice, body, key), range(20))
        )
    codes = sorted({status for status, _ in results})
    ids = {result["id"] for status, result in results if status < 300}
    moved = before - balance(alice, latency.ALICE)
    print(
        f"Replay storm: 20 identical requests -> statuses {codes}, {len(ids)} transfer id(s), {moved} VND moved"
    )
    assert all(status < 300 or status == 409 for status, _ in results), (
        f"unexpected statuses {codes}"
    )
    assert len(ids) == 1, f"expected one transfer, got {len(ids)}"
    assert moved == 7, f"expected 7 VND moved once, moved {moved}"


def guessing_flood():
    wrong = {"email": "alice@example.test", "password": "not-the-password"}
    with ThreadPoolExecutor(30) as pool:
        codes = list(pool.map(lambda _: request("POST", "/auth/login", body=wrong)[0], range(150)))
    counts = {code: codes.count(code) for code in sorted(set(codes))}
    print(f"Guessing flood: 150 wrong passwords -> {counts} (limit {LOGIN_LIMIT}/min)")
    assert set(counts) <= {401, 429}, f"unexpected statuses {counts}"
    assert counts.get(429, 0) > 0, "no request was throttled"
    assert counts.get(401, 0) <= LOGIN_LIMIT, "more guesses checked than the limit allows"


if __name__ == "__main__":
    read_flood()
    replay_storm()
    guessing_flood()
