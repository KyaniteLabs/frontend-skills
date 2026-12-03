---
description: Decide whether finished frontend work can ship, with evidence
argument-hint: "[project/page to gate, optional]"
---

Load and apply the installed **tastecheck-pass** skill (`~/.agents/skills/tastecheck-pass/SKILL.md`, `.claude/skills/tastecheck-pass/SKILL.md`, or repo-local `skills/tastecheck-pass/SKILL.md`).

Run the gate on the real artifact. Lead with **SHIP** or **HOLD**, the blocker count, and
the fastest credible path forward. Then attach the evidence table with measured browser,
keyboard, contrast, zoom, motion, cold-load, and against-spec results. Unsupported `n/a`
and claimed-but-unrun checks are failures.

Target: $ARGUMENTS (if empty, gate the most recent build in context).

This is step 3 of 3. For a browser evidence bag, run
`npx @kyanitelabs/tastecheck check <url-or-path>` (or from a git checkout,
`node skills/tastecheck-pass/assets/cdp-qa.mjs <url-or-path>` — eighteen-probe CDP
harness; Node 22+ and local Chrome; writes `evidence.json`, visual contact sheet
`report.html`, and screenshots). It does not replace judging against the spec.
If the verdict is HOLD on generic-looking UI, route the repair to `/deslop`.

Run the skill's self-check before reporting.
