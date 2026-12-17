#!/usr/bin/env python3
"""Measure API latency under a small declared workload and fail above the p95 budget.

Workload: 4 concurrent clients x 25 rounds; each round reads the dashboard summary,
accounts, a history page and the monthly report, then posts a 1 VND transfer with a
fresh idempotency key. Writes real transfers, so run it only against a disposable
stack (scripts/test-e2e.sh does). Standard library only.
Usage: measure-latency.py BASE_URL
"""

import json
import sys
import time
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

BUDGET_P95_MS = 500
CLIENTS, ROUNDS = 4, 25
ALICE = "00000000-0000-4000-8000-000000000001"
BOB = "00000000-0000-4000-8000-000000000002"
BASE = sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "http://localhost:5174"


def call(method, path, token=None, body=None, headers=None):
    request = urllib.request.Request(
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
    started = time.perf_counter()
    with urllib.request.urlopen(request, timeout=10) as response:
        response.read()
        status = response.status
    return status, (time.perf_counter() - started) * 1000


def login():
    request = urllib.request.Request(
        BASE + "/api/v1/auth/login",
        method="POST",
        data=json.dumps({"email": "alice@example.test", "password": "DemoPass123!"}).encode(),
        headers={"Origin": BASE, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)["access_token"]


def percentile(values, share):
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(share * len(ordered)))]


def client(token):
    month = datetime.now(timezone.utc).strftime("%Y-%m")
    timings = {}
    for _ in range(ROUNDS):
        steps = [
            ("GET /dashboard/summary", "GET", "/dashboard/summary", None, None),
            ("GET /accounts", "GET", "/accounts", None, None),
            ("GET /transfers", "GET", "/transfers?page=1&page_size=20", None, None),
            ("GET /analytics/monthly", "GET", "/analytics/monthly?month=" + month, None, None),
            (
                "POST /transfers",
                "POST",
                "/transfers",
                {"source_account_id": ALICE, "destination_account_id": BOB, "amount_vnd": 1},
                {"Idempotency-Key": "latency-" + uuid.uuid4().hex},
            ),
        ]
        for name, method, path, body, headers in steps:
            status, ms = call(method, path, token, body, headers)
            if status >= 400:
                raise SystemExit(f"{name} returned {status}")
            timings.setdefault(name, []).append(ms)
    return timings


def main():
    token = login()
    call("GET", "/accounts", token)  # warm-up: first request pays connection setup
    with ThreadPoolExecutor(CLIENTS) as pool:
        results = list(pool.map(client, [token] * CLIENTS))
    over = []
    print(f"{CLIENTS} clients x {ROUNDS} rounds against {BASE}; budget p95 < {BUDGET_P95_MS} ms")
    print(f"{'endpoint':26} {'n':>4} {'p50 ms':>8} {'p95 ms':>8} {'max ms':>8}")
    for name in results[0]:
        values = [ms for result in results for ms in result[name]]
        p50, p95 = percentile(values, 0.5), percentile(values, 0.95)
        print(f"{name:26} {len(values):4} {p50:8.1f} {p95:8.1f} {max(values):8.1f}")
        if p95 > BUDGET_P95_MS:
            over.append(f"{name} p95 {p95:.0f} ms")
    if over:
        raise SystemExit("Latency budget exceeded: " + "; ".join(over))


if __name__ == "__main__":
    main()
