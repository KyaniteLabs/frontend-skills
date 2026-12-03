# TasteCheck

A frontend direction-and-verification toolkit for coding agents. It interviews for a design system, improves or deslops an existing UI, then judges the real rendered result with evidence and a fail-closed SHIP/HOLD gate. It is not an autonomous designer, and a SHIP is not proof that a UI has good taste.

## Who it is for

Developers and coding agents that build web UI and want it to stop looking AI-generated, without shipping a page that only looks finished.

## What ships

- **Skills:** 20 Markdown skills with machine-readable contracts, covering direction, foundations, component states, accessibility, copy and final verification. Any agent that reads files can use them.
- **Commands:** 20 Claude Code slash commands plus one alias. The front doors are `/designsystem`, `/deslop` and `/tastecheckpass`.
- **CLI:** `tastecheck` (`install`, `uninstall`, `audit`, `profile`, `calibrate`), from a git checkout or the npm package `@kyanitelabs/tastecheck`. `audit` runs a named-probe browser harness and returns SHIP or HOLD with `evidence.json`, screenshots and a `report.html` contact sheet.
- **Hermes plugin:** `plugins/tastecheck-hermes` brings the gate into the Hermes agent: audit tools, a completion gate that holds frontend tasks until a fresh SHIP, a signed verdict ledger, and the Desktop Taste Roll pane.
- **Gallery:** eight browser-rendered design systems for one product story.

## Principles

- **Evidence or HOLD.** A check counts only if it ran and cites what it saw. A required check that fails, did not run or has no evidence is HOLD.
- **Slop has two shapes.** The 2026 Slop & Craftsmanship Rubric v2 (in the `deslop-ui` skill) rejects generic AI tells and also over-simplified pages that strip out real craft and call it minimal.
- **Judgment stays accountable.** Subjective rows need a named design basis and a reviewer; automation does not replace them.
- **Claims stay inside the evidence.** The gate's error counts are measured on a small labeled corpus that mostly tests gate integrity. Whether TasteCheck makes interfaces better is not yet shown in a controlled comparison (effectiveness is BLOCKED).

## Where to read more

[README.md](README.md) for use and install, [ARCHITECTURE.md](ARCHITECTURE.md) for how the pieces fit, [docs/VERIFICATION.md](docs/VERIFICATION.md) for what is verified and how.
