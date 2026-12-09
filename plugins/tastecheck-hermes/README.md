# Tastecheck for Hermes (native plugin)

**Frontend ship gate** — before UI work is called done, audit the real rendered page in headless Chrome and get a fail-closed **SHIP / HOLD** verdict with evidence. Runs the Tastecheck CLI (version: `vendor/tastecheck/package.json`) from files vendored inside this plugin and verified against `vendor/MANIFEST.json` before every run. `tastecheck_version`, `/tastecheck version` and `GET /health` report the plugin version, the vendor-manifest digest and the browser-driver digest, so you can tell exactly which build ran.

| Surface | What it does |
|---|---|
| `pre_tool_call` | **Hard completion gate.** Vetoes `kanban_complete` / `kanban_request_review` calls that *declare* frontend work until a fresh, signed SHIP covers it. See [Completion gate](#completion-gate). |
| `pre_llm_call` | Advisory only: when a message claims frontend/UI work is done, injects a ship-gate brief. Words never block anything. |
| `/tastecheck audit\|profile\|version\|status\|help` | Gateway-safe by default: `audit` and `profile` refused on messaging surfaces unless `allow_audit_slash_on_gateway: true`. `status` shows only the active workspace's last ten verdicts, URLs without credentials, query or fragment, and on messaging surfaces file names instead of absolute paths. |
| `tastecheck_audit` | SHIP/HOLD browser audit of an http(s) URL or an HTML page/dir inside the session workspace; evidence.json + screenshots under plugin-data. Records the verdict in the signed ledger. |
| `tastecheck_profile` / `tastecheck_version` | Read-only taste profile (`show`/`export`) / CLI version |
| Skill `tastecheck-hermes:tastecheck` | Claim → audit → verdict-first report workflow |
| Desktop half (`desktop/plugin.js`, id `tastecheck-hermes`) | **Taste Roll**: a composer button AND a command-palette entry (⌘K) that restyles YOUR own page — the ACTIVE file when the host exposes a supported active-file seam (no Hermes Desktop build does today, SDK-audited 2026-11-08; the missing seam is a recorded host prerequisite), else the newest-edited HTML of the session workspace honestly labeled as a fallback pick with an explicit tap-a-file handoff in the strip (never `tasteroll.html`, never a sibling project) — into accumulating comparison columns in a stable workspace pane (`tastecheck:tasteroll`, `host.openWorkspace` feature-detected before any side effect). Each column is sandboxed exactly like the built-in preview frame, carries its roll id, and is **gated live**: its exact srcdoc goes to `POST /api/plugins/tastecheck-hermes/roll-audit` and the column header is stamped **SHIP/HOLD** with reasons. Fail closed: no SHIP stamp without a real SHIP verdict. Audits run one at a time per pane; a busy gate, a refused column or an error is stamped GATE BUSY / NOT AUDITABLE / NOT AUDITED with a Retry button, never a permanent HOLD, and never teaches the taste learner (only real verdicts do). One polite live region announces only the column that changed. Column verdicts never satisfy the completion gate. A column whose page needs relative files (a relative image, a linked stylesheet) is refused, naming them, because a srcdoc copy can't load them; inline them or audit the built page. **Keep / Pass:** every column has one-tap Keep and Pass buttons, then an optional reason chip (Colour, Type, Layout, Mood); the next rolls lean toward what you kept. One roll in ten stays random, and the strip shows kept rates for tuned vs random rolls; if tuned rolls do clearly worse, the learner rolls itself back and says so. It only picks seeds — it never touches contrast floors or the gate. Reset taste from the strip or ⌘K. **Resonant Field themes:** the same plugin ships the six Resonant Field themes and their Appearance card. Rolled columns are painted in a Resonant Field preset's colours, and picking a preset or tuning the custom theme teaches the same taste as Keep/Pass. Once you lean toward one, a "Resonant Field · Your taste" theme appears in the list; it never switches your theme for you. The themes need Hermes Desktop 0.23.0 or newer; TasteCheck itself still runs from 0.21.6. On an older Desktop, or any build missing a piece the theme uses (themes area, theme switching, Appearance components), the themes stay off and you get Taste Roll alone. Opt-in via Capabilities ▸ Plugins. |
| Dashboard API (`dashboard/plugin_api.py`) | Six endpoints under `/api/plugins/tastecheck-hermes/`, all behind the Hermes dashboard's own authentication: `GET /health` (build identity), `POST /roll-audit` (audit one rolled column; fail-closed; typed `kind` = `verdict` \| `busy` \| `refused` \| `error`, plus `persistence` and `ledger_error`), and the **read-only workspace file endpoints** `POST /files/root`, `/files/list`, `/files/stat`, `/files/read` (remote Desktop only; see [Disclosure](#disclosure)). Loads the agent half **by path** so there is one audit implementation and one settings source. |

### Desktop half

- **Taste Roll**: a composer button AND a command-palette entry (⌘K) that restyles YOUR own page — the ACTIVE file when the host exposes a supported active-file seam (no Hermes Desktop build does today, SDK-audited 2026-11-08; the missing seam is a recorded host prerequisite), else the newest-edited HTML of the session workspace honestly labeled as a fallback pick with an explicit tap-a-file handoff in the strip (never `tasteroll.html`, never a sibling project) — into accumulating comparison columns in a stable workspace pane (`tastecheck:tasteroll`, `host.openWorkspace` feature-detected before any side effect).
- Each column is sandboxed exactly like the built-in preview frame, carries its roll id, and is **gated live**: its exact srcdoc goes to `POST /api/plugins/tastecheck-hermes/roll-audit` and the column header is stamped **SHIP/HOLD** with reasons.
- Fail closed: only a real SHIP verdict stamps SHIP. Audits are queued one at a time per pane. A busy gate, a refused column or an error leaves the column **not audited** (GATE BUSY / NOT AUDITABLE / NOT AUDITED, dashed stamp) with a keyboard-accessible **Retry**; it is never a permanent HOLD and never teaches the taste learner — only `kind: "verdict"` responses do.
- One pane-level polite live region announces the column that just changed; column stamps carry no live region of their own.
- Column verdicts never satisfy the completion gate.
- A column whose page needs relative files (a relative image, a linked stylesheet) is refused, naming them, because a srcdoc copy can't load them; inline them or audit the built page.
- Opt-in via Capabilities ▸ Plugins.

## Completion gate

A completion is gated only when it **declares** frontend work, in one of three ways:

1. **Structured artifacts** — values in `args.target|targets|artifacts|paths` or `metadata.target|targets|artifacts|paths|changed_files|files`: strings, lists, or objects with a `path`, `file`, `url`, `target`, `href` or `src` key (`[{"path": "index.html"}]`). Renderable: `.html`/`.htm`/`.xhtml`, a directory with `index.html`, an http(s) URL. Frontend sources: `.css .scss .sass .less .tsx .jsx .vue .svelte .astro .js .mjs .cjs .ts .mts .cts`. Other files (`README.md`, `server.py`) are ignored. Script suffixes (`.js .mjs .cjs .ts .mts .cts`) can be frontend or backend: they are gated unless the completion says `metadata.tastecheck: false` (or `"exempt"`/`"backend"`), which exempts those script files only — never pages or styles.
2. **Explicit flag** — `metadata.tastecheck: true` (or `metadata.frontend: true`).
3. **Card marker** — the kanban card carries the `tastecheck-hermes:tastecheck`, `tastecheck` or `tastecheck-pass` skill, or a body line `tastecheck: required`. Read with a read-only (`mode=ro`) connection to the board the call names (`args.board`), card identity resolved like the completion tool: args id → hook id → `HERMES_KANBAN_TASK` (the env id only in a dispatcher-owned worker, never in a delegated child or a cron run beside one). 

Every completion is classified **required**, **exempt** or **indeterminate**. Indeterminate is held, with a reason: a non-empty artifact value the gate cannot read (an object without one of the keys above, a number, a mapping of file names), a card whose board database is missing or unreadable, a Hermes runtime whose kanban module cannot be imported, or any internal error while classifying a completion call. Summaries, card titles and JSON keys are never scanned for vocabulary.

Release rules (fail closed):

- **Each declared page/URL** needs its own latest-wins fresh SHIP (a newer HOLD revokes it). Local pages: the page bytes AND every file the loopback server sent during that audit must be unchanged. URLs: the SHIP must be recorded in the same workspace and be younger than `gate_url_ship_ttl_seconds` (default 30 min), since a URL's content cannot be hashed.
- **Each declared source file** must exist inside the workspace and be covered by a valid SHIP, by content wherever possible: it was served during that audit with the same bytes, or (compiled sources such as `.tsx`/`.ts`) it is listed with the same sha256 in the **source manifest** that audit snapshotted before the browser started (frontend sources under the served root, no hidden dirs or `node_modules`, at most 2,000 files; stored in the evidence dir and bound by a digest inside the signed ledger entry). Only a source no manifest holds falls back to time: last modified before the newest SHIP audit started, compared at sub-second precision.
- **Flag or marker only:** every page/loopback URL audited in this workspace is considered; any latest HOLD blocks, and at least one valid SHIP is required.
- Only signed entries written by `audit()` count. ERROR outcomes (tool failure, invalid evidence, identity mismatch, page changed mid-audit) neither release nor revoke; a mistyped path records nothing. Taste Roll column verdicts never count. An unreadable ledger blocks.
- **Latch:** if a verdict cannot be written to the ledger, that (workspace, target) is latched closed. The latch is updated under the ledger's cross-process lock in the same transaction as the ledger write, survives restarts, and is cleared **only** by a later recorded SHIP or HOLD for the same workspace and target — never by an ERROR (so SHIP → lost HOLD → ERROR cannot reopen the old SHIP; the rule is proved in `verification/lean` in the repository). Identical URLs in two workspaces have separate latches. Unreadable latch data holds the gate for every target until the file is repaired or moved aside.
- **URL identity:** ledger rows store a URL sanitized (no userinfo, query or fragment) plus a keyed HMAC fingerprint of the exact URL, which is what the gate matches on.

**Ledger integrity, honestly:** entries are HMAC-SHA256 signed with a per-profile key (`plugin-data/tastecheck-hermes/ledger.key`, mode 0600). That defeats an agent hand-editing `verdict_ledger.json` with a file tool. It does not stop code running as your OS user that deliberately reads the key — nothing inside a same-user plugin can. **Residual risk:** any process running as your OS user can read `ledger.key` and forge a signed SHIP entry; the 0600 mode only keeps other OS users out. Moving the key to the OS keyring is deferred (it would not change this, since the same user can ask the keyring too, and it adds a platform-specific dependency).

## Install

```bash
hermes plugins install KyaniteLabs/tastecheck/plugins/tastecheck-hermes
hermes plugins enable tastecheck-hermes
```

The subdirectory travels **inside the identifier** (`owner/repo/subdir`). `hermes plugins
install` has no `--subdir` flag in the supported range (`>=0.21.6`): passing one exits 2
with `unrecognized arguments`. For a reproducible install, pin the commit — `--ref`
takes one immutable 40-character SHA:

```bash
hermes plugins install KyaniteLabs/tastecheck/plugins/tastecheck-hermes --ref <40-char-commit-sha>
```

The plugin has **one identity everywhere** — folder, `plugin.yaml` name, dashboard
manifest and desktop id are all `tastecheck-hermes`. That is load-bearing: the
gateway mounts (and consent-gates) backend routes under the dashboard manifest
name, so a plugin whose agent-half name differs from its dashboard/desktop id
would install "enabled" but 404 every `/api/plugins/<id>/` call. One name, one
`plugins.enabled` entry, both halves live.

Requires **Node ≥ 22** and a local **Chrome / Chromium** (set `CHROME_PATH` or `TASTECHECK_CHROME` to pick one explicitly; both pass the scrubbed child env). The desktop half loads from the same install (`<hermes home>/plugins/tastecheck-hermes/desktop/plugin.js`) and appears in Desktop ▸ Capabilities ▸ Plugins, off until you enable it.

## Disclosure

- **Code it runs:** `vendor/tastecheck/` holds the exact CLI files it needs (`bin/tastecheck.mjs`, `bin/profile.mjs`, `tools/lib/main-entry.mjs`, `package.json`, the CDP audit runner and its in-page probe — about 150 KB, plain JavaScript, no dependencies). Every file is checked against the sha256 in `vendor/MANIFEST.json` before each run; a missing or modified file refuses to run. Nothing is downloaded, no npm, no lifecycle scripts. `node tools/hermes/sync-plugin-vendor.mjs --check` (CI) keeps the copy identical to the repository source. Override with `tastecheck_command` (e.g. `tastecheck` after a global install).
- **Network:** `audit` opens the page in headless Chrome. A local page is served read-only from the session workspace over `http://127.0.0.1:<random port>` for the length of that one audit (hidden paths, traversal, symlinks out of the workspace, non-web file types and foreign Host headers are refused; data-shaped files — `.json .map .webmanifest .txt .xml` — are served only from the audited page's own directory tree); the browser never gets `file://` access. The page may make its own network requests. **Link checks are off by default:** the CLI would otherwise GET up to 25 same-origin `<a href>` targets to check for 404s; the plugin passes `--no-link-fetch` unless `fetch_links: true`, and the evidence records `linkFetch`. JavaScript dialogs (`alert`/`confirm`/`prompt`) are dismissed, never accepted. Tastecheck sends no telemetry. The desktop half makes no network calls of its own.
- **Requests from the audited page:** the page is untrusted. Headless Chrome is launched through a small local filtering proxy, and every request the page makes (fetch, XHR, images, iframes, Web Workers, WebSocket handshakes, redirects) to a loopback, link-local or private-network host (`127.0.0.0/8`, `::1`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `100.64/10`, `fc00::/7`, `fe80::/10`, `localhost`, `*.local`, `*.internal`, single-label names) is refused, except the one origin being served. The proxy also refuses a public hostname whose DNS answer is private. Refused requests appear in `evidence.json` as `net::ERR_ACCESS_DENIED`, `403` or `blocked WebSocket <url>`, and fail the resources probe, so the verdict is HOLD. Public hosts are untouched. Measured with real Chrome: a page on `127.0.0.1` that tries a WebSocket to a second loopback port by six routes (direct, host name, `WebSocket.prototype.constructor`, iframe, fresh iframe, Worker) causes 0 handshakes on that server. Not covered: the served origin itself.
- **Filesystem:** nothing is written into your project. Audit evidence (last 20 runs), the signed verdict ledger and its key, and the taste profile (`TASTECHECK_PROFILE`) live under `<HERMES_HOME>/plugin-data/tastecheck-hermes/` (per profile). A profile from the pre-0.2.0 `plugin-data/tastecheck/` dir is copied over once; the old directory is left alone. Retention keeps the newest 20 audits **older than a grace window (2× the CLI timeout, min 10 min)**. Tool results over 20k chars are returned as bounded JSON (`truncated: true`) with the full result under `results/`. Ledger and latch writes share one file lock with a bounded wait (30 s, then an error instead of a hang); an unreadable ledger is moved aside to `verdict_ledger.json.corrupt-<ts>-<pid>` with a warning, never silently replaced, and only the newest five such backups are kept.
- **Remote Desktop:** when Hermes Desktop drives a gateway on another machine, the Taste Roll pane reads the session workspace through this plugin's own read-only endpoints `POST /files/root`, `/files/list`, `/files/stat` and `/files/read` instead of a local folder grant. The `cwd` a caller sends is only a request; the server authorizes it against its own allowlist: `files_allowed_roots` (recommended) or, when unset, the gateway user's home (a warning is logged once). The root may never be, contain or sit inside a protected root — the **configured** Hermes home (by path, whatever it is named), this plugin's data dir, or `~/.ssh ~/.gnupg ~/.aws ~/.kube ~/.docker ~/.config` — and no part of it may be hidden. Paths cannot leave it (no `..`, no hidden components, symlinks resolved), listings skip hidden entries and stop at 2,000, and only `.html`, `.htm` and `.css` files up to 4 MiB can be read, through one file descriptor reached from `/` component by component with no symlink followed (every directory above the workspace included, so a directory swapped for a symlink after the check cannot redirect a read, a listing or a stat) and verified (regular file, bounded read) before any byte is returned. POSIX gateways only.
- **Desktop folder grant:** Taste Roll reads your project only through the SDK folder grant (`ctx.files`): no grant, no read. Surface resolution is workspace-scoped and seam-first: a supported active-file seam (feature-detected; none exists in current Hermes Desktop builds — recorded as an unmet host prerequisite) binds the first click to the file you are on, with CSS/non-frontend active files mapping to the nearest HTML in the same workspace (named); with no seam, the newest-edit pick is a FALLBACK, labeled as such in the strip ("no active-file API in this Desktop build") with an explicit tap-a-file handoff — mtime is never claimed to be your active surface. Files outside the session workspace are never read and `tasteroll.html` is never eligible. Column iframes are `sandbox="allow-forms allow-scripts"`, `allow="fullscreen"`, `referrerpolicy="no-referrer"` — opaque origin, exactly the built-in preview frame's posture. Roll history (seeds + file path only) persists in plugin storage.
- **Per-column gate traffic and retention:** each rolled column's srcdoc is POSTed to this plugin's own backend namespace (`/api/plugins/tastecheck-hermes/roll-audit`) and audited with the same vendored CLI + installed browser. The column IS persisted as `column.html` under `<HERMES_HOME>/plugin-data/tastecheck-hermes/roll-audits/<timestamp>/page/` (latest 40 kept) as evidence — plain local files inside your Hermes profile; the sandboxed iframe posture applies to RENDERING, not these files. Delete the `roll-audits` directory to drop them. `dashboard/plugin_api.py` is imported by the gateway's plugin-API loader only when this plugin is enabled.
- **Hermes imports:** public plugin API — `plugins.plugin_storage`, `agent.runtime_cwd.resolve_agent_cwd`, `gateway.session_context.get_session_env`, `hermes_cli.config.load_config_readonly`. Two private imports, disclosed and flagged by the validator: `hermes_cli.kanban_db` (`kanban_db_path` + `get_task`, read-only, only for the card-marker check; wrapped in try/except, so a Hermes change disables the marker rather than breaking the gate's other triggers) and `tools.kanban_tools` (the `_is_delegated_child_context` / `_is_dispatcher_owned_worker` helpers, read-only, only to mirror which card the kanban tool would default to; wrapped in try/except, and if the import or helpers are missing the gate keeps the stricter `HERMES_KANBAN_TASK` default).
- **Local paths:** relative audit targets resolve against the active Hermes session workspace (`resolve_agent_cwd`), not the service's launch dir. Local targets outside that workspace are refused — serve them yourself and audit the URL.
- **Chrome sandbox:** Chrome keeps its sandbox, except when the CLI runs as root or with `CI` set, where Chrome refuses to start sandboxed; there it runs with `--no-sandbox` and the evidence records `browser.sandbox: false`. Don't audit untrusted pages as root.
- **Processes:** the CLI checks for a stray Chrome with `ps` (POSIX) and kills its own tree with `taskkill` on Windows; it touches no other process.
- **Timeouts / browser:** `timeout_seconds` is the overall deadline for one call. The CLI runs in its own process group; on timeout or cancellation the whole tree (CLI → CDP runner → Chrome) is SIGKILLed. Collecting its output afterwards is bounded too (5 s, then a second group kill, the pipes are closed and the error says `kill incomplete`), so a descendant that escaped the group can never hang the tool call. A cold-start Chrome can miss the CLI's 20 s port probe — that one transient is retried once, inside the same deadline, only if at least 20 s remain.
- **Child environment:** exactly these variables are passed when set — `PATH HOME USER LANG LC_ALL TMPDIR TMP TEMP DISPLAY XDG_CACHE_HOME PLAYWRIGHT_BROWSERS_PATH LOCALAPPDATA PROGRAMFILES TASTECHECK_TIMEOUT_MS HTTP_PROXY HTTPS_PROXY NO_PROXY` (and lowercase proxy forms) `CHROME_PATH TASTECHECK_CHROME` — plus `NO_COLOR=1` and `TASTECHECK_PROFILE`. Nothing else, so no API keys or Hermes secrets; `NODE_OPTIONS` is deliberately excluded. `TMPDIR`/`TMP`/`TEMP` point at a fresh `tc-*` directory this plugin creates per run and deletes afterwards, so a killed Chrome never strands its profile. That directory is created under a **short** base: the parent `TMPDIR` when it is at most 50 characters, else `/tmp`. Chrome puts its singleton socket 45 characters under that directory and the path must fit a 107-character Unix socket address (measured on Linux: the browser launches up to 62 characters and aborts at 63), so the base cap keeps the per-run directory at 62 characters or less however long the Hermes process's own `TMPDIR` is.
- **Gateway:** `/tastecheck audit` is refused on messaging surfaces (the dispatcher's `platform`/`source` first, then the session's via `get_session_env`; default-deny for unknown surfaces) unless `allow_audit_slash_on_gateway: true`. Agent tools still work. Replies on messaging surfaces have absolute paths, your home and the workspace path scrubbed. Slash arguments take one target: quote a path with spaces; extra words are an error, never silently dropped.
- **Not exposed:** CLI `install` / `uninstall` / `calibrate`, and profile writes (`accept/reject/forget/import/reset`). To change the profile this plugin reads, point the Tastecheck CLI at the same file:

  ```bash
  TASTECHECK_PROFILE="$HERMES_HOME/plugin-data/tastecheck-hermes/profile.json" \
    npx tastecheck profile accept <tell> --reason "house style" --scope https://example.com
  ```

  `/tastecheck profile show` then shows the change; the next audit applies it.
- **No background jobs;** nothing runs unless a hook matches or you call a tool/slash/click.

## Settings (`plugins.entries.tastecheck-hermes.settings`)

```yaml
plugins:
  entries:
    tastecheck-hermes:
      settings:
        timeout_seconds: 300
```

| Key | Default | Notes |
|---|---|---|
| `tastecheck_command` | `""` | Empty = vendored, hash-verified CLI (recommended). Set e.g. `tastecheck` for a global install. |
| `inject_on_ship` | `true` | pre_llm_call ship-gate brief |
| `allow_audit_slash_on_gateway` | `false` | gateway safety |
| `timeout_seconds` | `240` | overall deadline per CLI call; also sets the retention grace (2×, min 600 s) |
| `gate_completions` | `true` | pre_tool_call completion veto (fail closed) |
| `gate_ship_ttl_seconds` | `21600` | how recent a SHIP of a local page must be |
| `gate_url_ship_ttl_seconds` | `1800` | how recent a SHIP of an http(s) URL must be |
| `fetch_links` | `false` | let the CLI GET up to 25 same-origin links to check for 404s |
| `files_allowed_roots` | `[]` | absolute directories the remote-Desktop `/files/*` endpoints may serve; empty = the gateway user's home (legacy, warned) |

Settings are type-checked: a string `"false"` is false, a non-numeric timeout falls back to the default with a warning.

## Verdict boundary (fail closed)

`SHIP` is returned **only** when the CLI exited 0 AND evidence for *this run's exact target* passes the **closed evidence schema** AND (local pages) the page bytes did not change while the audit ran AND the SHIP was recorded in the ledger. The schema: every required named probe row is present (`coldLoad consoleCold keyboard reflow320 zoom400 tapTargets contrast resources leaks templateSlop`, plus any probe the vendored driver marks required), every status is one of `pass fail warn not_run n/a`, no row failed, no required row is `not_run`, `holdReasons` is an empty list of strings, and the run's own `evidence.json` agrees on verdict and target. No parseable evidence, a missing or foreign target identity, an incomplete or contradictory SHIP, a tool/process error, a timeout, an artifact that changed while the verdict was being recorded, or a ledger write failure are all **HOLD** to the caller and ERROR in the ledger. The result always carries the outcome the ledger holds, plus separate `execution` (completed \| timeout \| failed), `evidence` (valid \| invalid \| missing) and `persistence` (recorded \| failed) states.

## Want it set up for you?

KyaniteLabs installs and configures Hermes Agent setups for a fixed price: <https://kyanitelabs.tech/hermes-setup>

## Tests

```bash
# from the repository root; the plugin itself needs no Python dependencies
uv run --no-project --with pytest==9.2.0 --with fastapi --with pydantic --with hypothesis \
  python -m pytest plugins/tastecheck-hermes/tests -q          # gate, ledger, latch, server, vendor, verdicts
node tools/hermes/sync-plugin-vendor.mjs --check              # vendored CLI == repository source
node --import ./tests/register.mjs --test tests/harness.test.mjs tests/column-gate.test.mjs   # from plugins/tastecheck-hermes/desktop
node --test tests/unified.test.mjs                                # theme merge, from the same folder
node build.mjs --check                                            # plugin.js == src/pane.js + theme/
```

`desktop/plugin.js` is generated. Edit `desktop/src/pane.js`, then run `node build.mjs` and commit both. The theme under `desktop/theme/` is the built Resonant Field plugin, vendored unchanged and pinned by sha256 in `theme/SOURCE.json`.

**Coming from the standalone Resonant Field plugin:** uninstall it first. Two plugins registering the same theme names means Desktop keeps whichever loads first. Custom-theme settings saved by the standalone plugin live under its own plugin id and do not carry over; re-pick your preset or re-tune once.

Python tests run against the Hermes v0.21.6 `gateway/session_context.py` and `agent/runtime_cwd.py`, vendored verbatim under `tests/hermes_runtime/`. `tests/test_gate_dispatch.py` needs an installed Hermes and skips without one; CI installs Hermes v0.21.6 (the floor) and v0.23.1 (current), each pinned by commit, and sets `TASTECHECK_REQUIRE_RUNTIME=1`, which turns that skip into a failure. The desktop harness runs the real `plugin.js` in node against clean-room SDK/react stubs — it proves the plugin's own logic (grant flow, HTML discovery, column accumulation, sandbox attributes, seeded determinism, history restored under a different folder grant), not a live Desktop integration.

## Demo (< 90 s)

See `demo/90-seconds.md` — gate-first, opens on your own project via Taste Roll, ends on the audit verdict. Icon master: `docs/hero/tastecheck-hermes-a1.png` in the repository (kept out of the plugin install).

License: MIT (same as Tastecheck).
