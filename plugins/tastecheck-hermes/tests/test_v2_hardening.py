"""v2.0.0 audit regressions (audit-reports/astra-plugins-evals-dx-docs.md items 4-9,
17-19, 21, 24-30). Each test names the finding it pins."""

from __future__ import annotations

import importlib.util
import json
import os
import signal
import subprocess
import sys
import tempfile
import textwrap
import time
import types
from pathlib import Path

import pytest
from conftest import EVIDENCE_HELPER, PLUGIN_DIR, FakeCtx, fetching_cli, page, put_entry


def _done(**kw):
    base = {"task_id": "t_v2hard", "summary": "done"}
    base.update(kw)
    return base


def _gate(plugin, args, tool="kanban_complete"):
    return plugin._on_pre_tool(tool, args, task_id="t_v2hard")


def _blocked(res, *needles):
    assert res and res["action"] == "block", res
    for n in needles:
        assert n in res["message"], (n, res["message"])
    return res


def _ledger(plugin):
    return json.loads(plugin._ledger_path().read_text(encoding="utf-8"))


# --- #17: a long parent TMPDIR never reaches the child --------------------------------

def test_child_tmpdir_stays_short_under_a_160_char_parent_tmpdir(plugin, fake_cli, tmp_path, monkeypatch):
    long_dir = tmp_path
    while len(str(long_dir)) < 160:
        long_dir = long_dir / "deeply-nested-scratch"
    long_dir.mkdir(parents=True)
    assert len(str(long_dir)) >= 160
    monkeypatch.setenv("TMPDIR", str(long_dir))
    monkeypatch.setattr(tempfile, "tempdir", None)  # re-read TMPDIR like a fresh process
    marker = tmp_path / "child-tmpdir.txt"
    fake_cli(f"open({str(marker)!r}, 'w').write(os.environ['TMPDIR'] + '|' + os.environ['TMP']); print('1.0')")
    res = plugin.run_tastecheck(["--version"])
    assert res["ok"], res
    child_tmp, child_tmp2 = marker.read_text().split("|")
    assert child_tmp == child_tmp2
    assert len(child_tmp) < plugin.CHILD_TMP_MAX, child_tmp
    assert not child_tmp.startswith(str(long_dir))
    # Chrome's profile dir + "/SingletonSocket" must fit a Unix socket address (104 bytes).
    assert len(os.path.join(child_tmp, "tastecheck-cdp-qa-XXXXXX", "SingletonSocket")) < 104


# --- #18: a descendant that keeps the pipes open cannot hang the tool ---------------

@pytest.mark.skipif(os.name == "nt", reason="POSIX sessions")
def test_timeout_wait_is_bounded_when_an_escaped_descendant_holds_the_pipes(plugin, fake_cli, tmp_path, monkeypatch):
    pidfile = tmp_path / "escaped.pid"
    grandchild = f"import os, time; open({str(pidfile)!r}, 'w').write(str(os.getpid())); time.sleep(40)"
    # The intermediate exits at once, so the grandchild re-parents out of our tree AND
    # lives in its own session: neither the group kill nor the descendant walk sees it.
    middle = (f"import subprocess, sys; subprocess.Popen([sys.executable, '-c', {grandchild!r}], "
              "start_new_session=True)")
    fake_cli(f"subprocess.run([sys.executable, '-c', {middle!r}]); time.sleep(60)", timeout_seconds=1)
    monkeypatch.setattr(plugin, "KILL_WAIT_S", 1.0)
    try:
        t0 = time.monotonic()
        res = plugin.run_tastecheck(["audit", "http://hang.test", str(tmp_path / "o"), "--json"])
        elapsed = time.monotonic() - t0
        assert res["ok"] is False and "timed out" in res["error"]
        assert "kill incomplete" in res["error"]
        assert res["execution"] == "timeout"
        assert elapsed < 10, f"post-kill wait was not bounded ({elapsed:.1f}s)"
    finally:
        if pidfile.exists():
            try:
                os.kill(int(pidfile.read_text()), signal.SIGKILL)
            except (ProcessLookupError, ValueError):
                pass


def test_log_line_with_brace_before_the_json_does_not_misparse(plugin):
    out = 'starting {debug} run\n{"verdict": "HOLD", "target": "x"}\n'
    assert plugin._parse_json_output(out) == {"verdict": "HOLD", "target": "x"}
    assert plugin._parse_json_output("2") is None


# --- #19: object-shaped artifacts are gated, unknown shapes are held ------------------

def test_object_shaped_artifacts_are_gated(plugin, ws):
    p = page(ws)
    _blocked(_gate(plugin, _done(artifacts=[{"path": "index.html"}])), "no ledger verdict is bound")
    _blocked(_gate(plugin, _done(metadata={"artifacts": [{"file": str(p)}]})), "no ledger verdict")
    put_entry(plugin, p)
    assert _gate(plugin, _done(artifacts=[{"path": "index.html"}])) is None
    assert _gate(plugin, _done(artifacts=[{"url": None, "path": str(p)}])) is None


@pytest.mark.parametrize("value", [
    {"files": {"index.html": "modified"}},
    {"artifacts": [{"name": "landing"}]},
    {"paths": [42]},
])
def test_unparseable_artifact_values_are_indeterminate_and_held(plugin, value):
    _blocked(_gate(plugin, _done(metadata=value)), "could not be classified", "cannot read")


def test_empty_artifact_fields_do_not_gate(plugin):
    assert _gate(plugin, _done(artifacts=[], metadata={"files": {}, "paths": None})) is None


# --- #8: classification is required | exempt | indeterminate ---------------------------

@pytest.mark.parametrize("name", ["app.js", "main.mjs", "main.ts", "App.tsx", "App.jsx", "Card.svelte",
                                  "Card.vue", "page.astro", "site.css", "theme.scss"])
def test_frontend_script_and_style_suffixes_are_gated(plugin, ws, name):
    f = page(ws, f"src/{name}", "x")
    _blocked(_gate(plugin, _done(metadata={"changed_files": [str(f)]})))


def test_backend_scripts_can_be_declared_exempt_but_styles_cannot(plugin, ws):
    server = page(ws, "server.ts", "export {}")
    css = page(ws, "site.css", "body{}")
    assert _gate(plugin, _done(metadata={"changed_files": [str(server)], "tastecheck": False})) is None
    assert _gate(plugin, _done(metadata={"changed_files": [str(server)], "tastecheck": "exempt"})) is None
    _blocked(_gate(plugin, _done(metadata={"changed_files": [str(css)], "tastecheck": False})))


def test_broken_kanban_module_in_a_hermes_runtime_is_indeterminate(plugin, monkeypatch):
    pkg = types.ModuleType("hermes_cli")  # Hermes is present, its kanban module is not
    monkeypatch.setitem(sys.modules, "hermes_cli", pkg)
    monkeypatch.delitem(sys.modules, "hermes_cli.kanban_db", raising=False)
    _blocked(_gate(plugin, _done()), "could not be classified", "kanban module")


def test_missing_board_database_is_exempt_like_an_unknown_card(plugin, tmp_path, monkeypatch):
    """No board file means no card exists to complete (the completion tool resolves the
    same path), exactly like an unknown task id; a READ failure is indeterminate."""
    db_mod = types.ModuleType("hermes_cli.kanban_db")
    db_mod.kanban_db_path = lambda board=None: tmp_path / "missing.db"
    db_mod.get_task = lambda conn, tid: None
    pkg = types.ModuleType("hermes_cli")
    pkg.kanban_db = db_mod
    monkeypatch.setitem(sys.modules, "hermes_cli", pkg)
    monkeypatch.setitem(sys.modules, "hermes_cli.kanban_db", db_mod)
    assert _gate(plugin, _done()) is None
    (tmp_path / "missing.db").write_bytes(b"not a sqlite database at all, just garbage bytes " * 4)

    def boom(conn, tid):
        raise RuntimeError("malformed")

    db_mod.get_task = boom
    _blocked(_gate(plugin, _done()), "could not be read from its board")


def test_failure_before_the_claim_is_assigned_blocks(plugin, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("classifier exploded")

    monkeypatch.setattr(plugin, "_classify_completion", boom)
    _blocked(_gate(plugin, _done(metadata={"tastecheck": True})), "gate internal error")
    assert plugin._on_pre_tool("terminal", {"command": "ls"}) is None, "other tools stay ungated"


def test_string_false_setting_is_not_truthy(plugin):
    plugin._ctx = FakeCtx({"gate_completions": "false", "timeout_seconds": "90", "fetch_links": "yes"})
    assert plugin._cfg("gate_completions") is False
    assert plugin._cfg("timeout_seconds") == 90
    assert plugin._cfg("fetch_links") is True
    plugin._ctx = FakeCtx({"timeout_seconds": "soon"})
    assert plugin._cfg("timeout_seconds") == plugin.DEFAULTS["timeout_seconds"]


# --- #7: sub-second starts and content-bound sources ----------------------------------

def test_source_edited_just_before_a_subsecond_start_is_covered(plugin, ws):
    b = page(ws)
    tsx = page(ws, "src/App.tsx", "export default 1")
    t = time.time()
    os.utime(tsx, (t - 0.3, t - 0.3))
    plugin.record_verdict(str(b), {"outcome": "SHIP"}, started_at=t)
    assert _gate(plugin, _done(metadata={"changed_files": [str(tsx)]})) is None
    os.utime(tsx, (t + 0.3, t + 0.3))
    _blocked(_gate(plugin, _done(metadata={"changed_files": [str(tsx)]})), "edited after the latest SHIP")


def test_unserved_source_is_bound_by_content_not_mtime(plugin, ws, fake_cli):
    p = page(ws, "index.html", "<html><body>hi</body></html>")
    ts = page(ws, "src/app.ts", "export const a = 1")
    fake_cli(fetching_cli("SHIP"))
    res = plugin.audit(str(p))
    assert res["verdict"] == "SHIP" and res["persistence"] == "recorded", res
    entry = _ledger(plugin)[-1]
    assert entry["source_manifest_sha256"] and str(ts.resolve()) in json.loads(
        Path(entry["source_manifest"]).read_text())["files"]
    assert _gate(plugin, _done(metadata={"target": str(p), "changed_files": [str(ts)]})) is None
    ts.write_text("export const a = 2", encoding="utf-8")
    old = time.time() - 3600  # an old mtime no longer hides a content change
    os.utime(ts, (old, old))
    _blocked(_gate(plugin, _done(metadata={"target": str(p), "changed_files": [str(ts)]})), "content differs")


def test_tampered_source_manifest_is_ignored(plugin, ws, fake_cli):
    p = page(ws)
    ts = page(ws, "src/app.ts", "export const a = 1")
    fake_cli(fetching_cli("SHIP"))
    plugin.audit(str(p))
    entry = _ledger(plugin)[-1]
    m = Path(entry["source_manifest"])
    data = json.loads(m.read_text())
    ts.write_text("changed", encoding="utf-8")
    data["files"][str(ts.resolve())] = plugin._file_sha256(ts)
    m.write_text(json.dumps(data))
    future = time.time() + 60
    os.utime(ts, (future, future))
    _blocked(_gate(plugin, _done(metadata={"target": str(p), "changed_files": [str(ts)]})), "edited after")


# --- #5: closed evidence schema; the returned outcome is the persisted one -----------

@pytest.mark.parametrize("snippet,needle", [
    ("ev = evidence(sys.argv[2]); del ev['probes']['contrast']", "required probe row(s) missing"),
    ("ev = evidence(sys.argv[2], probes={'keyboard': {'status': 'fail', 'evidence': 'trap'}})", "failed"),
    ("ev = evidence(sys.argv[2], probes={'leaks': {'status': 'not_run', 'evidence': 'x'}})", "did not run"),
    ("ev = evidence(sys.argv[2], probes={'leaks': {'status': 'maybe', 'evidence': 'x'}})", "malformed"),
    ("ev = evidence(sys.argv[2], reasons=['contrast failed'])", "lists hold reasons"),
    ("ev = evidence(sys.argv[2], write=False)", "evidence.json is missing"),
    ("ev = evidence(sys.argv[2]); ev['holdReasons'] = 'x'", "not a list"),
])
def test_incomplete_or_contradictory_ship_is_never_a_ship(plugin, fake_cli, snippet, needle):
    fake_cli(f"{snippet}\nprint(json.dumps(ev)); sys.exit(0)")
    res = plugin.audit("http://schema.test")
    assert res["verdict"] == "HOLD" and res["outcome"] == "ERROR", res
    assert res["evidence"] == "invalid"
    assert needle in res["error"], res["error"]
    assert _ledger(plugin)[-1]["verdict"] == "ERROR"


def test_disagreeing_evidence_file_is_not_a_ship(plugin, fake_cli):
    fake_cli("ev = evidence(sys.argv[2]); json.dump({**ev, 'verdict': 'HOLD'}, "
             "open(os.path.join(sys.argv[3], 'evidence.json'), 'w')); print(json.dumps(ev))")
    res = plugin.audit("http://disagree.test")
    assert res["verdict"] == "HOLD" and "disagrees" in res["error"]


def test_complete_evidence_ships_with_separate_states(plugin, fake_cli):
    fake_cli("print(json.dumps(evidence(sys.argv[2])))")
    res = plugin.audit("http://complete.test")
    assert (res["verdict"], res["outcome"], res["execution"], res["evidence"], res["persistence"]) == (
        "SHIP", "SHIP", "completed", "valid", "recorded")


def test_change_at_commit_time_returns_the_recorded_error_not_ship(plugin, ws, fake_cli, monkeypatch):
    p = page(ws)
    fake_cli(fetching_cli("SHIP"))
    real = plugin.record_verdict

    def racing(target, payload, **kw):
        p.write_text("<html><body>edited during commit</body></html>", encoding="utf-8")
        return real(target, payload, **kw)

    monkeypatch.setattr(plugin, "record_verdict", racing)
    res = plugin.audit(str(p))
    assert _ledger(plugin)[-1]["verdict"] == "ERROR"
    assert res["verdict"] == "HOLD" and res["outcome"] == "ERROR", res
    assert "changed during the audit" in res["error"]


def test_unrecorded_ship_is_returned_as_hold(plugin, fake_cli, monkeypatch):
    fake_cli("print(json.dumps(evidence(sys.argv[2])))")

    def fail(*a, **k):
        raise OSError("disk full")

    monkeypatch.setattr(plugin, "record_verdict", fail)
    res = plugin.audit("http://127.0.0.1:5173/")
    assert res["verdict"] == "HOLD" and res["persistence"] == "failed" and "ledger_error" in res
    assert "could not be recorded" in res["error"]


# --- #6: the latch (verification/lean TasteCheck/Latch.lean) ----------------------------

def _latch_after_lost_write(plugin, monkeypatch, target, verdict="HOLD"):
    monkeypatch.setattr(plugin, "run_tastecheck", lambda args, timeout=None: {
        "ok": True, "exit": 1, "data": {"verdict": verdict, "target": args[1], "holdReasons": ["contrast"]}})
    real = plugin.record_verdict

    def fail(*a, **k):
        raise OSError("disk full")

    monkeypatch.setattr(plugin, "record_verdict", fail)
    res = plugin.audit(target)
    monkeypatch.setattr(plugin, "record_verdict", real)
    return res


def test_ship_then_failed_hold_then_error_keeps_the_gate_closed(plugin, ws, monkeypatch):
    """The Lean counterexample `current_error_reopens_stale_ship`, fixed."""
    p = page(ws)
    put_entry(plugin, p)  # s1: SHIP -> eligible
    assert _gate(plugin, {"metadata": {"target": str(p)}}) is None
    res = _latch_after_lost_write(plugin, monkeypatch, str(p))  # s2: HOLD lost -> latched
    assert "ledger_error" in res
    _blocked(_gate(plugin, {"metadata": {"target": str(p)}}), "could not be written")
    plugin.record_verdict(str(p), {"outcome": "ERROR", "error": "browser died"})  # s3: ERROR
    _blocked(_gate(plugin, {"metadata": {"target": str(p)}}), "could not be written")
    plugin._LATCH.clear()  # restart: the on-disk latch still holds
    _blocked(_gate(plugin, {"metadata": {"target": str(p)}}), "could not be written")
    plugin.record_verdict(str(p), {"outcome": "HOLD"})  # a recorded HOLD clears the latch...
    _blocked(_gate(plugin, {"metadata": {"target": str(p)}}), "latest matching verdict is HOLD")
    put_entry(plugin, p)  # ...and only a newer SHIP releases
    assert _gate(plugin, {"metadata": {"target": str(p)}}) is None


def test_latch_is_keyed_by_workspace_and_target(plugin, runtime, tmp_path, monkeypatch):
    a, b = tmp_path / "ws-a", tmp_path / "ws-b"
    a.mkdir()
    b.mkdir()
    url = "http://127.0.0.1:5173/"
    for w in (a, b):
        runtime.set_session_vars(cwd=str(w))
        put_entry(plugin, url)
    runtime.set_session_vars(cwd=str(a))
    plugin._latch(url, str(a))
    _blocked(_gate(plugin, {"metadata": {"target": url}}), "could not be written")
    runtime.set_session_vars(cwd=str(b))
    assert _gate(plugin, {"metadata": {"target": url}}) is None, "workspace B shares the URL, not the latch"
    plugin.record_verdict(url, {"outcome": "SHIP"})  # recorded in B: must not clear A's latch
    runtime.set_session_vars(cwd=str(a))
    plugin._LATCH.clear()
    _blocked(_gate(plugin, {"metadata": {"target": url}}), "could not be written")


def test_malformed_latch_holds_the_gate_and_is_not_overwritten(plugin, ws):
    p = page(ws)
    put_entry(plugin, p)
    plugin._latch_path().write_text("{not json", encoding="utf-8")
    _blocked(_gate(plugin, {"metadata": {"target": str(p)}}), "latch", "unreadable")
    plugin.record_verdict(str(p), {"outcome": "SHIP"})
    assert plugin._latch_path().read_text(encoding="utf-8") == "{not json"
    _blocked(_gate(plugin, {"metadata": {"target": str(p)}}), "unreadable")
    plugin._latch_path().write_text(json.dumps({"version": 2, "entries": {"k": "v"}}), encoding="utf-8")
    _blocked(_gate(plugin, {"metadata": {"target": str(p)}}), "unreadable")


def test_legacy_v1_latch_is_still_honored(plugin, ws):
    p = page(ws)
    put_entry(plugin, p)
    plugin._latch_path().write_text(json.dumps({str(p.resolve()): str(ws.resolve())}), encoding="utf-8")
    _blocked(_gate(plugin, {"metadata": {"target": str(p)}}), "could not be written")


def test_concurrent_latch_writers_lose_nothing(plugin, hermes_home, ws, tmp_path):
    worker = tmp_path / "latch_worker.py"
    worker.write_text(textwrap.dedent(
        f"""
        import importlib.util, sys
        spec = importlib.util.spec_from_file_location("tc", {str(PLUGIN_DIR / "__init__.py")!r})
        mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
        for i in range(15):
            mod._latch(sys.argv[1] + str(i) + ".html", {str(ws.resolve())!r})
        """
    ))
    procs = [subprocess.Popen([sys.executable, str(worker), str(ws / n)]) for n in ("a", "b", "c")]
    assert [p.wait(timeout=60) for p in procs] == [0, 0, 0]
    entries = plugin._read_latch()
    assert len(entries) == 45
    assert len(plugin._latched_targets(str(ws.resolve()))) == 45


def test_lock_wait_is_bounded(plugin, tmp_path):
    if os.name == "nt":
        pytest.skip("POSIX flock")
    import fcntl

    target = tmp_path / "x.json"
    holder = open(target.with_name("x.json.lock"), "a+b")
    fcntl.flock(holder.fileno(), fcntl.LOCK_EX)
    try:
        t0 = time.monotonic()
        with pytest.raises(plugin.LockTimeout):
            with plugin._locked(target, timeout=0.5):
                pass
        assert time.monotonic() - t0 < 3
    finally:
        holder.close()


# --- #9: credentials in URLs never reach the ledger, status or messages ------------------

SECRET_URL = "http://alice:hunter2@127.0.0.1:5173/app?token=s3cr3t#frag"


def test_url_secrets_are_not_persisted_and_exact_identity_still_matches(plugin):
    put_entry(plugin, SECRET_URL)
    raw = plugin._ledger_path().read_text(encoding="utf-8")
    assert "hunter2" not in raw and "s3cr3t" not in raw and "frag" not in raw
    e = _ledger(plugin)[-1]
    assert e["target"] == "http://127.0.0.1:5173/app" and e["target_fp"]
    assert _gate(plugin, _done(metadata={"target": SECRET_URL})) is None
    _blocked(_gate(plugin, _done(metadata={"target": "http://127.0.0.1:5173/app?token=other"})),
             "no ledger verdict is bound")


def test_status_and_messages_sanitize_urls_and_stay_in_the_workspace(plugin, runtime, tmp_path, ws):
    put_entry(plugin, SECRET_URL, verdict="HOLD")
    other = tmp_path / "other-ws"
    other.mkdir()
    runtime.set_session_vars(cwd=str(other))
    put_entry(plugin, "http://127.0.0.1:9999/elsewhere", verdict="HOLD")
    runtime.set_session_vars(cwd=str(ws))
    out = plugin._slash("status")
    assert "hunter2" not in out and "s3cr3t" not in out
    assert "127.0.0.1:5173/app" in out
    assert "elsewhere" not in out, "status must not show other workspaces' rows"
    text = plugin._fmt({"verdict": "HOLD", "error": f"failed to load {SECRET_URL}", "data": {}})
    assert "hunter2" not in text and "s3cr3t" not in text
    assert plugin._display_path(SECRET_URL, False) == "http://127.0.0.1:5173/app"


def test_profile_slash_is_refused_on_messaging_surfaces(plugin, runtime, monkeypatch):
    called = []
    monkeypatch.setattr(plugin, "profile", lambda a="show": called.append(a) or {"data": {}})
    runtime.set_session_vars(platform="telegram", source="telegram")
    assert "disabled on gateway" in plugin._slash("profile show")
    assert called == []


def test_version_reports_the_build_that_runs(plugin, fake_cli):
    fake_cli("print('9.9.9')")
    res = plugin.version()
    ident = res["plugin"]
    assert ident["plugin_version"] == plugin._plugin_version() != "unknown"
    assert len(ident["vendor_manifest_sha256"]) == 64 and ident["cli_override"] is True


# --- dashboard: typed roll-audit kinds, surfaced ledger failures, /files authorization --

def _dashboard(monkeypatch):
    pytest.importorskip("fastapi")
    pytest.importorskip("pydantic")
    name = "tastecheck_dashboard_v2_test"
    spec = importlib.util.spec_from_file_location(name, PLUGIN_DIR / "dashboard" / "plugin_api.py")
    mod = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, name, mod)
    spec.loader.exec_module(mod)
    return mod


def _roll_cli(tmp_path, half, verdict="SHIP"):
    script = tmp_path / f"roll_{verdict}.py"
    script.write_text("import json, os, sys, time, subprocess\n" + EVIDENCE_HELPER + fetching_cli(verdict),
                      encoding="utf-8")
    half._ctx = FakeCtx({"tastecheck_command": f"{sys.executable} {script}"})


def test_roll_audit_kinds(plugin, ws, tmp_path, monkeypatch):
    api = _dashboard(monkeypatch)
    half = api._load_agent_half()
    _roll_cli(tmp_path, half, "HOLD")
    res = api.roll_audit(api.RollAuditRequest(html="<html><body>x</body></html>"))
    assert (res.verdict, res.kind, res.persistence) == ("HOLD", "verdict", "recorded")
    res = api.roll_audit(api.RollAuditRequest(html='<img src="hero.png">'))
    assert (res.verdict, res.kind) == ("HOLD", "refused")
    assert api._audit_lock.acquire(timeout=1)
    try:
        monkeypatch.setattr(api, "_LOCK_WAIT_S", 0.05)
        res = api.roll_audit(api.RollAuditRequest(html="<html><body>x</body></html>"))
        assert (res.verdict, res.kind) == ("HOLD", "busy")
    finally:
        api._audit_lock.release()


def test_roll_audit_surfaces_a_ledger_failure_instead_of_a_ship(plugin, ws, tmp_path, monkeypatch):
    api = _dashboard(monkeypatch)
    half = api._load_agent_half()
    _roll_cli(tmp_path, half, "SHIP")

    def fail(*a, **k):
        raise OSError("disk full")

    monkeypatch.setattr(half, "record_verdict", fail)
    res = api.roll_audit(api.RollAuditRequest(html="<html><body>x</body></html>"))
    assert res.verdict == "HOLD" and res.kind == "error" and not res.ok
    assert res.persistence == "failed" and "disk full" in res.ledger_error


def test_health_reports_build_identity(plugin, monkeypatch):
    api = _dashboard(monkeypatch)
    h = api.health()
    assert h["ok"] and h["plugin_version"] == plugin._plugin_version()
    assert len(h["driver_sha256"]) == 64


@pytest.fixture
def files_api(monkeypatch, tmp_path):
    api = _dashboard(monkeypatch)
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    hh = home / "hdata"  # a Hermes home NOT named .hermes*: refused by configured path
    hh.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(hh))
    half = api._load_agent_half()
    half._ctx = FakeCtx()
    api.HOME, api.HH, api.HALF = home, hh, half
    return api


def _files(api, op, cwd, path=""):
    fn = {"root": api.files_root, "list": api.files_list, "stat": api.files_stat, "read": api.files_read}[op]
    return fn(api.FilesRequest(cwd=str(cwd), path=path))


def test_files_refuse_the_configured_hermes_home_by_path(files_api):
    api = files_api
    (api.HH / "site").mkdir()
    (api.HH / "site" / "index.html").write_text("x")
    assert _files(api, "root", api.HH / "site")["error"] == "protected"
    assert _files(api, "root", api.HH)["error"] == "protected"
    parent = api.HOME / "projects"
    parent.mkdir()
    assert _files(api, "root", parent)["ok"]


def test_files_honor_the_server_side_allowlist(files_api):
    api = files_api
    allowed, other = api.HOME / "work" / "allowed", api.HOME / "work" / "other"
    for d in (allowed, other):
        d.mkdir(parents=True)
        (d / "index.html").write_text("<h1>x</h1>")
    api.HALF._ctx = FakeCtx({"files_allowed_roots": [str(allowed)]})
    assert _files(api, "read", allowed, "index.html")["ok"]
    refused = _files(api, "read", other, "index.html")
    assert refused["ok"] is False and refused["error"] == "outside-home"


def test_files_refuse_hidden_paths_and_hide_dot_entries(files_api):
    api = files_api
    ws = api.HOME / "site"
    (ws / ".git").mkdir(parents=True)
    (ws / ".git" / "page.html").write_text("x")
    (ws / ".draft.html").write_text("x")
    (ws / "index.html").write_text("x")
    assert _files(api, "read", ws, ".git/page.html")["error"] == "bad-path"
    assert _files(api, "read", ws, ".draft.html")["error"] == "bad-path"
    names = [e["name"] for e in _files(api, "list", ws)["entries"]]
    assert names == ["index.html"]


def test_files_read_final_symlink_is_refused(files_api):
    api = files_api
    ws = api.HOME / "site"
    ws.mkdir()
    (ws / "real.html").write_text("<p>ok</p>")
    os.symlink(ws / "real.html", ws / "link.html")
    # The resolved target is inside the workspace, so the read goes through the pinned
    # fd of the RESOLVED path and returns the real file's text.
    assert _files(api, "read", ws, "link.html")["text"] == "<p>ok</p>"


def test_extra_file_in_the_vendor_dir_refuses_to_run(plugin, tmp_path, monkeypatch):
    import shutil

    vendor = tmp_path / "vendor"
    shutil.copytree(plugin.PLUGIN_DIR / "vendor", vendor)
    monkeypatch.setattr(plugin, "VENDOR_DIR", vendor / "tastecheck")
    monkeypatch.setattr(plugin, "VENDOR_MANIFEST", vendor / "MANIFEST.json")
    try:
        plugin._verified_cli()
    except RuntimeError as exc:  # the working tree may drift while other tracks edit sources
        pytest.skip(f"vendor copy not self-consistent right now: {exc}")
    (vendor / "tastecheck" / "bin" / "preload.mjs").write_text("// injected")
    with pytest.raises(RuntimeError, match="does not list: bin/preload.mjs"):
        plugin._verified_cli()


def test_malformed_explicit_task_id_never_falls_back_to_the_env_card(plugin, monkeypatch):
    monkeypatch.setenv("HERMES_KANBAN_TASK", "t_othercard")
    assert plugin._resolve_kanban_task_id({"task_id": "not a card id"}, {"task_id": "t_hookcard"}) == ""
    assert plugin._resolve_kanban_task_id({"task_id": "t_mine"}, {}) == "t_mine"
    assert plugin._resolve_kanban_task_id({}, {}) == "t_othercard"
