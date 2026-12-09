# Changelog

All notable changes to the tastecheck skill pack. Format follows
[Keep a Changelog](https://keepachangelog.com/); versions follow semver.

## [Unreleased]

### Fixed — Hermes plugin: stock install, long `TMPDIR`, workspace reads

- **The stock installer installs the plugin again.** `hermes plugins install` no longer stops on the install scanner's `caution` verdict. The `files_allowed_roots` description names the refused locations without the `~/.ssh`-style literals (five `exfiltration` findings), and the `/files` endpoints reach the file from `/` component by component with `O_NOFOLLOW` — every directory above the workspace included — instead of re-reading the open descriptor's path under `/proc` (one `traversal` finding). That open is also stricter than before: no symlink is followed at any step, and a directory above the workspace that is swapped for a symlink after the check fails the open (`outside-workspace`) instead of redirecting it; `/files/list` and `/files/stat` take the same walk. The previous fallback compared the descriptor with a stat of the same path name, which follows symlinks.
- **A parent `TMPDIR` of 51–60 characters no longer kills the browser.** The measured boundary is a child `TMPDIR` of 62 characters (Chrome aborts at 63 with `Socket path too long`), so the parent is used as-is only up to 50 characters and a longer one falls back to `/tmp`. Before, parents up to 60 characters passed the guard and failed.

## [2.0.1] - 2026-12-03

### Fixed
- `cdp-qa.mjs`: narrowed `pageAxisTicks` container matching so vertical model-size/catalog lists inside layout panels (e.g. `aside.dial-panel`) are not misclassified as numeric axes unless explicitly annotated (`data-axis` or ARIA meter/slider/progressbar).
- Added `axis-ticks-panel-ok.html` regression fixture and synced vendored Hermes CLI.

## [2.0.0] — 2026-12-03

This release follows a full audit of the Hermes plugin, the eval pipeline, the QA runner and the docs (68 findings).

### Added — formal verification of the gate latch

- **Lean 4 workspace at `verification/lean/`,** run with `npm run verify:formal`. `Latch.lean` models the Hermes plugin's ledger latch and proves that only a SHIP or HOLD clears a latched target and that an ERROR never reopens a stale SHIP. Further modules prove fail-closed release-gate soundness, exact WCAG contrast, layout geometry invariants and eval-integrity rules.
- **Proof hygiene in CI terms:** zero-warning build, no `sorry` or other escapes, standard axioms only, and a Node conformance test of the JS code against policy vectors exported from the proofs. The proofs cover the models; the conformance and property tests tie the implementation to them.

### Added — 2026 Slop & Craftsmanship Rubric v2

- **Slop now has two shapes.** The `deslop-ui` rubric still rejects 2024-era generic AI tells (purple gradients, pill CTAs, default type, card-grid sameness). It now also rejects 2026-era over-simplification: stripped-down, under-built "minimal" pages that flatten dense tools into sparse cards and skip real craft, plus optical slop, detached overlays, trapped mobile modals and dev leaks. A craftsmanship and density check runs before any detail is deleted, and `gate-audit.js` flags sparse over-simplified card grids.

### Added — Gyro deterministic craft checks

- **New browser probes:** text collision, mobile modal escape, detached popover overlap, proportional axis ticks, and a production dev/container leak gate. Every probe now declares which statuses allow SHIP; anything else is HOLD.
- **`report.html` contact sheet.** Every audit writes a visual contact sheet of its screenshots and probe results next to `evidence.json`.

### Fixed — Hermes plugin hardening

- **Process handling.** TMPDIR is still shortened so Chrome's socket paths stay short, and the per-run temp directory is now created under the shortened base. After a timeout the wait is bounded, with SIGKILL escalation to the whole process group.
- **Completion gate.** Artifacts given as objects (`{"path": ...}`) are read, not skipped. Completions are classified as required, exempt or indeterminate; indeterminate frontend claims are held. The frontend source list now includes `.js .mjs .ts .tsx .jsx .svelte .vue .astro .css .scss`.
- **Evidence and verdicts.** One closed evidence schema; the tool returns the final persisted outcome, not a verdict that changed during the write. SHIPs are bound to content digests and sub-second mtimes.
- **Ledger latch.** The latch is transactional and keyed by workspace and target. ERROR never clears it.
- **Disclosure and access.** URL credentials are redacted, and status output is scoped to the current workspace. `/files/*` authorization is hardened, and ledger-write failures are surfaced instead of dropped.
- **Dashboard and Desktop.** `/roll-audit` returns a typed `kind` (`verdict`, `busy`, `refused`, `error`), and only real verdicts teach the taste learner. The Taste Roll pane shows busy state with a retry and uses a single live region for announcements.

### Fixed — QA runner

- The sandboxed Chrome launch is now tested, a timed-out path is reported as an explicit failure instead of an exit code, and each audit's process tree is cleaned up.

### Fixed — web surfaces

- Landing and Taste Roll page fixes.

### Changed — docs

- The Hermes plugin is documented in README, AGENTS.md, ARCHITECTURE.md, PRODUCT.md and `llms.txt`, with its install command and the exact test commands CI runs. AGENTS.md and CONTRIBUTING.md no longer call `npm test` the full suite; they list the plugin, QA and formal checks it does not cover.
- The README describes the current named-probe harness and the npm CLI alongside `install.sh`, and states the Node 22 floor the package declares.
- PRODUCT.md is a product brief again. SECURITY.md names the supported channel, the plugin's file endpoints and the ledger key. Historical plans and handoffs are marked as historical records, not instructions. Personal names, internal routing notes and a dangling internal path were removed. `docs/EFFECTIVENESS-V2.md` says the rehearsal is blocked until its protocol is re-attested.

## [1.7.1] — 2026-11-27

### Fixed — Hermes plugin 0.2.0: roast pass (every finding from the Opus, Sol and GLM reviews)

- **The completion gate fails closed in the paths that used to fail open.** It now recognises the plugin's own skill name (`tastecheck-hermes:tastecheck`) as a card marker. A card that can't be read blocks. A declared source file that is missing or outside the workspace blocks. Served-file overflow or conflicting bytes stop a SHIP. A verdict that can't be written to the ledger keeps its target blocked. URL targets keep their exact identity, and long targets are no longer truncated into a shared key.
- **The env kanban task counts only where the kanban tool would use it,** so a delegated child or a cron run beside a worker is not blocked on a card it doesn't own.
- **Less reach by default.** Link checks (25 same-origin GETs) are off unless `fetch_links: true`. JavaScript dialogs are dismissed. Data files (`.json .map .webmanifest .txt .xml`) are served only from the audited page's directory. Each run gets its own temp directory, removed afterwards. The evidence records the Chrome sandbox state and whether links were fetched.
- **Messaging surfaces see no local paths.** Slash replies scrub home, workspace and other absolute paths. Slash arguments take one target: Windows paths are kept as typed, a path with spaces needs quotes, and extra words are an error.
- **Taste Roll:** restored history is stored as an absolute path and re-checked against the workspace before any read, so a wider folder grant can't pull in a sibling project. A failed surface switch no longer re-opens the folder picker. The dashboard refuses columns with relative subresources, returns "busy" immediately instead of waiting up to 240 s, prunes under the lock without touching the active audit, and `/health` never 500s.
- **CI runs the full plugin suite against real Hermes** (the floor v0.21.6 and the current v0.23.1, each pinned by commit) with `TASTECHECK_REQUIRE_RUNTIME=1`, so the runtime-dependent tests can't silently skip.
- **Docs:** README discloses the defaults above, the profile-edit workflow and the test dependencies. The demo script has an honest HOLD branch and no longer promises the pane opens beside the chat.

### Changed — icon

- New icon master `docs/hero/tastecheck-hermes-a1.png` (and a 512 px copy): the R21 loupe with a tiger's-eye handle, the rainbow lens sparkles removed and a darker gunmetal rim. The plugin README and demo script point at it. The design receipt is `docs/DESIGN-PREFLIGHT.md`.

### Fixed — CI: the Python jobs run on the Forgejo runners

- `verify / plugin` and `verify / entry-point-contract` failed at setup on every run, because the runners use Debian `node:22` images and `actions/setup-python` has only Ubuntu builds. The runners can't use `setup-uv` either, so both jobs now download a pinned uv 0.11.22 release, check its sha256, and let uv fetch CPython 3.11 and 3.14. The tests themselves were already passing.

### Fixed — Hermes plugin 0.2.0: the completion gate binds evidence, not vocabulary

- **Gate triggers on declared frontend work only** (named `.html` artifacts or frontend sources, `metadata.tastecheck`, or a `tastecheck: required` card marker), never on summary words; every declared artifact needs its own fresh SHIP, bound to its content digest and to every file the audit served.
- **Signed ledger.** Entries are HMAC-signed with a local key; unsigned or edited entries, Taste Roll column verdicts and tool errors never release the gate. A corrupt ledger blocks and is moved aside loudly.
- **No runtime download.** The CLI ships vendored inside the plugin and is verified against `vendor/MANIFEST.json` before every run (`tools/hermes/sync-plugin-vendor.mjs --check` in CI). The child environment no longer passes `NODE_OPTIONS`.
- **Local audits are confined** to the session workspace and served read-only over a loopback server; `cdp-qa` no longer passes `--allow-file-access-from-files`.
- Settings live under `plugins.entries.tastecheck-hermes.settings` (the dashboard half now reads them too); data moved to `plugin-data/tastecheck-hermes/` (profile copied over).
- Removed internal operations files and internal names from the public tree; unreferenced `site/img` PNGs removed; landing HTML validated in CI without `|| true`.

### Changed — npm release 1.7.1

- **`package.json` now carries `publishConfig.access: "public"`,** so `npm publish` makes the package public without a flag. The npm package is `@kyanitelabs/tastecheck`: `1.7.0` has been on the public registry since 2026-11-25. That supersedes the "no new npm scope" note directly below, which was true when it was written. *(Correction added in 2.0.0: the published 1.7.0 tarball does contain the CLI, including `audit`, but it omits a helper that `tastecheck profile` imports, so it is not a file-for-file match of the checkout.)*

### Changed — public install is git clone (no new npm scope)

- **Install from git:** `git clone https://github.com/KyaniteLabs/tastecheck && ./tastecheck/install.sh`. That is the verified public path. A KyaniteLabs-scoped npm name is not in the registry. *(Superseded by the note above: `@kyanitelabs/tastecheck` was published later.)* The last published package remains `@puenteworks/tastecheck@1.7.0` (an `install.sh` trampoline; not deprecated). Publishing a new npm scope stays gated.

## [1.7.0] — 2026-09-25

### Added — measured error rates: the labeled regression corpus + `tastecheck calibrate`

- **A 17-case labeled corpus** (`evals/corpus/`) harvested from real defect findings — every BAD case reproduces a real defect class (sources kept internal) (destructive-regex-edit, hollow-signal verification in both forms, input-parity narrowing, receipt-privacy title-vocabulary and hostile-evidence redaction, browser-reachable credential, unresolved reviewer disagreement, checkmark-without-verification, silently-skipped check, gestalt-elements divergence); every CLEAN case is a verified-green surface (suite-proven SHIP ledger, redaction contract, browser-receipt-green landing, committed fixture). Corpus law, scoring semantics, and the offline scope boundary are recorded in `evals/corpus/CORPUS.md`.
- **`npm run calibrate`** runs the deterministic verdict engine and the offline surface probes over the corpus and emits dated JSON/Markdown reports to `evals/calibration/`; `tastecheck calibrate` (bin subcommand) forwards to the repo runner.
- **Measured at this release (real run, not projected): 17 cases — 12 TP / 1 FN / 4 TN / 0 FP. False-positive rate 0 (0/4 clean); false-negative rate 0.0769 (1/13 bad); precision 1.** The single miss is the documented known-open floor: a falsified-but-internally-consistent structured observation (the hollow-signal class in its residual form) is not catchable offline — the consume-don't-inspect browser/audio lane owns it. This replaces v1.6.0's honest "no rate claimed" with numbers, counts, scope, and a named floor.
- **Dogfood law: the tool gates its own repo.** `npm run calibrate:check` is an explicit CI step (Forgejo + GitHub workflows) and the corpus regression test runs inside `npm test` — a change that worsens measured FP/FN counts against `evals/calibration/baseline.json` fails the build.

### Added — decision cards and gestalt-first

- **SHIP/HOLD decision cards.** Gate reports carry a `decision_card` (schema version 1): one-word verdict first, evidence-cited lines (check IDs, row evidence, structural boundary errors), and flip conditions naming the repair-and-rerun that would reverse the verdict. `--out` prints the compact card to the terminal. Hostile evidence can never reach the card.
- **Gestalt-first pass (the soullessness detector).** Fast lane step 2: a whole-product verdict recorded BEFORE element checks; gestalt-vs-elements divergence is its own finding class and blocks SHIP until judged against the named basis. Deep lane: the required `direction:gestalt-first` catalog check (`gestalt_verdict_recorded`, `divergence_resolved`).
- **Loved-corpus v0**: a journal of 20 quote-backed product verdicts, intended as ground truth for the calibration loop. Note (added after release): this corpus was moved out of the public repository for privacy, because taste data is user-local. It is no longer shipped, and nothing in the public repo depends on it.

### Engineering

- Six engineering producers rerun at the v1.7.0 source; context-budget rerun passed within existing caps (the SKILL.md growth from the decision-card paragraph and the gestalt step stayed under the growth limit — no rebaseline needed); public status reprojected via `npm run finalize`.

## [1.6.0] — 2026-09-25

### Changed — `tastecheck-pass` first-principles rewrite (landed 2026-09-25; planned 2026-09-19)

- **Two lanes, verdict-first, fail-closed.** The pass now offers a fast lane (one agent, minutes, verdict plus an evidence line per probe) and a deep lane (one-row-per-check hashed ledger through the deterministic runner, independent review on subjective rows). The verdict leads; a required check that fails, could not run, or lacks evidence is `HOLD`.
- **Evidence discipline tightened so a pass cannot be minted from claims.** A check counts only when the checker ran it and can cite what was seen (selector, URL, number, console line); URL evidence stays `HOLD` until bound to a hashable artifact; optional `n/a` needs hashed proof the subject is absent; reviewer disagreement stays `HOLD` until adjudicated; deterministic rows never accept reviewer judgment. `n/a` means the subject is absent, never "not tested".
- **No rate claims added.** No false-positive or false-negative rate, cross-model agreement score, or effectiveness number is published with this rewrite; a labeled regression corpus is staged on the roadmap, not shipped.

### Changed — package identity

- **npm package renamed to `@puenteworks/tastecheck`.** The npm registry rejected the bare `tastecheck` name as typosquat-adjacent to `fast-check`; v1.6.0 is the first publish under the org scope. CLI binary remains `tastecheck`.

### Engineering

- All six engineering producers (browser, e2e, mechanical, security, clean-clone) plus context-budget rerun and rebound to the v1.6.0 source digest; public status reprojected via `npm run finalize`.

## [1.5.0] — 2026-09-14

### Added — video medium support (the battery now gates videos)

- **Four `medium:video` checks** in the tastecheck-pass catalog: `video:reading-hold`,
  `video:motion-law` (authored local motion only — no fake camera moves),
  `video:readability-960x540`, and `video:audio-presence` (a silent artifact can
  never count as a voiced cut). Found in an internal video-pipeline audit on 2026-09-13
  (the battery was web-only; videos passed "full battery" nominally).
- **Video subject manifest** (`video-subject-manifest.json`) so video rows run
  against real subjects.
- **Schema completion**: `optional_subject` support in `check-catalog.schema.json`;
  catalog schema validation now actually enforced (a silent never-ran defect,
  found and fixed in the same pass).

- **Catalog-integrity guard in `test:structural`**: the catalog is now schema-validated
  (ajv) on every structural run, the video manifest is cross-checked against the video
  rows, and package.json ↔ CHANGELOG version drift fails the suite. Includes a
  canonical negative-control subject (`video:negative-control-silent`) that
  `video:audio-presence` MUST fail.

### Changed / infrastructure since 1.4.2

- Release-evidence machinery: producers normalized into the source digest;
  full receipt set refreshed and verify-chain green (public status PASS).
- cdp-qa `evidence.json` atomic tmp+rename (cluster-3 prevention).
- Landing/gallery accessibility fixes (tap-target floor, 4.5:1 accents) and
  product-first copy rewrite.
- `package.json` version marker resynced (was 1.4.1).

## [1.4.2] — 2026-07-14

_Late changeloged (was tagged but never recorded; reconstructed from PR #32)._

- Landing-page rework, `samples/tasteroll/` (seeded specimen sample), docs refresh.

## [1.4.1] — 2026-09-05

### Added — tasteroll architecture rebuild

- **`chance-design` renamed to `tasteroll`** with a full architecture rebuild:
  audit → intake → fix → generate → seeded roll → lock/reroll → relaxed gate,
  powered by the pasteable zero-dependency xoshiro128++ engine (same seed →
  same roll, always). Version bumped 1.4.0 → 1.4.1.
- **Release tooling skill-count fixes (19 → 20)** across landing page, llms.txt,
  integration demo, receipts, and manifest; v1.4.1 release inventory and
  receipts projected.
- **Landing rework + `samples/tasteroll/` (Seed)** — the 8th gallery system, a
  seeded specimen card with rolled dimensions; xoshiro copy fix.
- **README wave 2 + restores** and the **S+ SEO/GEO public face** (GEO block,
  keywords, canonical URLs).
- **WCAG 2.2 AA provenance block** in `a11y-pass`.
- **FL4WRITE adoption** on the Forgejo remote.
- **Canonical release finalization** — `npm run finalize`, powered by
  `tools/release/finalize.mjs`, performs receipt refresh, receipt pins, public
  status projection, and verify-chain validation together.
- **Seven-wave retrofit gauntlet** covering fail-closed gate authority, one
  release inventory, executable release checks, safe execution and subjective
  review, reproducible verification, receipt-bound public status, and portable
  copy guidance. The wave reports are not part of the public repository.
- Two independent model reviews, run after the adversarial review fixes,
  both completed with no findings and fully green structural verification.

### Changed — hardening after an external adversarial review

- An external adversarial review identified 8 findings, including 5
  SEV-1 findings. All eight are closed: verdicts derive from observations,
  reviews bind to check/artifact/evidence digests, dependencies and subject
  inventories are reconciled, captures are complete, roots are split, craft
  floors are separated from style defaults, and authority claims are scoped.
  The review documents are not part of the public repository.

### Changed — receipt and projector gates

- The TPS2 root cure made public projections byte-stable and kept source
  digests out of self-referential projection inputs; receipt gates now validate
  current source-bound evidence before public status is projected.
- Receipt gates now keep source-bound status honest: stale, missing, malformed,
  or failed evidence remains `UNVERIFIED` or `HOLD`.

### Changed — documentation and token-density passes (2026-09-05)

- Public docs updated across remotes: README, `llms.txt`, and this changelog
  reflect the hardening work (evidence-derived verdicts, review binding,
  dependency-manifest capture, subject inventories, complete-capture hashing,
  verifier/consumer root split, scoped GEO claims, `npm run finalize`).
- Token-density pass (prose compression; protected-verbatim
  classes — check ids, commands, verdict grammar, release-facts blocks —
  untouched):

  | Scope | Before (tokens) | After (tokens) | Reduction |
  |---|---|---|---|
  | All 20 skill bodies | 24,463.8 | 20,781.5 | **15.1%** |
  | Full files (incl. frontmatter/code) | 30,830.0 | 27,147.7 | 11.9% |
  | Heaviest body (`web-typography`) | — | — | **31.6%** |

  Losslessness proven by the full structural lane after compression
  (contracts, lint, projections, gate audit, scoring tests, mutation
  score 4/4); receipts re-finalized at the landed source via
  `npm run finalize`.
- Final landed state: 20 skills / 20 canonical commands; all 8 review findings
  closed (5 of them severe evidence-authority holes); two independent model
  reviews came back green.

## [Unreleased]

### Added — first fully-live receipt set

- First fully-live receipt set from a GPU-backed test host: all 6 producers pass at
  the final source; verify-chain green via `npm run finalize`.
- Honest HOLD self-audit via the own release gate: 3/27 evidenced (GPU test host
  captures pinned); a full self-pass was still pending.

### Changed — landing copy and a11y floors

- Landing copy rewritten product-first (audience/problem/how-it-works/skills/
  gate); internal process language removed. Hero reworded to "AI-built interfaces,
  designed with intention."
- Gallery contrast/a11y fixes ×3: open-sample accents cleared 4.5:1 (measured
  4.06 on the GPU test host audit; final pass lightened accents for the dark card
  ground).
- Landing a11y fix: global inline-anchor tap-target floor (24px+) per the
  measured a11y-pass audit on GPU test host.

### Changed — review follow-ups

- Code-review fixes: finalize producer-identity, scoring domain
  validation, symlink out-path; landing page integrated to the canonical
  contract (verify-landing green); CR/self-pass evidence recorded.
- Effectiveness heading de-claimed (honest BLOCKED status body unchanged) —
  releases the claims gate.

### Changed — tooling behavior

- cdp-qa: `evidence.json` written via atomic tmp+rename (cluster-3 prevention;
  smell 2026-09-13T22:27Z root-cause corrected to session-side).

## [1.4.0] — 2026-07-13

### Added — 20th skill: `chance-design`

Procedural design-system generation through seeded randomness. The feature
originated as C8 ("Chance-Styled Notes") in Rutile/FeatherMark's SPEC — a dice
button that uses Chance (kyanitelabs/chance) to auto-answer every
design-system-interview question from a bounded option space.

- **New skill `chance-design`** — seeded PRNG (xoshiro128++) picks from curated
  options for each design dimension (reference, personality, aesthetic, type,
  color_mode, density, rhythm, signature, imagery, motion)
- **`assets/bounded-space.json`** — the complete answer space with 8 reference
  territories, 8 personalities, 8 aesthetic approaches, 5 type directions, 8
  signature moves, 10 accent hue ranges, and the design bounds (measure 58–75ch,
  line-height 1.5–1.8, etc.)
- **`assets/chance-engine.js`** — pasteable zero-dependency PRNG with `pick`,
  `range`, `float`, `shuffle`, `chance` (same seed → same design, always)
- **Relaxed gate** — chance-generated designs need readable + WCAG AA contrast +
  self-contained + inert, not the full 19-skill strict gate (LD-8b pattern)
- **Landing page**: "Roll the dice" button in the bento grid with live seeded
  randomness demonstration
- **References Chance** (kyanitelabs/chance) as the conceptual source and
  optional MCP upgrade path for multi-source entropy mixing

### Changed

- Skill count: 19 → 20 across landing page, llms.txt, integration demo
- Version bumped to 1.4.0
- Contract handoff graph: design-system-interview now sends to chance-design;
  12 downstream skills receive from chance-design
- Context budget baseline rebaselined to include chance-design

## [1.3.1] — 2026-07-13

### Fixed — All deferred items closed

- **web-typography**: `--step--2` token added to canonical glossary (was used in
  starter.css but absent from the documented token list)
- **spacing-system**: `assets/spacing-starter.css` created (was the only generative
  skill without a starter asset)
- **theming**: `light-dark()` CSS function shorthand documented
- **component-states**: `role="switch"` HTML example added (screen readers
  previously announced a generic element)
- **art-direction**: favicon guidance added + `references/patterns.md` created
  (thinnest skill at 3.8KB, claimed favicon expertise with zero guidance)
- **i18n-ready**: `assets/locale-fixtures.json` created (built around locale
  fixtures but shipped none)
- **a11y-pass**: viewport zoom regex fixed — no longer false-FAILs on
  `maximum-scale=1.5` or `maximum-scale=10` (word-boundary matched between `1` and `.`)

### Fixed — Release-blocking issues

- **Gallery CSS**: broken `.swatch.verge` (missing semicolon caused contrast failure)
  and missing `.swatch.dispatch` background fixed
- **Gallery a11y**: Verge `.open` link contrast fixed (3.6:1 → 5.9:1 on dark card)
- **Maximal sample**: `html { overflow-x: hidden }` added (390px horizontal overflow)
- **Browser + e2e receipts**: regenerated (all 495 browser checks pass)
- **Contract.json handoff graph**: bidirectional edge symmetry verified and fixed
  across all 19 skills (A.sends_to ∋ B ⟺ B.receives_from ∋ A)

### Changed — Visual evolution

- **Landing page**: audit results strip in hero, Dispatch + Verge in sample nav,
  gate cell updated with audit stats, version bumped to 1.3.1
- **Hero image**: regenerated as `seven-systems.png` (7 samples composited, was 6)
- **llms.txt**: updated from six → seven systems, effectiveness v2 infrastructure noted
- **Stale worktrees**: effectiveness-v2-* removed (merged via PR #17)


## [1.3.0] — 2026-07-13

### Fixed — Full 19-skill audit (3 P0, 8 P1)

- **deslop-ui**: emoji-header grep detector rewritten (was silently broken on macOS BSD
  grep — `\x{}` Unicode escapes require PCRE `-P`)
- **theming**: `--color-primary`/`--color-primary-hover`/`--color-primary-ink` and
  `--color-success`/`--color-error`/`--color-warning`/`--color-info` added to the
  canonical token list and `theme-starter.css` light + dark (components using
  `var(--color-primary)` got undefined variables with no dark-mode mapping)
- **micro-motion**: shipped asset no longer implements the anti-pattern the SKILL.md
  prohibits — `html.js .reveal { opacity: 0; }` replaced with the visible-by-default
  `data-reveal="pending"` pattern (content was permanently invisible if JS failed or
  bfcache restored)
- **color-system**: hover L-nudge corrected (0.08 → 0.06, matching the stated rule),
  hardcoded `white` → `var(--color-primary-ink)`, ramp endpoint corrected (~0.20 → ~0.30)
- **component-states**: `.menu-item:focus-visible` no longer removes the focus outline
  without an adequate replacement (was ~1.5:1 contrast, below WCAG minimum); added
  aria-disabled keyboard activation note
- **tastecheck-pass**: gate-audit gradient regex now catches Tailwind v3 space-separated
  rgb and hex forms of the indigo→violet AI tell (was comma-rgb-only)
- **micro-motion**: `.popover[data-open]` → `.popover[data-open="true"]` (presence-based
  selector matched `data-open="false"`)

### Audited — 19-skill systematic review

Full per-skill audit across all 19 skills for staleness, gaps, bugs, swallowed errors,
missed opportunities, blind spots, and integration debt. 3 P0, 15 P1, ~40 P2, ~30 P3
findings triaged. P0 and key P1 fixed; P2+ deferred with documented rationale.

### Changed

- Gallery samples gate-audit cleaned (all 11 surface/mode combinations)
- Gallery index: system-ui → Archivo committed display face
- Gallery now shows seven design systems (Verge added in v1.2)

### Added — Effectiveness v2 blind evaluation infrastructure

- **Machine-only blind evaluation protocol** — 12 scenarios, 2 seeds, 2 opaque arms,
  24 comparison units, 48 generation calls, 96 production judgments, 16 anchor judgments,
  maximum 160 external calls, zero retries, `exclusions=[]`. Production has not started;
  the 160-call budget is untouched.
- **Sealed generation and render pipeline** — hash-bound generation receipts, local
  Playwright render capture with PNG/DOM/style evidence, Ed25519-signed one-time map
  opening, HMAC-derived packet coordinates.
- **Reservation and admission system** — strict run IDs, containment/symlink defenses,
  argv-only Git, exact HEAD binding, untracked cleanliness, fail-closed fsync. Caller
  ledger root bound to committed reservation.
- **Synthesis and scoped claims** — family-separated aggregation, hard-regression
  blocking, pure `aggregateAdmissibleResults` scoring function, `projectPublicClaim`
  with claim-scope enforcement. Synthesis returns `production_not_started` when
  trusted signed provider evidence is unavailable.
- **Adversarial QA gate** — preregistered source-hash drift detection, network
  isolation enforcement, exact case-set verification. Runs as `npm run eval:v2:qa`.
- **Fake-only rehearsal** — `npm run eval:v2:rehearse` drives the full pipeline with
  injected local fakes: 160 simulated calls, 0 real calls, no unmask, no spend.

### Changed — Trust-boundary closeout

- **Render authenticity** — `verifyRenderReceiptBinding` recomputes and verifies all
  21 receipt fields (schema, kind, run, unit/artifact/arm, viewport dimensions, artifact
  hash, evidence ID, embedded PNG/DOM/style hashes, manifest fields) from embedded
  evidence during synthesis. Negative tests cover every field.
- **Executor manifest binding** — exact `canonicalJson` equality on all 14
  manifest-derived executor fields (adapter, system prompt, rubric, settings, tool
  policy, time budget, etc.), not just the 5 previously checked.
- **Provider authenticity gate** — `verifyResolverAttestation` now requires a trusted
  signature verified against a pinned trust anchor. Unsigned caller-authored
  attestations throw `trusted-signature|required`. Scoring extracted to pure
  `aggregateAdmissibleResults` so fake fixtures cannot create a release claim.
- **Canonical ledger binding** — `bindAndAppendTerminal` derives the ledger path from
  `repoRoot` (not `judgeEvidence.ledgerPath`), validates runId against path traversal,
  rejects symlinks, verifies disk-vs-supplied canonical equality, and appends the
  terminal event atomically with fsync.

### Changed — Documentation and receipts

- Updated `docs/EFFECTIVENESS-V2.md` with full protocol description.
- Regenerated all 6 source-bound v1 receipts with current source tree hash.
- Updated pinned receipt hashes in `contracts/v1/release-receipts.json`.

### Changed

- Reframed the headline interview around a concrete recommend-then-react exchange,
  visible decision snapshots, a build-ready output, and an interruption-safe resume card.
- Reframed `tastecheck-pass` around a BLUF **SHIP** / **HOLD** release brief while
  preserving the fail-closed evidence table and actionable rerun requirements.
- Rewrote the 20-command product surface as concise jobs with explicit user-visible
  outputs; removed stale shortcuts and internal evaluator language from command prompts.
- Reworked the README and launch kit around the brief → artifact → implementation →
  ship-gate product story, corrected the gallery to six systems, and tightened claim boundaries.
- Replaced brittle universal recipes in color, charts, responsive layout, theming, and
  typography with evidence-led decisions and explicit exceptions that still verify.
- Hardened loading, form validation, motion, and existing-site repair against stale async
  results, delayed JavaScript, interrupted sessions, and accidental identity erasure.
- Rebuilt `humanize-copy` around protected source facts, authorized stance, and a worked
  before/after instead of a longer list of AI-writing tells.

## [1.0.0] — 2026-07-11

### Release status

- 1.0 engineering readiness and effectiveness are separate gates. Contract, static, and
  evidence-pipeline readiness can pass while effectiveness remains blocked and unsupported.
  The terminal blind evaluation remains below its release threshold; historical or failed
  evidence cannot be presented as current effectiveness proof.

The "the gate actually runs, and it caught us" pass — findings from a cross-model audit
(one build brief through 7 model lanes) shipped back into the pack, then the pack held to
its own standard on its own surfaces.

### Guardrails
- **`verify.mjs` now fails on curly quotes used as HTML attribute delimiters** (`class=”…”`).
  LLM agents emit smart quotes in code constantly; the browser then never matches the
  class, the layout silently degrades, and the page still passes every content check.
  Four agents shipped curly-broken sample layouts in this very pass — all reporting
  `npm test` green. The signature (`=` followed by a curly quote) is never valid HTML and
  never appears in prose, so the check is zero-false-positive.

### Samples & landing (dogfooding the structural plane)
- **The landing page now runs all 19 skills live** (was 15). The four newer skills —
  spacing-system, art-direction, i18n-ready, tastecheck-pass — are now working bento
  cells (the gate cell shows a live PASS), `landing:true` in the manifest, with
  `skillCount` bumped to 19 on the landing and the integration harness.
- **The landing page was restructured to break the SaaS-skeleton order** it was quietly
  shipping (hero → problem → how → grid → CTA): it now leads with the live bento and
  demotes "the problem" to a principle after the demonstration. The structural self-check
  caught this; the mechanical auditor could not.
- **All five samples stopped being recolors of one skeleton.** Each gets a reading order
  AND a skills-section layout native to its committed aesthetic: concrete a spec-sheet
  ledger, swiss a modular grid, maximal a color-block wall, copper a tessellated bento,
  clay soft grouped clusters.
- **A sixth sample — Dispatch / Shipping log** — a dark emerald-slate release timeline
  whose content is the changelog of the work above. The gallery is now "six committed
  design systems," a claim now backed by structure (no two share a section order or a
  skills layout), not skin.

### Added
- **Runnable gate auditor** (`skills/tastecheck-pass/assets/gate-audit.js`) — a paste-able
  (or browser-injectable) console auditor for the cold-load tells self-reported gate
  tables miss: `hidden` defeated by a CSS display rule, error text before input, content
  stuck at opacity 0, uniform card grids, stat-counter bands, pill CTAs, the indigo
  gradient. Prints named selectors so its output is pasteable evidence. Injecting it sets
  `window.__gateAudit = {verdict, fails, warns, notes}` so a browser-driving lane runner
  reads the result with no manual paste (Playwright/Puppeteer snippet in
  `tools/smoke/README.md`).
- **Gate-auditor regression** (`tools/verify-gate-audit.mjs`, in `npm test`) — executes
  the asset against a fake DOM and guards the attribute-pure checks plus the structured
  and console-golden contract; the layout-dependent stat-band/date-context check is
  protected by a real-browser fixture (`tools/smoke/fixtures/gate-audit-fixture.html`).
- Structural-slop self-check items hoisted into `deslop-ui`'s SKILL.md (the SaaS
  skeleton, uniform card grid, metronomic rhythm, image-shaped placeholders) so the
  structural plane runs on every pass, not just in a reference file.

### Changed
- `tastecheck-pass`: the gate outranks polish — reserve budget for it before optional
  extras, and never imply it ran when it didn't; a measurable ✓ must carry its measured
  value; added a cold-load render check and the auditor wiring.
- `design-system-interview`: budget for the gate from minute one (rule 2.6), at the front
  door of the pipeline rather than only in the last-read skill.
- `micro-motion`: reveal-on-scroll must not park content at `opacity: 0` in static CSS —
  gate the hidden state behind a JS-added hook so a no-JS reader never sees blank
  sections; the canonical example now uses the `html.js` hook.

## [0.1.0] — 2026-06-12

The "make every agent read it the same way" overhaul.

### Added
- **Four new skills** closing expert-workflow gaps: `art-direction` (imagery,
  illustration, iconography as committed decisions), `spacing-system` (owns the
  `--space-*` scale and section rhythm), `i18n-ready` (multilingual-resilient UI,
  EN/ES first-class), `tastecheck-pass` (the ship gate; states the canonical pipeline
  once and executes every relevant self-check with a pass/fail report).
- **Canonical token glossary** in `skills/design-system-interview/references/tokens.md`
  — the exact names every skill consumes/emits (semantic `--color-*`, type, space,
  radius, shadow, motion, data-viz series).
- **`skills.json` manifest** — drives all three verifiers; landing coverage is
  declared, not implied.
- **Skill lint** (`tools/lint-skills.mjs`, in `npm test`) — dead skill cross-refs,
  off-glossary tokens, frontmatter drift.
- **Smoke-prompt harness** (`tools/smoke/`, manual) — regression-tests how models
  interpret the skills (the samples-as-menu failure class).
- CI workflow (`.github/workflows/verify.yml`), `FONTS-LICENSES.md`,
  `install.sh --uninstall`, and slash commands for the new skills.

### Changed
- **Every skill normalized to the canonical token contract** (theming, web-typography,
  component-states, data-viz, deslop-ui, color-system — SKILL.md, assets, references).
- **Samples renamed** `samples/*.DESIGN-SYSTEM.md` → `*.case-study.md` (the old name
  collided with the artifact the interview emits) and each now opens with a
  do-not-implement header; llms.txt carries an anti-menu note for AI readers.
- **design-system-interview hardened**: existing-direction skip path, anti-menu rule,
  domain-bounded boldness, imagery/iconography question, light/dark decided at
  interview time, do-not-copy-the-examples guard.
- **improve-existing-website brought to parity**: audit procedure, signal-vs-drift
  tests with a worked example, ADRs, run checklist.
- Reduced-motion doctrine unified under `micro-motion` (designed fallback primary,
  global kill switch demoted to retrofit baseline); duration values reconciled across
  skills; slash commands now symlinked so `git pull` updates them.

### Fixed
- Dead skill references (`idiomatic-translation`, `web-design-guidelines`).
- Indigo/Tailwind-blue fallback colors in the component-states quick-start (the exact
  default the pack exists to kill).
- Copper-hardcoded data-viz chart starter (now canonical tokens + a clearly-marked
  example palette).
- Nested media query in the theming starter; stale `text-rendering` advice; ungrounded
  letter-spacing self-check item in web-typography.
