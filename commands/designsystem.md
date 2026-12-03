---
description: Turn a vague frontend brief into a build-ready design direction
argument-hint: "[what you're building, optional]"
---

Load and apply the installed **design-system-interview** skill (`~/.agents/skills/design-system-interview/SKILL.md`, `.claude/skills/design-system-interview/SKILL.md`, or repo-local `skills/design-system-interview/SKILL.md`).

Inspect the brief and existing evidence, recommend a concrete direction, then ask only
the questions that would materially change the build. Reflect each decision as it lands.
Finish with the one-line direction, `DESIGN-SYSTEM.md`, explicit refusals, semantic-token
handoff, readiness state, and first build action.

This is step 1 of 3 for greenfield builds (for an existing site with live identity to
preserve, start with `/improvesite` instead). Once UI exists, the next step is `/deslop`
to remove generic tells while preserving intentional craft and domain density, then
`/tastecheckpass` before shipping. Pull in the specialist skills (type, color, spacing,
states, forms, motion) as the build needs them; you don't need to call them by hand.

Context: $ARGUMENTS

<!-- contract:v1:start -->
## Greenfield interview contract (generated)

Canonical detail: [../skills/design-system-interview/references/interview-contract.generated.md](../skills/design-system-interview/references/interview-contract.generated.md). Use 4–10 exchanges; unresolved dimensions must be evidence-dependent recommendations or explicit abstentions, and implementation handoff requires explicit confirmation.
<!-- contract:v1:end -->
