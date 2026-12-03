# AGENTS.md

Brief for coding agents working on this repository (not for agents using the skills).

## Layout

- `skills/<name>/SKILL.md` + `contract.json`: the 20 skills
- `skills/tastecheck-pass/assets/cdp-qa.mjs`: the browser harness behind `tastecheck audit` (named probes; the `PROBES` array is the source of truth)
- `commands/*.md`: Claude Code slash commands (20 plus the `/darkmode` alias)
- `bin/tastecheck.mjs`: the CLI (`install`, `uninstall`, `audit`, `profile`, `calibrate`); it ships in the npm package
- `plugins/tastecheck-hermes/`: the Hermes agent plugin (tools, completion gate, signed ledger, dashboard API, Desktop Taste Roll pane). `vendor/` holds a hash-checked copy of the CLI
- `verification/lean/`: Lean 4 models of the gate (ledger latch, release gate, contrast, geometry, eval integrity); run with `npm run verify:formal`. After changing a modeled rule, update the model and run `bash verification/lean/verify.sh --update` to refresh `policy-vectors.json`
- `qa/`: the operator-path QA catalog and runner
- `tools/`: verification, release, calibration and eval scripts
- `tools/release/release-facts.json`: the single source for the released inventory
- `evals/corpus/`, `evals/calibration/`: labeled test cases and measured error counts; `evals/v2/`: the effectiveness v2 protocol (rehearsal currently blocked, see `docs/EFFECTIVENESS-V2.md`)
- `samples/`, `demos/`, `index.html`, `tasteroll.html`: gallery, landing page and Taste Roll page
- `docs/`: verification notes and launch copy. `docs/superpowers/` and `docs/w1-w4-integration-handoff.md` are historical records, not instructions to follow

## Commands

`npm test` is the main Node suite (preflight, structural, oracle). It does **not** run the Hermes plugin tests, the operator-path QA or the formal proofs. Run the ones that cover what you changed.

```bash
npm ci
npm test                      # Node suite: contracts, lint, install, links, gate audit, calibration, oracle
npm run test:structural       # faster structural subset
npm run release:inventory     # checks generated inventory blocks
node tools/release/check-effectiveness-claims.mjs
npm run verify:formal         # Lean 4 proofs in verification/lean
```

Hermes plugin (what CI runs):

```bash
node tools/hermes/sync-plugin-vendor.mjs --check
uv run --no-project --with pytest==9.2.0 --with fastapi --with pydantic --with hypothesis python -m pytest plugins/tastecheck-hermes/tests -q
cd plugins/tastecheck-hermes/desktop
node build.mjs --check
node --import ./tests/register.mjs --test tests/harness.test.mjs tests/column-gate.test.mjs
node --test tests/unified.test.mjs
```

Operator-path QA:

```bash
bash qa/run.sh                # 24 operator paths; needs Chrome/Chromium
npm run test:qa-catalog       # catalog and runner checks only (part of npm test)
```

## Rules

- After editing `skills/tastecheck-pass/assets/*` or `bin/*`, run `node tools/hermes/sync-plugin-vendor.mjs` to refresh the plugin's vendored copy and `MANIFEST.json`, then the `--check` above.
- In the Desktop plugin, edit `plugins/tastecheck-hermes/desktop/src/pane.js`, never `desktop/plugin.js`. Rebuild with `node build.mjs` (from that folder) and commit both.
- Do not hand-edit generated marker blocks (`<!-- release-facts:v1:start -->`, `<!-- release-status:v1:start -->`, and their end markers). Edit the source and run `node tools/release/project-facts.mjs --write` (without `--write` it only checks). Release status is projected by `npm run finalize`.
- Never add unsupported effectiveness claims. Effectiveness is BLOCKED; state measured numbers with their scope.
- No secrets, personal names or machine-specific paths in committed files.
- Taste data is user-local and must not be committed.
- Do not commit or change git state unless asked.
