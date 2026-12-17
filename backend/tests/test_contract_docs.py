"""Every served route is documented and every documented route is served."""

import re
from pathlib import Path

import pytest
from fastapi.routing import APIRoute

from app.main import app

DOCS = next((p for p in [Path(__file__).parents[2] / "docs", Path("/docs")] if p.is_dir()), None)
CONTRACTS = ["api-contract.md", "v2/API_CONTRACTS.md"]
PREFIX = "/api/v1"


def normalize(path):
    path = path.split("?")[0].rstrip("/")
    path = path.removeprefix(PREFIX) or "/"
    return re.sub(r"\{[^}/,]+\}", "{}", path)


def expand(path):
    """`/x/{id}/{pause,resume}` names three alternatives; `{id}` is a parameter."""
    match = re.search(r"\{([^}/]*,[^}/]*)\}", path)
    if not match:
        return [path]
    head, tail = path[: match.start()], path[match.end() :]
    return [out for word in match.group(1).split(",") for out in expand(head + word + tail)]


def documented(text):
    paths = set()
    # Prose form: `PUT /categories/{id}/budget` or `GET /x?y=1`.
    for token in re.findall(r"`(?:GET|POST|PUT|PATCH|DELETE)(?:/[A-Z]+)* (/[^`\s]*)`", text):
        paths.update(normalize(p) for p in expand(token))
    for line in text.splitlines():
        cells = line.split("|")
        if len(cells) < 4 or not re.fullmatch(r"\s*[A-Z/]+\s*", cells[1]):
            continue
        for token in re.findall(r"/[A-Za-z0-9_{},./?=&-]*", cells[2]):
            paths.update(normalize(p) for p in expand(token.rstrip(",.")))
    return paths


def served():
    return {
        normalize(route.path)
        for route in app.routes
        if isinstance(route, APIRoute) and route.path.startswith(PREFIX)
    } | {normalize(r.path) for r in app.routes if isinstance(r, APIRoute) and "health" in r.path}


def test_expand_and_normalize():
    assert expand("/s/{id}/{pause,resume}") == ["/s/{id}/pause", "/s/{id}/resume"]
    assert normalize("/api/v1/s/{schedule_id}?x=1") == "/s/{}"
    assert documented("| GET/POST | `/a/{id}`, `/b` | x |\n| Method | Path | y |") == {
        "/a/{}",
        "/b",
    }
    assert documented("Use `PUT /c/{id}/budget?x=1`; `DELETE` removes it.") == {"/c/{}/budget"}
    assert matches("/s/{}/pause", "/s/{}/{}") and not matches("/s/{}", "/s/{}/{}")


def matches(doc, route):
    """A served `{param}` segment accepts any documented value, e.g. `pause` for `{action}`."""
    a, b = doc.split("/"), route.split("/")
    return len(a) == len(b) and all(x == y or y == "{}" for x, y in zip(a, b, strict=True))


@pytest.mark.skipif(DOCS is None, reason="docs/ is not mounted")
def test_contract_docs_match_routes():
    docs = set().union(*(documented((DOCS / name).read_text()) for name in CONTRACTS))
    routes = served()
    undocumented = [r for r in routes if not any(matches(d, r) for d in docs)]
    stale = [d for d in docs if not any(matches(d, r) for r in routes)]
    assert sorted(undocumented) == [], "served but undocumented"
    assert sorted(stale) == [], "documented but not served"


@pytest.mark.skipif(DOCS is None, reason="docs/ is not mounted")
def test_runbook_names_real_tests():
    """Each incident row points at a pytest node that exists, so the evidence cannot rot."""
    tests = Path(__file__).parent
    text = (DOCS / "v2/INCIDENT_RUNBOOKS.md").read_text()
    nodes = re.findall(r"tests/(test_\w+\.py)::(test_\w+)", text)
    assert len(nodes) >= 10
    missing = [
        f"{file}::{name}"
        for file, name in nodes
        if not (tests / file).is_file()
        or not re.search(rf"^def {name}\(", (tests / file).read_text(), re.M)
    ]
    assert missing == []
