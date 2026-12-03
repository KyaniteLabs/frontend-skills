---
description: Turn a comparison question into an honest, accessible chart or table
argument-hint: "[the data / chart request]"
---

Load and apply the installed **data-viz** skill (`~/.agents/skills/data-viz/SKILL.md`, `.claude/skills/data-viz/SKILL.md`, or repo-local `skills/data-viz/SKILL.md`).

State the comparison question and data limitations first. Choose the form from the task,
reading surface, density, and uncertainty—not a numeric shortcut. Keep geometry honest,
label directly where practical, use theme tokens, and provide an equivalent accessible
table plus a useful caption.

Request: $ARGUMENTS

Run the skill's self-check and return the comparison, chosen form, measurements, and remaining failures.
