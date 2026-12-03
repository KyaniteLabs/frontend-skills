---
description: Replace generic UI decisions with a coherent, brief-specific system
argument-hint: "[file/path or text, optional]"
---

Load and apply the installed **deslop-ui** skill (`~/.agents/skills/deslop-ui/SKILL.md`, `.claude/skills/deslop-ui/SKILL.md`, or repo-local `skills/deslop-ui/SKILL.md`).

Diagnose the surface, structure, and verbal planes. Preserve real brand and product
signals; replace generic decisions with a coherent direction. Return the highest-impact
findings, the replacement logic, and the repaired result. Deleting a tell without choosing
what belongs there is incomplete.

Target: $ARGUMENTS (if empty, apply to the current file / most recent work in context).

Run the skill's self-check before reporting.

This is step 2 of 3. If there is no `DESIGN-SYSTEM.md` to judge against, suggest `/designsystem`
first. When the repairs land, the next step is `/tastecheckpass`.
