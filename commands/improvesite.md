---
description: Improve an existing site without erasing what already makes it itself
argument-hint: "[site/app/page path or URL]"
---

Load and apply the installed **improve-existing-website** skill (`~/.agents/skills/improve-existing-website/SKILL.md`, `.claude/skills/improve-existing-website/SKILL.md`, or repo-local `skills/improve-existing-website/SKILL.md`).

Inspect the rendered site and source before proposing a direction. Separate observed
evidence from inference, preserve working signals, and write `INFERRED-SYSTEM.md` with
the smallest high-leverage repair set. A material redesign waits for explicit approval.

Target: $ARGUMENTS (if empty, inspect the current site's primary user path).

Run the skill's self-check before reporting.

<!-- contract:v1:start -->
## Brownfield inspection/interview contract (generated)

Canonical detail: [../skills/improve-existing-website/references/interview-contract.generated.md](../skills/improve-existing-website/references/interview-contract.generated.md). Use the generated state machine; ask no more than 3 material questions and require approval for material redesign.
<!-- contract:v1:end -->
