# Brownfield inspection state machine

Read this whenever evidence is incomplete, readiness is not high, a question may be
needed, a redesign could be material, or an interrupted inspection resumes.

## States

Run `inspect → infer → score → ask_or_skip → approve → execute → verify`. Resume from
the last completed state and re-read preserved signals; never restart by discarding
prior evidence.

## Evidence and inference

Label every direct observation **EVIDENCE**. Label every derived claim **INFERRED**.
Every claim about the existing system carries exactly one label. Preserve recognized
brand signals such as the logo mark, primary brand color, typographic voice, and
domain-specific terminology unless the user explicitly approves a change.

## Readiness and questions

Score six dimensions from 0 to 10: brand coherence, visual consistency, content clarity,
accessibility baseline, performance signals, and navigation clarity. Map the scores to an
explicit readiness band:

- **High readiness** (mean ≥ 7.0 and every dimension ≥ 5): proceed with targeted
  improvements without blocking questions; state what was inferred and cite evidence.
- **Medium readiness** (mean 4.5–6.9, or any dimension 3–4): ask at most three questions,
  each naming its unresolved dimension and explaining why the answer changes implementation.
- **Low readiness** (mean < 4.5, or any dimension ≤ 2): pause for an explicit scope decision
  (incremental stabilization vs approved material redesign) before editing.

If evidence is sufficient for a safe inference even in a mixed surface, state what was
inferred and use the no-question path.

## Approval and verification

A material redesign changes visual identity, structural layout, or brand voice beyond
incremental improvement. State alternatives and wait for explicit approval before it.
After execution, re-test changed behavior and report preserved signals, removed drift,
evidence, and remaining ambiguity.
