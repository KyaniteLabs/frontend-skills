# Structure & Rhythm — committing the layout, not just the tokens

The hardest lesson: a committed palette and type system still produces **slop if the
*structure* defaults to the template** (centered hero → 3-step → uniform grid). The
interview must extract *structural* decisions too, and the `DESIGN-SYSTEM.md` must record
them. Color and font are the easy half; structure and rhythm are where pages actually
escape the average. Read this when running the interview and when writing the spec.

## Why this matters
We shipped pages that were palette-correct and type-correct and *still* generic, because
the layout was the AI-SaaS skeleton. Structure is a first-class design decision — treat it
like color, not an afterthought. (See `deslop-ui` → `structural-tells.md` for the failure
catalogue this prevents.)

## The structure & rhythm questions (add to the interview)

Ask these alongside the visual ones; land each on a committed answer in the spec.

1. **Composition — symmetric or asymmetric?** "Centered single-column (calm, classic) or
   asymmetric/offset (dynamic, editorial)?" Default to *committing to one*; reflexive
   centered is a tell. → records `composition: asymmetric|centered, with <focal logic>`.
2. **Spatial motif — what organizes the layout?** Is there a structural idea from the
   references — an exposed modular grid, ruled ledger rows, tactile recessed instrument bays,
   columnar seams, or overlapping editorial plates? "Your references had studio hardware →
   recessed telemetry bays and knurled control rails, not flat marketing cards." → records the motif.
3. **Rhythm — metronomic, syncopated, or zone-tiered?** "Should sections feel even and regular,
   varied by content pressure, or zone-tiered (spacious framing + dense calibrated control
   bays)?" → records `rhythm` + how zones vary.
4. **Density & material depth — spacious, balanced, dense, or zone-tiered?** Commit the
   elevation regime (`flat-hairline`, `layered-shadow`, `tactile-recessed`, or
   `architectural-ruled`) so downstream skills never flatten rich pro-tools.
5. **The ONE structural signature.** "What's the single memorable structural move —
   oversized index numerals, an exposed 12-col grid, a calibrated vernier control well, or
   a ruled timeline?" Designed pages have one; slop has none. → records the signature.
6. **Section inventory — what sections, in what order?** Don't default to the SaaS stack or
   a generic 3-box bento. Decide which sections the *content* needs and how they're treated.

## Recording it in DESIGN-SYSTEM.md
Add a **Structure** block to the committed spec, e.g.:
```
## Structure & rhythm
- Composition: asymmetric split header + two-column ruled index ledger.
- Spatial motif: architectural column rules and oversized index numerals (not a bento grid).
- Rhythm: zone-tiered — generous chapter openings paired with dense, scannable specimen rows.
- Density & elevation: zone-tiered · architectural-ruled (or tactile-recessed for instruments).
- Signature: oversized index numerals + hairline specification ledger.
- Section order: split hero → evidence comparison → specimen ledger → live controls → install.
  (NOT the generic hero→3-step→equal-cards skeleton or reflexive 2026 dark bento.)
```

## The rule
**If you can't name the structural choice, it's a default — and a default is slop.**
The other skills (responsive-layout, the page build) execute this structure; `deslop-ui`
audits the built page against it. Structure is committed here, first.

## Self-check (structure half of the interview)
- [ ] Composition decided (asymmetric vs centered) — not reflexive-centered.
- [ ] A spatial motif named (or deliberately "none, pure type").
- [ ] Rhythm decided (syncopated vs even) and how sections vary.
- [ ] One structural signature chosen.
- [ ] Section inventory/order decided by content, not the SaaS template.
- [ ] All recorded in the DESIGN-SYSTEM.md Structure block.
