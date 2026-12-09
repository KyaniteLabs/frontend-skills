"""Read-only workspace files for a remote Desktop: shapes and confinement."""

from __future__ import annotations

import importlib.util
import os
import shutil
import sys
from pathlib import Path

import pytest

API = Path(__file__).resolve().parents[1] / "dashboard" / "plugin_api.py"


@pytest.fixture
def api(monkeypatch, tmp_path):
    pytest.importorskip("fastapi")
    pytest.importorskip("pydantic")
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    name = "tastecheck_dashboard_files_test"
    spec = importlib.util.spec_from_file_location(name, API)
    mod = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, name, mod)
    spec.loader.exec_module(mod)
    mod.HOME = home
    return mod


def _ws(api):
    ws = api.HOME / "work" / "site"
    (ws / "src").mkdir(parents=True)
    (ws / "node_modules").mkdir()
    (ws / "index.html").write_text("<h1>hi</h1>", encoding="utf-8")
    (ws / "src" / "app.css").write_text("h1{color:red}", encoding="utf-8")
    (ws / "secret.env").write_text("TOKEN=x", encoding="utf-8")
    return ws


def call(api, op, cwd, path=""):
    fn = {"root": api.files_root, "list": api.files_list, "stat": api.files_stat, "read": api.files_read}[op]
    return fn(api.FilesRequest(cwd=str(cwd), path=path))


def test_list_stat_read_match_ctx_files_shapes(api):
    ws = _ws(api)
    assert call(api, "root", ws) == {"ok": True, "path": str(ws.resolve())}
    listed = call(api, "list", ws)
    assert listed["ok"] and not listed["truncated"]
    names = {e["name"]: e["isDirectory"] for e in listed["entries"]}
    assert names == {"index.html": False, "node_modules": True, "src": True}
    st = call(api, "stat", ws, "index.html")
    assert st["ok"] and st["exists"] and st["mtimeMs"] > 0 and st["size"] == 11
    assert call(api, "stat", ws, "gone.html") == {"ok": True, "exists": False}
    rd = call(api, "read", ws, "src/app.css")
    assert rd["ok"] and rd["text"] == "h1{color:red}"


@pytest.mark.parametrize("path", ["../outside.html", "/etc/passwd", "src/../../x.html", "a\\b.html"])
def test_escapes_are_refused(api, path):
    ws = _ws(api)
    (ws.parent / "outside.html").write_text("no", encoding="utf-8")
    res = call(api, "read", ws, path)
    assert res["ok"] is False and res["error"] in ("bad-path", "outside-workspace")


def test_symlink_out_of_workspace_is_refused(api):
    ws = _ws(api)
    secret = api.HOME / "private.html"
    secret.write_text("private", encoding="utf-8")
    os.symlink(secret, ws / "link.html")
    res = call(api, "read", ws, "link.html")
    assert res == {"ok": False, "error": "outside-workspace", "message": res["message"]}


def test_symlink_inside_the_workspace_reads_its_real_target(api):
    ws = _ws(api)
    os.symlink(ws / "index.html", ws / "alias.html")
    assert call(api, "read", ws, "alias.html")["text"] == "<h1>hi</h1>"


@pytest.mark.skipif(os.name == "nt", reason="POSIX-only endpoints")
def test_read_refuses_a_directory_swapped_for_a_symlink_after_the_path_check(api, monkeypatch):
    """The descriptor is opened component by component beneath the root with O_NOFOLLOW:
    a directory replaced by a symlink after the path check fails the open (ELOOP, or
    ENOTDIR for the directory component), so the file it now points to is never read."""
    ws = _ws(api)
    outside = api.HOME / "outside"
    outside.mkdir()
    (outside / "leak.html").write_text("private", encoding="utf-8")
    shutil.rmtree(ws / "src")
    os.symlink(outside, ws / "src")
    real_confined = api._confined
    # The path check ran while ``src`` was still a directory inside the workspace.
    monkeypatch.setattr(api, "_confined",
                        lambda root, rel: root / "src" / "leak.html" if rel == "src/leak.html"
                        else real_confined(root, rel))
    res = call(api, "read", ws, "src/leak.html")
    assert res == {"ok": False, "error": "outside-workspace", "message": res["message"]}
    assert call(api, "read", ws, "index.html")["text"] == "<h1>hi</h1>"


def _swap_for_symlink(directory: Path, replacement: Path) -> Path:
    """Rename ``directory`` out of the way and put a symlink to ``replacement`` at its
    path. Returns the renamed directory."""
    moved = directory.with_name(directory.name + "-moved")
    directory.rename(moved)
    os.symlink(replacement, directory)
    return moved


@pytest.mark.skipif(os.name == "nt", reason="POSIX-only endpoints")
def test_stat_refuses_a_file_swapped_for_a_symlink_after_the_path_check(api, monkeypatch):
    """``stat`` looks the entry up relative to its directory without following a
    symlink: a file replaced by one after the path check is refused, not measured."""
    ws = _ws(api)
    secret = api.HOME.parent / "outside.html"
    secret.write_text("private", encoding="utf-8")
    real_confined = api._confined

    def swap_after_the_path_checks(root, rel):
        target = real_confined(root, rel)
        os.rename(ws / "index.html", ws / "index-moved.html")
        os.symlink(secret, ws / "index.html")
        return target

    monkeypatch.setattr(api, "_confined", swap_after_the_path_checks)
    assert call(api, "stat", ws, "index.html")["error"] == "outside-workspace"


def _free_fds(count: int = 8) -> list:
    """The descriptor numbers the next ``count`` opens get. POSIX hands out the lowest
    free numbers, so the list changes when a call leaves a descriptor open."""
    fds = [os.open(os.devnull, os.O_RDONLY) for _ in range(count)]
    for fd in fds:
        os.close(fd)
    return fds


@pytest.mark.skipif(os.name == "nt", reason="POSIX-only endpoints")
@pytest.mark.parametrize("ancestor", ["work", "home", "site"])
@pytest.mark.parametrize("op,path", [("read", "index.html"), ("list", ""), ("stat", "index.html")])
def test_ancestor_swapped_for_a_symlink_after_the_path_check_is_refused(api, monkeypatch, ancestor, op, path):
    """The root used to be opened by absolute path, which follows a symlink in any
    directory above the workspace. One replaced after the path checks redirected the
    open, and the file of the same name outside the workspace was read. The root is
    now reached from ``/`` component by component with O_NOFOLLOW, so the walk fails
    at the swapped directory, for every operation."""
    ws = _ws(api)
    swapped = ws.parent if ancestor == "work" else api.HOME if ancestor == "home" else ws
    # The same path below the swapped ancestor, outside the home.
    mirror = api.HOME.parent / "outside" / ancestor / ws.relative_to(swapped)
    mirror.mkdir(parents=True)
    (mirror / "index.html").write_text("private", encoding="utf-8")
    real_confined = api._confined

    def swap_after_the_path_checks(root, rel):
        target = real_confined(root, rel)
        _swap_for_symlink(swapped, api.HOME.parent / "outside" / ancestor)
        return target

    monkeypatch.setattr(api, "_confined", swap_after_the_path_checks)
    res = call(api, op, ws, path)
    assert res["ok"] is False and res["error"] == "outside-workspace", res
    assert "private" not in str(res)
    # With the directory back in place, ordinary in-workspace calls work again.
    os.unlink(swapped)
    swapped.with_name(swapped.name + "-moved").rename(swapped)
    monkeypatch.setattr(api, "_confined", real_confined)
    assert call(api, "read", ws, "index.html")["text"] == "<h1>hi</h1>"
    assert [e["name"] for e in call(api, "list", ws)["entries"]] == ["index.html", "node_modules", "src"]
    assert call(api, "stat", ws, "index.html")["size"] == 11


@pytest.mark.skipif(os.name == "nt", reason="POSIX-only endpoints")
def test_workspace_reached_through_a_symlinked_folder_reads_its_real_target(api):
    """A directory above the workspace that has been a symlink all along is not a
    swap: the root is resolved first and the walk takes the real path."""
    ws = _ws(api)
    os.symlink(ws.parent, api.HOME / "link-to-work")
    via_link = api.HOME / "link-to-work" / "site"
    assert call(api, "read", via_link, "index.html")["text"] == "<h1>hi</h1>"
    assert call(api, "list", via_link)["ok"]
    assert call(api, "stat", via_link, "src/app.css")["size"] == 13


@pytest.mark.skipif(os.name == "nt" or not hasattr(os, "O_PATH"), reason="needs O_PATH")
def test_the_walk_through_a_folder_needs_no_read_permission_on_it(api):
    """Each directory on the way in is opened as a handle on the entry (O_PATH), not for
    reading: a workspace under a folder the gateway user may only search still reads,
    as before the descriptor walk. A listing still needs read permission on the listed
    folder itself, which reading a directory always needed."""
    ws = _ws(api)
    ws.parent.chmod(0o111)                                                              # search only
    (ws / "src").chmod(0o111)                                                           # search only
    try:
        assert call(api, "read", ws, "src/app.css")["text"] == "h1{color:red}"
        assert call(api, "stat", ws, "src/app.css")["size"] == 13
        assert call(api, "list", ws)["ok"] is True
        assert call(api, "list", ws, "src")["error"] == "io-error"
    finally:
        (ws / "src").chmod(0o755)
        ws.parent.chmod(0o755)


@pytest.mark.skipif(os.name == "nt", reason="POSIX-only endpoints")
def test_walk_beneath_refuses_a_swapped_ancestor_and_leaks_no_descriptor(api):
    ws = _ws(api)
    root = api._workspace_root(str(ws))
    target = api._confined(root, "src/app.css")
    before = _free_fds()
    _swap_for_symlink(ws.parent, api.HOME.parent / "outside")
    with pytest.raises(OSError) as refused:
        api._walk_beneath(root, target)
    assert api._symlink_refusal(refused.value)["error"] == "outside-workspace"
    assert _free_fds() == before


@pytest.mark.skipif(os.name == "nt", reason="POSIX-only endpoints")
def test_files_calls_leak_no_descriptor(api):
    """Every operation opens directory descriptors on the way in; each is closed on
    the way out, on refusals too."""
    ws = _ws(api)
    call(api, "list", ws)
    before = _free_fds()
    for _ in range(3):
        for op, path in (("list", ""), ("list", "src"), ("list", "gone"), ("stat", ""),
                         ("stat", "index.html"), ("stat", "gone.html"), ("read", "index.html"),
                         ("read", "gone.html"), ("read", "src")):
            call(api, op, ws, path)
        assert _free_fds() == before


@pytest.mark.skipif(os.name == "nt", reason="POSIX-only endpoints")
def test_after_the_walk_no_operation_looks_the_path_up_again(api, monkeypatch):
    """The walk ends with a descriptor on the verified directory. From there every
    operation works relative to that descriptor, so a directory above the workspace
    that is swapped at that moment changes nothing: the listing, the stat and the
    read still answer for the verified workspace, not for the swap's target."""
    ws = _ws(api)
    mirror = api.HOME.parent / "outside" / "work" / "site"
    mirror.mkdir(parents=True)
    (mirror / "index.html").write_text("private", encoding="utf-8")
    (mirror / "leaked.html").write_text("private", encoding="utf-8")
    real_walk = api._walk_beneath

    def walk_then_swap(root, target):
        held = real_walk(root, target)
        _swap_for_symlink(ws.parent, api.HOME.parent / "outside" / "work")
        return held

    def back_in_place():
        os.unlink(ws.parent)
        ws.parent.with_name(ws.parent.name + "-moved").rename(ws.parent)

    monkeypatch.setattr(api, "_walk_beneath", walk_then_swap)
    listed = call(api, "list", ws)
    assert [e["name"] for e in listed["entries"]] == ["index.html", "node_modules", "src"]
    back_in_place()
    assert call(api, "stat", ws, "index.html")["size"] == 11
    back_in_place()
    assert call(api, "read", ws, "index.html")["text"] == "<h1>hi</h1>"
    back_in_place()


def test_only_html_and_css_are_readable(api):
    ws = _ws(api)
    assert call(api, "read", ws, "secret.env")["error"] == "refused"
    assert call(api, "stat", ws, "secret.env")["error"] == "refused"


@pytest.mark.parametrize("cwd", ["relative/dir", "/", "/etc"])
def test_root_must_be_under_home(api, cwd):
    res = call(api, "list", cwd)
    assert res["ok"] is False and res["error"] in ("bad-path", "outside-home")


def test_home_itself_and_hermes_data_are_refused(api):
    (api.HOME / ".hermes-org" / "x").mkdir(parents=True)
    assert call(api, "list", api.HOME)["error"] == "outside-home"
    assert call(api, "list", api.HOME / ".hermes-org" / "x")["error"] == "protected"


def test_large_file_is_refused(api):
    ws = _ws(api)
    (ws / "big.html").write_bytes(b"x" * (api._MAX_READ + 1))
    assert call(api, "read", ws, "big.html")["error"] == "too-large"
