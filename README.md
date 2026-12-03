# TasteCheck

![Before and after: the same product page, AI default on the left, TasteCheck on the right](docs/hero/before-after.png)

**Your AI-built UI stops looking AI-built.** TasteCheck is a set of skills for coding agents. A short design interview and a deslop pass fix the generic look. A ship gate then checks the result and says SHIP or HOLD, with evidence.

<!-- release-facts:v1:start -->
Release inventory: v2.0.1 · 20 skills · 20 canonical commands · 1 alias · 21 command files · 8 gallery systems.
<!-- release-facts:v1:end -->

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Skills](https://img.shields.io/badge/skills-20-success.svg)](#the-20-skills)

## Quickstart

1. Install: `git clone https://github.com/KyaniteLabs/tastecheck && ./tastecheck/install.sh`
2. Open your coding agent in your project.
3. Run `/designsystem`. Answer a few questions; it writes `DESIGN-SYSTEM.md`.

Skills are plain Markdown, so any agent that can read files can use them. Slash commands are for Claude Code.

## The three commands to know

| Command | Use it when |
|---|---|
| `/designsystem` | You are starting. It interviews you and sets the design direction. |
| `/deslop` | You have UI that looks generic. It finds and removes the tells. |
| `/tastecheckpass` | You want to ship. It checks the real page and returns SHIP or HOLD. |

## Ship gate and evidence harness

`/tastecheckpass` is the ship gate: an agent loads the real page and returns SHIP or HOLD with evidence. The same gate also runs from the command line:

```bash
npx @kyanitelabs/tastecheck audit http://localhost:5173   # or a local .html file or directory
```

Exit codes: `0` SHIP, `1` HOLD, `2` tool error. The audit writes `evidence.json`, screenshots and a `report.html` contact sheet to an output directory (pass one as the second argument, or it uses a fresh temp directory).

The audit is a named-probe browser harness, `skills/tastecheck-pass/assets/cdp-qa.mjs`. It drives a local Chrome/Chromium over the DevTools Protocol with a throwaway profile, behind a filtering proxy that refuses requests from the page to loopback and private-network hosts. Each probe reports `pass`, `fail`, `warn`, `not_run` or `n/a` with evidence; a required probe that fails or does not run is HOLD. The probe list is the `PROBES` array at the top of that file, which is the source of truth:

| Probe | Required | What it checks |
|---|---|---|
| `coldLoad` | yes | The page renders on a fresh load, with no hidden or stuck content |
| `consoleCold` | yes | Console errors on that first load |
| `keyboard` | yes | Tab order reaches the controls, with visible focus |
| `reflow320` | yes | No horizontal overflow at 320 px |
| `zoom400` | yes | Content survives 400% zoom |
| `tapTargets` | yes | Touch target size |
| `contrast` | yes | Measured text contrast |
| `contrastModes` | no | New contrast failures under `prefers-contrast: more` and `forced-colors: active` |
| `reducedMotion` | no | `prefers-reduced-motion` is honored |
| `themeVariants` | yes | Light and dark renders |
| `resources` | yes | Broken links, missing assets, refused requests |
| `leaks` | yes | Secrets or credentials reachable from the browser, and dev or container leftovers in production copy |
| `templateSlop` | yes | Generic AI-template tells (the only probe your taste profile affects) |
| `shadowIframes` | no | Shadow DOM and iframe content the other probes cannot reach |
| `textCollision` | yes | Text painted over other text |
| `modalEscape` | yes | An open dialog at phone width whose close control is off screen and cannot be scrolled to |
| `popoverOverlap` | yes | A floating popover, tooltip or toast that covers a primary action it is not anchored to |
| `axisTicks` | yes | Numeric labels on a chart axis or scale that are out of order or not proportionally spaced |

Each probe names the statuses that allow SHIP (for example `pass` and `warn`, or `n/a` when the subject is absent); anything else is HOLD.

**v2.0.0 craft checks (Gyro).** The last four probes are new in v2.0.0. They are deterministic layout checks: text collision, mobile modal escape, detached popover overlap and proportional axis ticks. v2.0.0 also adds a production leak gate for dev and container leftovers in page copy (container paths such as `/app/...`, `INTERNAL` labels, `TODO:`/`FIXME:` notes, `[object Object]`, `NaN`, stray `undefined`), and every run writes `report.html`, a visual contact sheet of the screenshots and probe results, next to `evidence.json`.

**Requirements.** The npm package needs Node 22 or newer (`engines.node >=22` in `package.json`); the harness uses Node's built-in WebSocket and a locally installed Chrome, Chromium or Edge (`CHROME_PATH` or `TASTECHECK_CHROME` picks one). `install.sh` and the Markdown skills do not need Node.

## The 20 skills

| Skill | What it does |
|---|---|
| [design-system-interview](skills/design-system-interview/SKILL.md) | Interviews you, then writes a design direction (type, color, density, tokens). |
| [tasteroll](skills/tasteroll/SKILL.md) | Rolls and locks a design direction when the brief is open. |
| [improve-existing-website](skills/improve-existing-website/SKILL.md) | Audits an existing site and keeps its identity while fixing it. |
| [color-system](skills/color-system/SKILL.md) | OKLCH palettes, semantic tokens, contrast. |
| [web-typography](skills/web-typography/SKILL.md) | Type systems, font loading, multilingual glyphs, hierarchy. |
| [spacing-system](skills/spacing-system/SKILL.md) | Rhythm, density, gaps, spacing scales. |
| [theming](skills/theming/SKILL.md) | Light, dark, forced-colors, saved preference, no flash. |
| [responsive-layout](skills/responsive-layout/SKILL.md) | Narrow containers, long content, zoom, reflow, overflow. |
| [component-states](skills/component-states/SKILL.md) | State matrices, keyboard behavior, ARIA. |
| [form-ux](skills/form-ux/SKILL.md) | Labels, autocomplete, validation, errors, mobile input. |
| [empty-states](skills/empty-states/SKILL.md) | Empty, loading, error, offline, first-run, layout stability. |
| [micro-motion](skills/micro-motion/SKILL.md) | Purposeful feedback, reduced motion, no hidden content. |
| [data-viz](skills/data-viz/SKILL.md) | Honest, accessible, themed charts and tables. |
| [art-direction](skills/art-direction/SKILL.md) | Imagery, icons, hero images, OG cards, generic AI imagery. |
| [a11y-pass](skills/a11y-pass/SKILL.md) | WCAG 2.2 AA: keyboard, screen readers, contrast, focus, target size. |
| [cognitive-a11y](skills/cognitive-a11y/SKILL.md) | Readability and predictability for ADHD, autism, dyslexia. |
| [i18n-ready](skills/i18n-ready/SKILL.md) | Locale expansion, RTL, logical properties, formats. |
| [deslop-ui](skills/deslop-ui/SKILL.md) | Removes AI-generated UI tells: purple gradients, pill CTAs, default type, card-grid sameness. |
| [humanize-copy](skills/humanize-copy/SKILL.md) | Removes LLM tells from landing, docs, UI and release copy. |
| [tastecheck-pass](skills/tastecheck-pass/SKILL.md) | The ship gate: SHIP or HOLD with evidence for each check. |

## How the gate works

`/tastecheckpass` loads the real rendered page and runs named checks: console errors, keyboard-only use, 320px and 400% zoom, tap targets, measured contrast, reduced motion, broken links and assets, leaked secrets, and template tells. It reports the verdict first, then one evidence line per check.

Three rules apply:

- A checkmark is not evidence. A check counts only if it ran and can cite what it saw (a selector, a URL, a number, a console line).
- It fails closed. A required check that fails, could not run, or has no evidence is HOLD.
- `n/a` means the subject is absent, never "not tested".

The deep-lane check catalog (`skills/tastecheck-pass/assets/check-catalog.json`) also covers video artifacts: reading hold time, authored motion, readability at 960x540 and audio presence.

There is a fast lane (one agent, minutes) and a deep lane (a hashed one-row-per-check ledger run by a deterministic script, with independent review on subjective rows). Subjective rows remain accountable human or agent judgment, not an objective guarantee. Details are in [`docs/VERIFICATION.md`](docs/VERIFICATION.md).

## What we've measured, and what we haven't yet

<!-- release-status:v1:start -->
[![Release status: PASS](https://img.shields.io/badge/release-pass-c47b44.svg)](docs/VERIFICATION.md)
> **Release status:** PASS — current source-bound release receipts cover the asserted browser and accessibility checks.
> **Effectiveness status:** BLOCKED — historical evidence did not clear its release threshold.
<!-- release-status:v1:end -->

The gate has a labeled test corpus (`evals/corpus/`) and CI fails any change that makes its error counts worse. At v1.7.0, 17 cases: 12 true positives, 1 false negative, 4 true negatives, 0 false positives.

Read that number carefully. Only 2 of the 17 cases are visual-taste tells. The other 15 test gate integrity: forged or stale receipts, ledger tampering, leak detection. So this measures whether the gate can be fooled, not whether it has good design judgment. The one miss is a falsified but internally consistent observation, which cannot be caught offline.

There is also a separate visual corpus (`evals/taste/`, 36 pages: 20 generic AI-default, 16 deliberately designed). The browser tell detector flags 19 of the 20 generic pages and none of the 16 designed ones. It counts surface tells such as default fonts, indigo-violet gradients, identical card grids, stat bands and pill buttons. It does not judge composition or brand fit. Most pages were written or marked by us, so treat this as a regression floor, not proof of design quality. Its first run flagged 6 of our own gallery pages (they show a purple swatch as an example of what they reject); we fixed that and kept the before-and-after record in `evals/taste/TASTE-CORPUS.md`.

"Effectiveness BLOCKED" means we have not yet shown, with a controlled comparison, that using TasteCheck produces better interfaces. An earlier attempt did not clear its threshold, and we do not claim a result until one does. Also not measured: agreement between different models or reviewers.

`npm test` checks repository contracts, install, links and verification plumbing. It does not run the Hermes plugin tests or the operator-path QA; see [`CONTRIBUTING.md`](CONTRIBUTING.md) for those. It is engineering evidence, not an effectiveness claim.

## Install

From a git checkout (needs a POSIX shell; on Windows, use WSL or Git Bash):

```bash
git clone https://github.com/KyaniteLabs/tastecheck && ./tastecheck/install.sh
```

Or from npm (needs Node 22+, works on macOS, Linux and Windows without bash):

```bash
npm install -g @kyanitelabs/tastecheck
tastecheck install          # add --yes to also link the Claude Code commands
```

Both installers link skills into `~/.agents/skills/` and into any agent skill directories they detect. For Claude Code they can also link the 21 command files (20 commands plus the `/darkmode` alias for `/theming`) into `~/.claude/commands/`. The links point back at the checkout or the installed package, so updating it updates every agent that uses it. Use a global install rather than `npx` for `tastecheck install`: `npx` runs from a cache that can be cleared, which would break the links.

The CLI (`bin/tastecheck.mjs`, shipped as the `tastecheck` binary in the npm package) has these subcommands:

| Command | What it does |
|---|---|
| `tastecheck install [--force] [--yes \| --no-commands]` | Link the skills (and optionally the slash commands) into agent homes |
| `tastecheck uninstall` | Remove every link the installer created |
| `tastecheck audit <url-or-path> [out-dir] [--json]` | Run the browser ship gate; exit 0 SHIP, 1 HOLD, 2 tool error |
| `tastecheck profile <show\|accept\|reject\|forget\|export\|import\|reset>` | Manage your local taste profile (it only affects the `templateSlop` judgment) |
| `tastecheck calibrate` | Measure the checker's error counts; needs a repository checkout |
| `tastecheck --version` / `tastecheck help` | Version and usage; running it with no arguments only prints help |

One-off audits work without installing: `npx @kyanitelabs/tastecheck audit <url-or-path>`. The version published on npm can lag this repository; `npx @kyanitelabs/tastecheck --version` shows which one you are running.

## Hermes plugin

`plugins/tastecheck-hermes` is a native plugin for the [Hermes](https://github.com/NousResearch/hermes-agent) agent. It runs the same ship gate from inside Hermes and can block a task from being marked done until the gate says SHIP.

```bash
hermes plugins install KyaniteLabs/tastecheck/plugins/tastecheck-hermes
hermes plugins enable tastecheck-hermes
```

What it adds:

- **Tools:** `tastecheck_audit` (SHIP/HOLD browser audit of a URL or a page inside the session workspace), `tastecheck_profile` (read-only taste profile) and `tastecheck_version`.
- **Completion gate:** a fail-closed hook on `kanban_complete` and `kanban_request_review`. A completion that declares frontend work (named pages or frontend sources, a `metadata.tastecheck` flag, or a card marker) is held until a fresh SHIP covers it. Completions are classified as required, exempt or indeterminate, and indeterminate frontend claims are held.
- **Signed ledger and latch:** every verdict is written to an HMAC-signed local ledger. If a verdict cannot be written, its target is latched and stays held. Only a later SHIP or HOLD clears the latch; a tool ERROR never clears it, so an older SHIP cannot come back.
- **Dashboard API:** `POST /roll-audit` (gate one Taste Roll column), `GET /health`, and read-only `POST /files/root`, `/files/list`, `/files/stat` and `/files/read` endpoints that let a remote Desktop read the session workspace.
- **Desktop Taste Roll pane:** rolls design variants of your own page into side-by-side columns and stamps each one SHIP or HOLD. Column verdicts never satisfy the completion gate.

The plugin's ledger and completion gate are separate from `/tastecheckpass`: a SHIP from an agent running the skill does not release a Hermes completion. Disclosures, settings and the full gate rules are in [`plugins/tastecheck-hermes/README.md`](plugins/tastecheck-hermes/README.md).

## Taste rubric

`/deslop` and the gate use the 2026 Slop & Craftsmanship Rubric v2, the two-era table in [`skills/deslop-ui/SKILL.md`](skills/deslop-ui/SKILL.md) with its detector catalog in [`references/anti-patterns.md`](skills/deslop-ui/references/anti-patterns.md). It treats two failures as slop:

- **Generic AI tells** (the 2024 era): purple gradients, pill buttons, centered heroes, identical card grids, emoji headers.
- **Over-simplification and missing craft** (the 2026 era): stripped-down, under-built "minimal" pages that flatten dense tools into sparse cards and skip the real work. This era also covers optical slop (non-concentric radii, jumping figures), detached overlays and trapped mobile modals, and dev leaks such as `TODO` or `undefined` in production copy.

Before deleting any detail, the deslop pass runs a craftsmanship and density check, so removing the tells by removing the work does not pass. `gate-audit.js` and the browser probes check the deterministic parts of the rubric, such as sparse over-simplified card grids, non-concentric radii, text collision, modal escape and dev leaks.

## Formal verification

[`verification/lean/`](verification/lean/) is a Lean 4 workspace that models the gate's core rules and proves them:

- **Ledger latch** ([`Latch.lean`](verification/lean/TasteCheck/Latch.lean)): the Hermes plugin's outcome state machine, ledger and completion gate. Only a SHIP or HOLD clears a latched target, and an ERROR never reopens a stale SHIP.
- **Release gate** (`Gate.lean`): fail-closed soundness. A missing, duplicate or unknown row, or an unknown status, is HOLD.
- **Contrast** (`Color.lean`): WCAG 2.2 luminance and contrast in exact integer arithmetic, so no ratio rounds up across 4.5:1, 3:1 or 7:1.
- **Geometry** (`Geometry.lean`) and **eval integrity** (`EvalIntegrity.lean`): layout invariants, and blinding, protocol admission and paired-lift rules.

```bash
npm run verify:formal
```

It builds with zero warnings, rejects `sorry` and other proof escapes, checks that every theorem uses only Lean's standard axioms, and runs a Node conformance test against policy vectors exported from the proofs. You need the Lean toolchain (`elan`; the version is pinned in `lean-toolchain`). The proofs are about the models. The JS conformance test and the plugin's property tests are what tie the code to them.

## Gallery

Eight browser-rendered design systems for the same product story. They show how far directions can differ; derive your own rather than copying one.

| System | Territory | Signature structure |
|---|---|---|
| [Copper](samples/copper/) | dark, warm, geological | irregular tessellated bento with structural basalt columns |
| [Swiss](samples/swiss/) | light, austere, exact | exposed column grid carrying the content |
| [Maximal](samples/maximal/) | loud, kinetic | display word bleeding into a magenta block with sticker-wall collage |
| [Concrete](samples/concrete/) | raw, mechanical, monochrome | ruled spec sheet with a dense ledger table and hazard accent |
| [Clay](samples/clay/) | warm, soft, humanist | alternating zig-zag card flow with organic pebble shapes |
| [Dispatch](samples/dispatch/) | dark, operational, emerald | reverse-chronological release timeline |
| [Verge](samples/verge/) | cool, clinical, measured | hypothesis-to-verdict evidence cards |
| [Seed](samples/tasteroll/) | warm, procedural, annotated | seeded specimen card with rolled dimensions |

Live: [landing page](https://kyanitelabs.github.io/tastecheck/), [gallery](https://kyanitelabs.github.io/tastecheck/samples/).

## FAQ

**How is this different from a design prompt?** It makes design decisions explicit before the agent builds, then checks the built page against them.

**Does it replace a designer?** No. Subjective checks stay human judgment.

**Is it free?** Yes, MIT.

## License

MIT. See [`LICENSE`](LICENSE). Contributions: [`CONTRIBUTING.md`](CONTRIBUTING.md). Security reports: [`SECURITY.md`](SECURITY.md).

GitHub ([KyaniteLabs/tastecheck](https://github.com/KyaniteLabs/tastecheck)) is the home for code, [issues](https://github.com/KyaniteLabs/tastecheck/issues) and pull requests.
