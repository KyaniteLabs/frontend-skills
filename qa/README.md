# Operator-path QA

`operator-paths.yaml` is the reviewed, fixed operator-path catalog. Its stable IDs retain all 23 paths from the Product QA v0 catalog; C8 adds a fail-closed invalid profile-import check. `REQUIRED_PATH_IDS` in `catalog.mjs` is the single list of required IDs (all 24, including C8); `test-catalog.mjs` imports it rather than keeping its own copy.

The catalog file is a deliberate, hand-rolled YAML subset parsed by `catalog.mjs`, not a general YAML parser: top-level `key: scalar` lines, one `paths:` block sequence of `  - key: value` / `    key: value` entries, `#` comments, and JSON-compatible scalars (double-quoted strings, single-quoted strings, inline `[...]` arrays, numbers, `true`/`false`/`null`). Anything else (anchors, multi-line strings, nested maps, flow maps) fails parsing on purpose. Extend the parser and its tests before using new syntax.

From a clean checkout, install the locked project dependencies and run:

```bash
npm ci
qa/run.sh
```

## Isolation

The runner requires Node 22+, Bash for the shell-installer cases, and Chromium/Chrome for browser/audit cases. It uses Playwright from the lockfile for the page paths and the selected installed browser for the ship gate; if no browser executable is on `PATH`, it also checks Playwright's installed Chromium. `TASTECHECK_CHROME` or `CHROME_PATH` can select the browser executable.

Installer, CLI, profile and audit commands run with a per-path empty `HOME`/`USERPROFILE`, separate per-path XDG config/data/cache/state directories, and a per-path `TMPDIR`/`TMP`/`TEMP`, all inside a fresh runner-owned temporary workspace outside the checkout. Children get an allowlisted environment only (no inherited `CI`, tokens or profile paths). That workspace is removed when the run ends, including when the runner receives SIGINT (Ctrl-C) or SIGTERM: running child process groups are killed, the browser and static server are closed, and the runner exits 128+signal. The runner never reads or changes the user's profile. UI checks use fresh browser contexts.

The static server binds to loopback only. It serves files from the checkout, refuses any dot-path segment (for example `/.git/config` or `/.env`) with HTTP 403, refuses symlinks that leave the checkout, and serves a directory only through its `index.html`; a directory without one is HTTP 404, never a listing.

## Chrome sandbox

Audit paths (G1, G2) and Playwright run the sandboxed Chrome launch by default; the runner does not force `CI=1`. It switches to no-sandbox mode only when the host cannot run the sandbox:

- `QA_NO_SANDBOX=1` forces no-sandbox; `QA_NO_SANDBOX=0` forces the sandboxed launch even on a host that looks restricted. Any other value is an error.
- Running as root selects no-sandbox (cdp-qa always disables the sandbox for root).
- On Linux, `kernel.apparmor_restrict_unprivileged_userns=1`, `kernel.unprivileged_userns_clone=0` or `user.max_user_namespaces=0` selects no-sandbox, because Chrome's sandbox needs unprivileged user namespaces there.

No-sandbox mode is delivered to `cdp-qa.mjs` as `CI=1` (its `SANDBOX_OFF` switch) and to Playwright as `--no-sandbox`. The audit paths assert that `evidence.browser.sandbox` matches the chosen mode. A browser wrapper script that adds `--no-sandbox` by itself cannot be detected this way.

## Timeouts

Every child command runs in its own process group with a runner-owned timeout (120 s, 180 s for audits). On timeout the whole group receives SIGTERM, then SIGKILL after 5 s, so `bin/tastecheck.mjs`, `cdp-qa.mjs` and Chromium are all terminated. A timed-out or signal-killed child is never treated as an exit code: the path is `FAIL` with `failure_kind` `TIMEOUT` (or `SIGNAL`), so a timeout cannot satisfy G2's expected HOLD exit 1.

## Results

Each catalog entry prints `PASS`, `FAIL`, or `BLOCKED`. A path passes only if it returns normally; any throw, including `throw undefined` or a bare `Promise.reject()`, is a `FAIL`. Every `FAIL` records a `failure_kind`: `CHECK` (an assertion), `TIMEOUT`, `SIGNAL`, or `ERROR`. Every path gets a transcript, including command output and assertions.

The runner writes `summary.json`, `transcripts/<ID>.log`, and required evidence under the report directory; it does not put HOME/XDG/TMPDIR trees there. Choose the directory with `qa/run.sh --out <new-directory>` (or `--out=<dir>`), or with the `QA_OUT_DIR` environment variable; `--out` wins over `QA_OUT_DIR`, and the default is a new `tastecheck-qa-<run-id>` directory under the OS temporary directory. The directory must be empty or not yet exist. `--out` without a value is a usage error.

`summary.json` (schema version 3) records:

- `checkout.revision`, `checkout.ref`, `checkout.dirty`, and `checkout.kind`: the actual Git checkout provenance at the end of the run. `catalog_source_revision` separately identifies the historical source revision recorded by the fixed catalog, not the revision tested by this run.
- `binary`: the `tastecheck` entry point that ran (`path`, `source` = `checkout` or `external`, `sha256`).
- `engine_digests`: SHA-256 of `skills/tastecheck-pass/assets/cdp-qa.mjs` and `skills/tastecheck-pass/assets/gate-audit.js` (`null` if absent).
- `browser` and `browser_sandbox` (`mode`, `reason`, and the Linux `host_facts` read).
- `passed`, `failed`, `blocked`, `timed_out`, and per-path `results`.

Any FAIL or BLOCKED makes the runner exit nonzero (1 for failure, 2 when only blocked paths remain).

`npm run test:qa-catalog` runs `qa/test-catalog.mjs` (catalog syntax, required IDs, path metadata, repository fixtures) and `qa/test-runner.mjs` (provenance, isolated state, the status machine, child timeout and process-group kill, static-server path policy, sandbox-mode selection, and argument parsing). It is also part of `npm run test:structural`; it does not run the browser operator paths. Those require `qa/run.sh`.
