"""Tastecheck dashboard plugin API — mounted at ``/api/plugins/tastecheck-hermes/``.

Six endpoints, all behind the Hermes dashboard's own authentication:

  GET  /health        plugin + build identity (plugin version, vendor-manifest and
                      driver digests); never 500s
  POST /roll-audit    gate one Taste Roll column (below)
  POST /files/root    \
  POST /files/list     |  READ-ONLY workspace access for a remote Desktop: confined to
  POST /files/stat     |  an allowlisted workspace root, .html/.htm/.css only, 4 MiB cap
  POST /files/read    /   (see the "Read-only workspace files" section)

``POST /roll-audit``: the Desktop Taste Roll pane sends the
exact srcdoc of one rolled column; this router materializes it as a file and
runs the SAME audit path the agent tool uses (the vendored, manifest-verified
CLI on an already-installed browser; no download, allowlisted child env), served
read-only over loopback from the column's own directory. ``audit()`` records the
verdict in the shared ledger with ``source="roll-audit"``; the completion gate
never counts roll-audit verdicts (a rolled column in plugin-data is not the
workspace artifact being shipped). Fail closed: every error path returns HOLD, and
every response says what KIND of answer it is: ``verdict`` (a real audit verdict,
the only kind a taste learner may learn from), ``busy`` (another audit holds the
lock; retry), ``refused`` (the column is not self-contained) or ``error`` (tool,
evidence or ledger failure). ``persistence`` reports whether the ledger write
succeeded; a SHIP that could not be recorded is returned as HOLD/``error``.

The audit implementation is loaded BY PATH from the package's agent half
(``plugins/tastecheck-hermes/__init__.py``) so there is exactly one audit
implementation and the two surfaces cannot drift. Settings come from
``plugins.entries.tastecheck-hermes.settings`` in the Hermes config (the agent
half reads them itself when no PluginContext is bound). No network of its own,
no secrets. PERSISTENCE DISCLOSURE: each audited column IS persisted — the exact
srcdoc is written as ``column.html`` under
``<HERMES_HOME>/plugin-data/tastecheck-hermes/roll-audits/<timestamp>/page/``
(latest 40 kept, then pruned; a column with relative subresources is refused, not persisted) alongside the ordinary audit evidence; only
verdicts, reasons and evidence identity go into the ledger. Those copies are
plain local files inside your Hermes profile, readable by anything that already
reads that profile — the sandboxed opaque-origin iframe posture applies to
in-app RENDERING, not to these retained evidence files. Delete the
``roll-audits`` directory to drop them.
"""

from __future__ import annotations

import errno
import importlib.util
import logging
import os
import re
import stat as stat_mod
import shutil
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field

log = logging.getLogger(__name__)

router = APIRouter()

_PKG_ROOT = Path(__file__).resolve().parents[1]
_AGENT_MODULE = "tastecheck_hermes_agent_half"
_audit_lock = threading.Lock()  # one browser audit at a time per gateway process
_LOCK_WAIT_S = 2.0  # a second click while an audit runs gets an immediate busy HOLD

# A srcdoc column is audited as ONE self-contained file. A relative subresource
# (``<img src="hero.png">``, ``<link rel=stylesheet href="app.css">``, ``url(a.woff)``)
# would 404 against the empty page dir and the audit would judge a different page
# than the one the user saw, so such columns are refused up front.
_SUBRESOURCE_RE = re.compile(
    r"""(?:(?<![\w-])(?:src|poster|data|srcset)\s*=\s*["']?([^"'\s>]+))"""
    r"""|(?:<link\b[^>]*?\bhref\s*=\s*["']?([^"'\s>]+))"""
    r"""|(?:url\(\s*["']?([^"')\s]+))"""
    r"""|(?:@import\s+["']([^"']+))""",
    re.IGNORECASE,
)
_SELF_CONTAINED = ("data:", "http:", "https:", "blob:", "about:", "#", "javascript:")

_agent_half: Optional[Any] = None


def _load_agent_half() -> Any:
    """Import the package's own ``__init__.py`` by path (the dashboard loader
    imports this file standalone, so sibling package imports don't exist)."""
    global _agent_half
    if _agent_half is None:
        spec = importlib.util.spec_from_file_location(
            _AGENT_MODULE, _PKG_ROOT / "__init__.py")
        if spec is None or spec.loader is None:
            raise RuntimeError("cannot load tastecheck agent half")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _agent_half = mod
    return _agent_half


class RollAuditRequest(BaseModel):
    """One rolled column: its exact srcdoc plus the roll id label shown on it."""

    html: str = Field(..., min_length=1, max_length=4 * 1024 * 1024)
    label: str = Field(default="", max_length=200)


class RollAuditResponse(BaseModel):
    ok: bool
    verdict: str  # SHIP | HOLD (never anything else)
    kind: str = "error"  # verdict | busy | refused | error
    hold_reasons: list[str] = []
    evidence_dir: Optional[str] = None
    target: Optional[str] = None
    duration_ms: Optional[int] = None
    error: Optional[str] = None
    persistence: Optional[str] = None  # recorded | failed (None: nothing ran)
    ledger_error: Optional[str] = None


def _hold(error: str, target: Optional[str] = None, kind: str = "error") -> RollAuditResponse:
    return RollAuditResponse(ok=False, verdict="HOLD", kind=kind, hold_reasons=[error[:200]],
                             target=target, error=error[:500])


def _relative_subresources(html: str) -> list[str]:
    """Subresource references a standalone column file could not resolve."""
    found: list[str] = []
    for m in _SUBRESOURCE_RE.finditer(html):
        raw = next((g for g in m.groups() if g), "").strip()
        # Only srcset carries a comma-separated candidate list ("a.png 1x, b.png 2x");
        # a data: URL legitimately contains commas and must stay whole.
        is_srcset = m.group(0).lower().lstrip().startswith("srcset")
        refs = [p.strip().split(" ")[0] for p in raw.split(",")] if is_srcset else [raw]
        for ref in refs:
            low = ref.lower()
            if ref and not low.startswith(_SELF_CONTAINED) and not ref.startswith("//"):
                found.append(ref[:80])
    return found


def _prune_roll_files(root: Path, active: Path, keep: int = 40) -> None:
    """Keep the newest ``keep`` audit dirs. Runs only while ``_audit_lock`` is held,
    so the one in-flight audit is ``active`` and is never removed."""
    try:
        dirs = sorted((d for d in root.iterdir() if d.is_dir() and d != active),
                      key=lambda d: d.name)
        for d in dirs[:max(0, len(dirs) - (keep - 1))]:
            shutil.rmtree(d, ignore_errors=True)
    except Exception:
        log.debug("tastecheck roll-audit prune failed", exc_info=True)


@router.get("/health")
def health() -> Dict[str, Any]:
    try:
        mod = _load_agent_half()
        return {
            "ok": True,
            "plugin": "tastecheck-hermes",
            "vendor_manifest_sha256": mod._file_sha256(mod.VENDOR_MANIFEST),  # noqa: SLF001
            **mod.build_identity(),
        }
    except Exception as exc:  # a broken install reports itself; it never 500s
        log.warning("tastecheck health failed: %s", exc, exc_info=True)
        return {"ok": False, "plugin": "tastecheck-hermes",
                "error": f"plugin could not load ({type(exc).__name__})"}


@router.post("/roll-audit", response_model=RollAuditResponse)
def roll_audit(req: RollAuditRequest) -> RollAuditResponse:
    """Audit one rolled column. Fail closed: every failure is a HOLD verdict."""
    started = time.time()
    target: Optional[str] = None
    try:
        deps = _relative_subresources(req.html)
        if deps:
            return _hold("column is not self-contained: relative subresources "
                         f"({', '.join(deps[:5])}) cannot be audited from srcdoc; inline them or audit the built page",
                         kind="refused")
        if not _audit_lock.acquire(timeout=_LOCK_WAIT_S):
            return _hold("gate busy: another roll audit is running; retry when it finishes", kind="busy")
        try:
            mod = _load_agent_half()
            root = mod._data_dir() / "roll-audits"  # noqa: SLF001 — same package, by design
            root.mkdir(parents=True, exist_ok=True)
            # Unique per request even within one second; the timestamp prefix keeps
            # name order equal to age order for pruning.
            out_dir = Path(tempfile.mkdtemp(prefix=time.strftime("%Y%m%d-%H%M%S-"), dir=root))
            page_dir = out_dir / "page"
            page_dir.mkdir()
            column = page_dir / "column.html"
            column.write_text(req.html, encoding="utf-8")
            target = str(column)
            _prune_roll_files(root, active=out_dir)
            # audit() is the single ledger writer (source="roll-audit"); the column is
            # served from its own directory, never from the session workspace.
            res = mod.audit(target, source="roll-audit", serve_root=page_dir)
        finally:
            _audit_lock.release()

        duration_ms = int((time.time() - started) * 1000)
        data = res.get("data") if isinstance(res.get("data"), dict) else {}
        raw = data.get("holdReasons") or []
        raw = raw if isinstance(raw, list) else [raw]
        reasons = [str(r)[:200] for r in raw][:10]
        outcome = res.get("outcome")
        if outcome == "SHIP" and res.get("verdict") == "SHIP" and res.get("ok"):
            verdict, ok, kind = "SHIP", True, "verdict"
        else:
            verdict, ok = "HOLD", False
            # Only a decided HOLD is a verdict; ERROR (tool, evidence, ledger) is not.
            kind = "verdict" if outcome == "HOLD" else "error"
            if not reasons:
                reasons = [str(res.get("error") or "audit did not produce evidence")[:200]]
        return RollAuditResponse(
            ok=ok, verdict=verdict, kind=kind, hold_reasons=reasons,
            evidence_dir=res.get("evidence_dir"), target=target,
            duration_ms=duration_ms,
            error=None if ok else (res.get("error") or None),
            persistence=res.get("persistence"),
            ledger_error=res.get("ledger_error"),
        )
    except Exception as exc:  # health: any failure is a HOLD, never a 500-SHIP ambiguity
        log.warning("tastecheck roll-audit failed: %s", exc, exc_info=True)
        return _hold(f"roll audit failed: {exc}", target)


# ---------------------------------------------------------------------------
# Read-only workspace files for a REMOTE Desktop.
#
# When Hermes Desktop drives a remote gateway, the session workspace lives on
# the gateway host and the Desktop's own ``ctx.files`` (Electron-local) can
# never reach it. These four endpoints give the Taste Roll pane the same
# read-only shapes as ``ctx.files`` (``{ok: true, ...}`` or
# ``{ok: false, error, message}``), confined hard:
#   * the caller's ``cwd`` is only a REQUEST: the server authorizes it against
#     its own allowlist. With ``files_allowed_roots`` set (plugin settings: a
#     list of absolute directories) the workspace must lie inside one of them;
#     unset, the allowlist is the gateway user's home (legacy behavior, logged
#     once as a warning). Either way the root may never be, contain, or lie
#     inside a protected root: the CONFIGURED Hermes home, this plugin's data
#     dir, or ~/.ssh ~/.gnupg ~/.aws ~/.kube ~/.docker ~/.config;
#   * every path is relative, has no ``..`` or hidden (dot) part, and must
#     resolve (symlinks followed) inside that root and outside every protected
#     root;
#   * only ``.html`` / ``.htm`` / ``.css`` files can be stat'ed or read, at
#     most 4 MiB, read through ONE file descriptor opened component by
#     component beneath the root without following any symlink, and verified
#     (regular file, size) before any byte is returned; listings name files
#     and directories only, never contents, skip hidden entries and stop at 2,000.
# No writes, no other file types, no paths outside the workspace.
# ---------------------------------------------------------------------------

_FILE_EXTS = (".html", ".htm", ".css")
_MAX_READ = 4 * 1024 * 1024
_MAX_LIST = 2000
_SECRET_DIRS = (".ssh", ".gnupg", ".aws", ".kube", ".docker", ".config")
_ROOTS_WARNED = False


class FilesRequest(BaseModel):
    cwd: str = Field(..., min_length=1, max_length=4096)
    path: str = Field(default="", max_length=4096)


def _file_err(error: str, message: str) -> Dict[str, Any]:
    return {"ok": False, "error": error, "message": message}


def _hermes_home() -> Path:
    """The CONFIGURED Hermes home (profile-aware when Hermes is importable)."""
    try:
        from hermes_constants import get_hermes_home  # type: ignore

        return Path(get_hermes_home()).resolve()
    except Exception:
        pass
    env = os.environ.get("HERMES_HOME")
    return Path(env).resolve() if env else (Path.home() / ".hermes").resolve()


def _protected_roots() -> list:
    home = Path.home().resolve()
    roots = [_hermes_home()]
    try:
        roots.append(_load_agent_half()._data_dir().resolve())  # noqa: SLF001
    except Exception:
        log.debug("tastecheck files: plugin data dir unknown", exc_info=True)
    roots.extend(home / d for d in _SECRET_DIRS)
    return roots


def _overlaps(a: Path, b: Path) -> bool:
    return a == b or b in a.parents or a in b.parents


def _allowed_roots() -> list:
    """Server-side allowlist: ``files_allowed_roots`` from the plugin settings, else
    the gateway user's home (legacy, warned once)."""
    global _ROOTS_WARNED
    configured: Any = None
    try:
        mod = _load_agent_half()
        ctx = getattr(mod, "_ctx", None)
        configured = (ctx.get_config("files_allowed_roots", None) if ctx is not None
                      else mod._settings_from_config().get("files_allowed_roots"))  # noqa: SLF001
    except Exception:
        log.debug("tastecheck files: settings unavailable", exc_info=True)
    if isinstance(configured, str):
        configured = [configured]
    if isinstance(configured, list) and configured:
        return [Path(os.path.expanduser(c)).resolve() for c in configured
                if isinstance(c, str) and os.path.isabs(os.path.expanduser(c))]
    if not _ROOTS_WARNED:
        _ROOTS_WARNED = True
        log.warning("tastecheck files: files_allowed_roots is not set; remote Desktop reads are allowed in any "
                    "non-protected workspace under the gateway user's home. Set files_allowed_roots to narrow it.")
    return [Path.home().resolve()]


def _workspace_root(cwd: str) -> Path:
    """The authorized, resolved workspace root, or ValueError with a refusal code."""
    if not os.path.isabs(cwd) or "\x00" in cwd:
        raise ValueError("bad-path")
    root = Path(cwd).resolve()
    home = Path.home().resolve()
    allowed = _allowed_roots()
    if root == home or not any(root == a or a in root.parents for a in allowed):
        raise ValueError("outside-home")
    if any(_overlaps(root, p) for p in _protected_roots()):
        raise ValueError("protected")
    try:
        rel = root.relative_to(home).parts
    except ValueError:
        rel = ()
    if any(part.startswith(".") for part in rel):
        raise ValueError("protected")
    if not root.is_dir():
        raise ValueError("not-found")
    return root


def _confined(root: Path, rel: str) -> Path:
    """``root/rel`` resolved and proven inside ``root``; ValueError otherwise."""
    rel = (rel or "").strip()
    if rel.startswith("/") or "\\" in rel or "\x00" in rel:
        raise ValueError("bad-path")
    parts = [p for p in rel.split("/") if p not in ("", ".")]
    if any(p == ".." or p.startswith(".") for p in parts):
        raise ValueError("bad-path")
    target = root.joinpath(*parts).resolve() if parts else root
    if target != root and root not in target.parents:
        raise ValueError("outside-workspace")
    if any(_overlaps(target, p) for p in _protected_roots()):
        raise ValueError("protected")
    return target


_OPEN_FILE_FLAGS = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
_OPEN_LIST_FLAGS = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_DIRECTORY", 0)
# A directory on the way in is opened with O_PATH where the platform has it (Linux): a
# handle on the entry itself that needs no read permission on the directory, only the
# search permission every lookup already needs. O_NOFOLLOW stays, and _open_dir checks
# the type, so a symlink is refused even where O_PATH opens the symlink itself.
_OPEN_DIR_FLAGS = ((getattr(os, "O_PATH", None) or os.O_RDONLY)
                   | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_DIRECTORY", 0))


def _open_dir(dir_fd: Optional[int], name: str, flags: int = _OPEN_DIR_FLAGS) -> int:
    """A descriptor on the directory ``name``, relative to the directory descriptor
    *dir_fd* (``None``: an absolute path), which is closed only when that open succeeds.
    ``O_NOFOLLOW`` refuses a symlink at the open (``ELOOP`` or ``ENOTDIR``)."""
    fd = os.open(name, flags, dir_fd=dir_fd)
    try:
        if not stat_mod.S_ISDIR(os.fstat(fd).st_mode):
            raise OSError(errno.ENOTDIR, "Not a directory", name)
    except BaseException:
        os.close(fd)
        raise
    if dir_fd is not None:
        os.close(dir_fd)
    return fd


def _walk_beneath(root: Path, target: Path) -> tuple[int, str]:
    """``(dir_fd, name)``: the descriptor of ``target``'s directory and the last
    component of ``target``. No step looks a path up by absolute name.

    ``root`` is resolved, so every component of it names a real directory. The walk
    starts at ``/`` and opens each component of ``root``, then each directory of
    ``target`` below it, relative to the descriptor of the directory before it with
    ``O_NOFOLLOW``. A directory anywhere above the workspace that is renamed away and
    replaced by a symlink after the path checks therefore fails the walk (``ELOOP``
    for the file, ``ENOTDIR`` for a directory component) instead of redirecting it to
    what the symlink points to. The caller closes the descriptor.
    """
    fd = _open_dir(None, root.anchor)
    try:
        for part in root.parts[1:]:
            fd = _open_dir(fd, part)
        *dirs, name = target.relative_to(root).parts or (".",)
        for part in dirs:
            fd = _open_dir(fd, part)
    except BaseException:
        os.close(fd)
        raise
    return fd, name


def _open_beneath(root: Path, target: Path, flags: int = _OPEN_FILE_FLAGS) -> int:
    """One read-only descriptor on ``target``, reached through ``_walk_beneath``:
    it can only be an entry of a directory under ``root``, and nothing is looked up
    by name a second time."""
    dir_fd, name = _walk_beneath(root, target)
    try:
        return os.open(name, flags, dir_fd=dir_fd)
    finally:
        os.close(dir_fd)


def _symlink_refusal(exc: OSError) -> Optional[Dict[str, Any]]:
    """The ``outside-workspace`` refusal when a walk or an open met a symlink where a
    directory or a regular file was required; ``None`` for every other error."""
    if exc.errno in (errno.ELOOP, errno.ENOTDIR):
        return _file_err("outside-workspace", "That path is outside the session workspace.")
    return None


def _read_pinned(root: Path, target: Path) -> Dict[str, Any]:
    """Read through ONE fd opened beneath the root without following any symlink
    (``_open_beneath``), verified to be a regular file, bounded read (a file that
    grows after the size check is cut at the cap and refused)."""
    try:
        fd = _open_beneath(root, target)
    except OSError as exc:
        if refusal := _symlink_refusal(exc):
            return refusal
        raise
    try:
        st = os.fstat(fd)
        if not stat_mod.S_ISREG(st.st_mode):
            return _file_err("not-found", "No such file in the workspace.")
        if st.st_size > _MAX_READ:
            return _file_err("too-large", "File is larger than 4 MiB.")
        chunks, total = [], 0
        while total <= _MAX_READ:
            b = os.read(fd, min(1 << 16, _MAX_READ + 1 - total))
            if not b:
                break
            chunks.append(b)
            total += len(b)
        if total > _MAX_READ:
            return _file_err("too-large", "File is larger than 4 MiB.")
        text = b"".join(chunks).decode("utf-8", errors="replace")
        return {"ok": True, "mtimeMs": int(st.st_mtime * 1000), "size": total, "text": text}
    finally:
        os.close(fd)


def _files_call(req: FilesRequest, op: str) -> Dict[str, Any]:
    if os.name == "nt":
        return _file_err("unsupported", "Remote workspace reads are POSIX-only.")
    try:
        root = _workspace_root(req.cwd)
    except ValueError as exc:
        return _file_err(str(exc), "Taste Roll can only read an allowlisted session workspace under your home "
                                   "folder (see files_allowed_roots), never Hermes data or secrets folders.")
    if op == "root":
        return {"ok": True, "path": str(root)}
    try:
        target = _confined(root, req.path)
    except ValueError as exc:
        return _file_err(str(exc), "That path is outside the session workspace.")
    try:
        if op == "list":
            if not target.is_dir():
                return _file_err("not-found", "No such folder in the workspace.")
            try:
                dir_fd = _open_beneath(root, target, _OPEN_LIST_FLAGS)
            except OSError as exc:
                if refusal := _symlink_refusal(exc):
                    return refusal
                raise
            entries = []
            truncated = False
            try:
                # scandir(fd) leaves the descriptor open; it is closed here.
                with os.scandir(dir_fd) as it:
                    for child in it:
                        if child.name.startswith("."):
                            continue
                        try:
                            is_dir = child.is_dir()
                        except OSError:
                            continue
                        if not is_dir and not child.name.lower().endswith(_FILE_EXTS):
                            continue
                        if len(entries) >= _MAX_LIST:
                            truncated = True
                            break
                        entries.append({"name": child.name, "isDirectory": is_dir})
            finally:
                os.close(dir_fd)
            entries.sort(key=lambda e: e["name"])
            return {"ok": True, "entries": entries, "truncated": truncated}
        if op == "stat":
            try:
                dir_fd, name = _walk_beneath(root, target)
                try:
                    # No follow: the entry itself must not be a symlink either.
                    st = os.stat(name, dir_fd=dir_fd, follow_symlinks=False)
                finally:
                    os.close(dir_fd)
            except FileNotFoundError:
                return {"ok": True, "exists": False}
            except OSError as exc:
                if refusal := _symlink_refusal(exc):
                    return refusal
                raise
            if stat_mod.S_ISLNK(st.st_mode):
                return _file_err("outside-workspace", "That path is outside the session workspace.")
            if stat_mod.S_ISDIR(st.st_mode):
                return {"ok": True, "exists": True, "isDirectory": True}
            if not target.name.lower().endswith(_FILE_EXTS):
                return _file_err("refused", "Taste Roll reads only HTML and CSS files.")
            return {"ok": True, "exists": True, "isDirectory": False,
                    "mtimeMs": int(st.st_mtime * 1000), "size": st.st_size}
        if op == "read":
            if not target.is_file():
                return _file_err("not-found", "No such file in the workspace.")
            if not target.name.lower().endswith(_FILE_EXTS):
                return _file_err("refused", "Taste Roll reads only HTML and CSS files.")
            return _read_pinned(root, target)
    except OSError as exc:
        return _file_err("io-error", f"{type(exc).__name__}")
    return _file_err("bad-op", "unknown operation")


@router.post("/files/root")
def files_root(req: FilesRequest) -> Dict[str, Any]:
    """The authorized workspace root for ``cwd`` (or a refusal code)."""
    return _files_call(req, "root")


@router.post("/files/list")
def files_list(req: FilesRequest) -> Dict[str, Any]:
    """Directory entries: names only; .html/.htm/.css files and folders; no hidden."""
    return _files_call(req, "list")


@router.post("/files/stat")
def files_stat(req: FilesRequest) -> Dict[str, Any]:
    """Existence, type, size and mtime of one workspace path."""
    return _files_call(req, "stat")


@router.post("/files/read")
def files_read(req: FilesRequest) -> Dict[str, Any]:
    """The text of one .html/.htm/.css file (at most 4 MiB) inside the workspace."""
    return _files_call(req, "read")
