# Contributing

Thanks for helping. TasteCheck is MIT licensed.

## Run the checks

```bash
npm ci
npm test
```

`npm test` runs preflight checks, the structural suite (contracts, lint, install, links, gate audit, calibration, QA catalog) and the oracle tests. For a faster loop use `npm run test:structural`.

`npm test` is not the whole picture. It does not cover the Hermes plugin, the operator-path QA or the formal proofs. If your change touches them, also run:

```bash
# Hermes plugin (plugins/tastecheck-hermes), as CI runs it
node tools/hermes/sync-plugin-vendor.mjs --check
uv run --no-project --with pytest==9.2.0 --with fastapi --with pydantic --with hypothesis python -m pytest plugins/tastecheck-hermes/tests -q
cd plugins/tastecheck-hermes/desktop
node build.mjs --check
node --import ./tests/register.mjs --test tests/harness.test.mjs tests/column-gate.test.mjs
node --test tests/unified.test.mjs
cd -

# Operator paths (needs Chrome/Chromium)
bash qa/run.sh
npm run test:qa-catalog

# Lean 4 models of the gate (needs the Lean toolchain)
npm run verify:formal
```

Two rules keep the plugin in step with the source:

- After editing `skills/tastecheck-pass/assets/*` or `bin/*`, run `node tools/hermes/sync-plugin-vendor.mjs` so the plugin's vendored CLI and `vendor/MANIFEST.json` match.
- Edit `plugins/tastecheck-hermes/desktop/src/pane.js`, never `desktop/plugin.js`. Rebuild with `node build.mjs` in that folder and commit both.

## Skill structure

Each skill lives in `skills/<name>/`:

- `SKILL.md`: the skill itself, plain Markdown with frontmatter
- `contract.json`: the machine-readable contract the structural tests check
- optional `assets/` for scripts or fixtures the skill references

Commands live in `commands/<name>.md`. The released set of skills, commands and gallery pages is defined in `tools/release/release-facts.json`.

## Rules

- No secrets, tokens, personal data or machine-specific paths (such as `/home/you/...`) in any file.
- Do not hand-edit generated blocks marked `<!-- ...:start -->` / `<!-- ...:end -->`. Change the source and run `node tools/release/project-facts.mjs --write`.
- Do not claim the tool improves designs unless the evidence is in the repo. `node tools/release/check-effectiveness-claims.mjs` scans for this.
- New calibration cases must cite a real defect or a verified-clean surface. See `evals/corpus/CORPUS.md`.

## Pull requests

Describe what changed and which checks you ran. Keep PRs focused. Security issues go through [SECURITY.md](SECURITY.md), not public issues.

## Contribution terms

By submitting content to this project — in an issue, a pull request, or any other channel — you agree:

1. **Licence.** You grant Kyanite Labs and everyone who receives this software a perpetual, worldwide, royalty-free, irrevocable licence to use, reproduce, modify, adapt, publish, distribute, sublicense and otherwise deal in your content as part of the software and its documentation, under this repository's licence. This includes any patent rights you own or control that are necessarily infringed by your content as part of the software. You keep copyright in what you submit; no signature is required.
2. **Certification.** You certify that your submission complies with the Developer Certificate of Origin version 1.1 (https://developercertificate.org): you created it or have the right to submit it under this licence, and any third-party material in it is available under a compatible licence. A human must make this certification — do not add a `Signed-off-by` line on behalf of anyone else or of an AI tool. Where this repository runs a DCO check, each commit in a pull request carries a `Signed-off-by:` trailer (`git commit -s`).
3. **AI-assisted content.** Content produced with AI tools is welcome under the same terms. You are responsible for reviewing it, for ensuring the tool's terms of use do not conflict with this licence, and for the certification above.
