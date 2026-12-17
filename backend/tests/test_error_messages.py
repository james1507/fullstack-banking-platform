import ast
import re
from pathlib import Path

import pytest

APP = Path(__file__).parents[1] / "app"
LIB = next(
    (
        p
        for p in [Path(__file__).parents[2] / "frontend/src/lib", Path("/frontend-lib")]
        if (p / "vi.ts").is_file()
    ),
    None,
)


def literal_messages():
    """Customer-visible APIError messages written as plain strings in app/."""
    found = {}
    for path in APP.glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text())):
            # shortcut: f-string messages (goal, template, ticket limits) are checked by hand.
            if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "APIError":
                args = node.args[2:3] + [k.value for k in node.keywords if k.arg == "message"]
                for arg in args:
                    if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                        found[arg.value] = path.name
    return found


@pytest.mark.skipif(LIB is None, reason="frontend/src/lib is not mounted")
def test_every_api_error_message_has_a_vietnamese_translation():
    text = (LIB / "vi.ts").read_text()
    keys = {
        (m.group(1) or m.group(2)).replace("\\'", "'")
        for m in re.finditer(r"^\s+(?:'((?:[^'\\]|\\.)*)'|(\w+)):", text, re.M)
    }
    messages = literal_messages()
    assert len(messages) > 50  # the parser still sees the API's errors
    assert sorted(f"{where}: {m}" for m, where in messages.items() if m not in keys) == []
