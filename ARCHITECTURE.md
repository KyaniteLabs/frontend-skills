# TasteCheck architecture

```text
agent -> skill + contract / slash command -> direction + UI changes (separate approval)
real rendered artifact -> CDP probes + screenshots -> evidence.json + report.html -> SHIP / HOLD
Hermes completion -> plugin gate -> signed ledger + latch -> allow / hold
source contracts + labeled corpora + release facts + Lean models -> verification / regression gates
```

`skills/` contains procedural context/contracts; `commands/` are entry adapters. [release-facts.json](tools/release/release-facts.json) is the generated inventory source. The [CLI](bin/tastecheck.mjs) dispatches install/uninstall/profile/calibrate and runs [cdp-qa.mjs](skills/tastecheck-pass/assets/cdp-qa.mjs) for `audit`; it ships in the npm package as the `tastecheck` binary. Shell/Node installers link skills into detected agent homes; links point back at the checkout or installed package, so changes there affect consumers.

## Browser harness

The driver launches Chromium with a throwaway profile, behind a local filtering proxy that refuses page requests to loopback and private-network hosts (except the served origin). It drives the page over CDP/WebSocket and runs a fixed list of named probes (the `PROBES` array: cold load, console, keyboard, 320px reflow, 400% zoom, tap targets, contrast, themes, reduced motion, resources, leaks, template tells, shadow DOM/iframes, plus the v2.0.0 craft checks for text collision, mobile modal escape, detached popover overlap and proportional axis ticks, and a production dev/container leak gate). Each probe names the statuses that allow SHIP; anything else, including a required probe that did not run, is HOLD. It writes `evidence.json`, screenshots and a `report.html` contact sheet.

Local taste profiles affect template-tell judgments, not objective checks. [tastecheck-pass](skills/tastecheck-pass/SKILL.md) additionally requires gestalt-first judgment and a named design basis; the deslop pass and the gate follow the 2026 Slop & Craftsmanship Rubric v2 (the two-era table in [deslop-ui](skills/deslop-ui/SKILL.md)), which treats both generic AI tells and over-simplified, under-built pages as slop; `gate-audit.js` and the browser probes check its deterministic parts. Automation does not replace subjective review. Deep-lane ledgers/release tools bind evidence to source and distinct reviewers where required.

## Hermes plugin

[`plugins/tastecheck-hermes`](plugins/tastecheck-hermes/README.md) runs the same harness inside the Hermes agent from a vendored, sha256-checked copy of the CLI (`vendor/MANIFEST.json`, kept in sync by `tools/hermes/sync-plugin-vendor.mjs`).

- **Agent half** (`__init__.py`): tools `tastecheck_audit`, `tastecheck_profile`, `tastecheck_version`; a `pre_tool_call` completion gate on `kanban_complete` / `kanban_request_review` that classifies each completion as required, exempt or indeterminate. Required completions need a fresh SHIP for each declared page or source; indeterminate frontend claims are held. Verdicts go to an HMAC-signed ledger. Local SHIPs are bound to file content digests and sub-second mtimes. A target whose verdict could not be written is latched, keyed by workspace and target, and only a later SHIP or HOLD clears the latch; ERROR never does.
- **Dashboard half** (`dashboard/plugin_api.py`): `POST /roll-audit` (typed result `kind`), `GET /health`, and read-only `POST /files/{root,list,stat,read}` for remote Desktop workspace reads.
- **Desktop half** (`desktop/src/pane.js`, built into `desktop/plugin.js`): the Taste Roll pane. Column verdicts never satisfy the completion gate.

## Formal models

[`verification/lean/`](verification/lean/) holds Lean 4 models of the gate: the Hermes ledger latch and completion gate ([`Latch.lean`](verification/lean/TasteCheck/Latch.lean): only SHIP/HOLD clear the latch; ERROR never reopens a stale SHIP), release-gate soundness (`Gate.lean`), exact WCAG contrast (`Color.lean`), layout geometry (`Geometry.lean`) and eval integrity (`EvalIntegrity.lean`). `npm run verify:formal` runs `verification/lean/verify.sh`: a zero-warning build, a proof-escape scan, an axiom audit, a freshness check of the exported `policy-vectors.json`, and a Node conformance test of the JS code against those vectors. The theorems are about the models; correspondence to the Python plugin is by inspection plus its property tests.

## Risk / failure boundaries

- Installer force/uninstall and profile forget/reset modify/delete local state. Never run against shared agent homes to prove docs. Updating a linked checkout changes installed skills across consumers.
- Browser audits execute page code and collect screenshots/logs; private URLs and evidence can leak sensitive material. Missing Chrome/resources/required probes must remain explicit not-run/HOLD, not green checkmarks.
- The plugin's `/files/*` endpoints read the session workspace and its ledger key lives in the Hermes profile; any process running as the same OS user can read that key and forge a signed entry.
- Stale or internally consistent false observations can escape offline integrity checks. Hashed receipts are not independent witnesses; historical release receipts are head-bound and effectiveness is a separate claim.
- Template-tell counts and self-authored corpus labels are regression floors, not composition/brand judgment or controlled effectiveness. The npm registry version can lag the repository; check the installed `tastecheck --version` rather than assuming parity.
