"""Load the plugin against the vendored Hermes v0.21.6 runtime (gateway / agent ContextVars)."""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import time
from pathlib import Path

import pytest

PLUGIN_DIR = Path(__file__).resolve().parents[1]
RUNTIME_DIR = Path(__file__).resolve().parent / "hermes_runtime"


def hermes_source_root(env=None):
    """Where a Hermes checkout lives, or None: $HERMES_AGENT_SOURCE, then <HERMES_HOME or ~/.hermes>/hermes-agent."""
    env = os.environ if env is None else env
    home = Path(env.get("HERMES_HOME") or Path.home() / ".hermes")
    for cand in (env.get("HERMES_AGENT_SOURCE"), home / "hermes-agent"):
        if cand and (Path(cand) / "hermes_cli").is_dir():
            return Path(cand)
    return None


def use_hermes_source_root(env=None, importable=None):
    """Make `hermes_cli` importable when the interpreter is a Hermes venv that does not
    have the checkout on its path (otherwise needs PYTHONPATH). Appends, so the vendored
    runtime under tests/hermes_runtime still wins. Returns the path added, else None."""
    if importable is None:
        importable = importlib.util.find_spec("hermes_cli") is not None
    if importable:
        return None
    root = hermes_source_root(env)
    if root is None:
        return None
    sys.path.append(str(root))
    return str(root)


_ADDED_SOURCE_ROOT = use_hermes_source_root()


def pytest_report_header(config):
    if _ADDED_SOURCE_ROOT:
        return f"tastecheck: Hermes source root added to sys.path: {_ADDED_SOURCE_ROOT}"
    if importlib.util.find_spec("hermes_cli") is None:
        return ("tastecheck: Hermes is not importable (no hermes_cli, no HERMES_AGENT_SOURCE, "
                "no <HERMES_HOME>/hermes-agent); real-runtime dispatch tests will skip")


class FakeCtx:
    def __init__(self, config=None):
        self.config = dict(config or {})
        self.hooks = []
        self.commands = []
        self.tools = []
        self.skills = []

    def get_config(self, key, default=None):
        return self.config.get(key, default)

    def register_hook(self, name, callback):
        self.hooks.append((name, callback))

    def register_command(self, name, handler=None, **_):
        self.commands.append(name)

    def register_tool(self, name=None, **_):
        self.tools.append(name)

    def register_skill(self, name, path):
        self.skills.append(name)


@pytest.fixture
def hermes_home(tmp_path, monkeypatch):
    home = tmp_path / "hermes-home"
    home.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(home))
    for var in ("HERMES_PLATFORM", "HERMES_SESSION_PLATFORM", "HERMES_SESSION_SOURCE", "TERMINAL_CWD"):
        monkeypatch.delenv(var, raising=False)
    return home


@pytest.fixture
def runtime(monkeypatch):
    """Real Hermes session_context / runtime_cwd modules, reset per test."""
    monkeypatch.syspath_prepend(str(RUNTIME_DIR))
    for name in list(sys.modules):
        if name in {"gateway", "agent"} or name.startswith(("gateway.", "agent.")):
            monkeypatch.delitem(sys.modules, name)
    from gateway import session_context

    session_context.reset_session_vars()
    yield session_context
    session_context.reset_session_vars()


@pytest.fixture
def ws(tmp_path):
    """The session workspace (agent cwd) every plugin test runs in."""
    d = tmp_path / "ws"
    d.mkdir(exist_ok=True)
    return d


@pytest.fixture
def plugin(hermes_home, runtime, ws, monkeypatch):
    monkeypatch.setenv("TERMINAL_CWD", str(ws))
    monkeypatch.delenv("HERMES_KANBAN_TASK", raising=False)
    name = "tastecheck_hermes_plugin"
    sys.modules.pop(name, None)
    spec = importlib.util.spec_from_file_location(name, PLUGIN_DIR / "__init__.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    mod._ctx = FakeCtx()
    yield mod
    sys.modules.pop(name, None)


@pytest.fixture
def fake_cli(plugin, tmp_path):
    """Point tastecheck_command at a python stand-in script; returns a writer."""

    def make(body: str, **config):
        script = tmp_path / f"fake_cli_{len(list(tmp_path.glob('fake_cli_*')))}.py"
        script.write_text("import json, os, sys, time, subprocess\n" + EVIDENCE_HELPER + body, encoding="utf-8")
        plugin._ctx = FakeCtx({"tastecheck_command": f"{sys.executable} {script}", **config})
        return script

    return make


# Every fake CLI gets ``evidence(target, verdict="SHIP", reasons=None, probes=None)``:
# a document in the CLI's closed evidence schema (all 13 named probe rows), also
# written to the run's out dir as evidence.json the way cdp-qa.mjs does.
EVIDENCE_HELPER = """
PROBE_ROWS = [("coldLoad", True), ("consoleCold", True), ("keyboard", True), ("reflow320", True),
              ("zoom400", True), ("tapTargets", True), ("contrast", True), ("reducedMotion", False),
              ("themeVariants", False), ("resources", True), ("leaks", True), ("templateSlop", True),
              ("shadowIframes", False)]
def evidence(target, verdict="SHIP", reasons=None, probes=None, write=True):
    rows = {n: {"status": "pass", "evidence": "ok"} for n, _ in PROBE_ROWS}
    rows.update(probes or {})
    if reasons is None:
        reasons = [] if verdict == "SHIP" else ["x failed"]
    ev = {"verdict": verdict, "holdReasons": reasons, "target": target, "probes": rows}
    if write and len(sys.argv) > 3 and os.path.isdir(sys.argv[3]):
        with open(os.path.join(sys.argv[3], "evidence.json"), "w") as f:
            json.dump(ev, f)
    return ev
"""

# A stand-in CLI that behaves like the real one over HTTP: fetches the target (and the
# href/src references in it) from the loopback server, then prints evidence for it.
FETCHING_CLI = """
import re, urllib.parse, urllib.request
tgt, out = sys.argv[2], sys.argv[3]
VERDICT = os.environ.get("FAKE_VERDICT", "{verdict}")
op = urllib.request.build_opener(urllib.request.ProxyHandler({{}}))
if tgt.startswith("http://127.0.0.1"):
    html = op.open(tgt, timeout=10).read().decode("utf-8", "replace")
    for ref in re.findall(r'(?:href|src)="([^"]+)"', html):
        try:
            op.open(urllib.parse.urljoin(tgt, ref), timeout=10).read()
        except Exception:
            pass
{extra}
print(json.dumps(evidence(tgt, VERDICT)))
sys.exit(0 if VERDICT == "SHIP" else 1)
"""


def fetching_cli(verdict="SHIP", extra=""):
    return FETCHING_CLI.format(verdict=verdict, extra=extra)


def put_entry(plugin, target, verdict="SHIP", age=0, source="tool", **extra):
    """A ledger entry written by the REAL recorder (signed, workspace + sha256 binding),
    then patched and RE-SIGNED the way only the plugin itself can."""
    plugin.record_verdict(str(target), {"outcome": verdict}, source=source)
    ledger = json.loads(plugin._ledger_path().read_text(encoding="utf-8"))
    e = ledger[-1]
    e.pop("sig", None)
    e.update(extra)
    if age:
        e["ts"] = int(time.time()) - age
        e["started_at"] = e["ts"]
    plugin._sign_entry(e)
    plugin._save_json(plugin._ledger_path(), ledger)
    return e


def page(ws, rel="index.html", body="<html><body>hi</body></html>"):
    p = ws / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(body, encoding="utf-8")
    return p
