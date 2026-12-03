# TasteCheck design preflight

This is the design preflight for the TasteCheck mark. Write one before any icon, logo or visual-identity asset.

## 1. Purpose

**User outcome:** a coding agent's UI stops looking AI-built and ships only when a gate says SHIP with evidence (README, v1.7.0).

The mark has to carry *judgement*: an honest yes or no, not decoration.

## 2. Title ↔ stone ↔ purpose

| Element | Choice | Evidence class |
|---|---|---|
| Product | TasteCheck: taste interview, deslop pass, SHIP/HOLD gate | Repo README (verified) |
| Stone | **Tiger's eye**, as the *handle material* and not an eye motif | Maintainer stone choice, 2026-10-25 |
| Mineral fact | Chatoyant quartz-group stone, golden to red-brown, silky lustre. It forms from parallel quartz intergrown with altered amphibole fibres (mostly limonite). | Wikipedia, "Tiger's eye" (fetched 2026-11-10) |
| Retail canon | "courage, integrity and right use of power", "the good judgement needed…" | Crystal Vaults, tigers-eye entry (fetched 2026-11-10). This is **retail belief**, not science. |
| Fit | Judgement and integrity map to a gate that refuses to pass unproven work. You grip the stone to make the call. | Our metaphor, built on the two rows above |

## 3. Rejected metaphors

- An eye, a pupil or tiger stripes. This is stone-lock law: tiger's eye is a material, not a motif.
- Blue apatite or cyan crystal. That is DialectOS's stone, and r15 used it by mistake.
- Any r15-style "halfway" loupe variant. Review, 2026-11-10: "they all look the same". The next round must change form and composition, not just tune the material.
- Sparkles, glints, orange or pink flecks inside a lens. R21 was rejected in review for exactly this.
- A literal checkmark badge or a shield. That is generic SaaS template slop.
- Any glyph on a die or stamp face. In r17 a "tick relief" rendered as a "/" (which reads as "prohibited"), a "T", or a chart line. Die faces stay plain.
- r20 seal stamp and hallmark punch. Review, 2026-11-10: "too different". New objects drift away from the mark that was liked.
- r17 losers: the loupe (still reads as a lens on a stick), the tastevin (the stone covers only 12% of it, and it reads as a frying pan), and the go/no-go gauge (13% coverage, which reads as a pen at 32 px).

## 4. Material reference

- **Habit:** dense honey-gold to deep brown body. Golden and dark-brown bands alternate *across* the piece, and inside each band fine fibres run perpendicular to the band edges. The chatoyant sheen lights one band while its neighbour falls dark (Smithsonian GeoGallery specimen; Science News, "Eye of the Tiger"). Not rust, leather, wood, amber or faceted gem.
- **r17 correction (paired audit, 2026-11-10):** the r17 prompt asked for fibres and the light band running *along* the handle. That is wood-grain and brushed-metal geometry, and all 10 renders read as orange wood or copper, at a measured hue of 21–25° and saturation of about 0.9. Target: median hue at least 33° and saturation at most 0.7. *(Superseded after r19: #C08A2E is itself saturation 0.76, so the saturation cap was wrong. Use raw colour near the two target swatches, with no global grade.)*
- **r19 correction:** at 32 px, regular bands read as yellow-and-black stripes. Use one dominant gold body with at most two thin, irregular brown seams, dark area at most 25%, gold-to-dark contrast at most 2.5:1, judged at 32 px.
- **Family renders of the same stone:** TasteCheck R21 master (PR #105). Its handle is right; its lens sparkles are rejected. Earlier rounds (r2, r8) are kept outside this repository.

## 5. Family icon law and form proposal

**Family construction:** one hero object at about 80% fill, a three-quarter view from about 20° above, a key light from the upper left, dark brushed gunmetal with narrow cold-silver catches, and real mineral substance. No glow, flare, sparkle, cast shadow or text. The background is flat for keying.

**Current direction (review, 2026-11-10, after r20):** the seal and punch were "too different". Go back to the R21 loupe and keep its rim, iris lens, handle, pose and proportions. Change only the light: no sparkles, no rainbow glints. In r22, review called candidate A (`tc22-clean-v1`) "closest". This supersedes the r15 "change the form" note and the r17 loupe rejection, because both of those were judged against r15-style variants, not against R21.

**Round r17 concepts (superseded).** Each one is a different object, and each carries a tiger's-eye handle:

| ID | Object | Why it fits TasteCheck |
|---|---|---|
| A | Go/no-go plug gauge (two-ended machinist gauge) | The literal binary gate: one end passes, the other must not |
| B | Hallmark punch (assayer's steel stamp) | Assay: you mark the metal only after it has been tested |
| C | Tasting spoon (sommelier's tastevin) | *Taste* check: a small cup for judging |
| D | Jeweller's loupe, folding, closed-case | Inspection. It differs from r15 in form (a pivoting case, not a magnifier on a stick) |
| E | Wax-seal stamp | The sign-off seal: nothing leaves without it |

**Assumption:** "handle material" means the tiger's eye is the part you hold. It is not a lens, a body or an inlay.

## 6. Typography

The lockup follows family law: Chakra Petch Bold700 product name, plus the "by KyaniteLabs" Medium500 endorsement. Compose it only after the mark is approved.

## 7. Platform conventions

| Surface | Convention |
|---|---|
| README / GitHub social | Transparent mark, 512 px and 1024 px |
| Claude Code / skill catalog | Square PNG, legible at 32 px |
| Favicon (if a site exists) | 64 px plus apple-touch, opaque tile |

## 8. UI colour

Take accents from the stone: honey gold (about #C08A2E) and deep brown (about #4A2E14) over the family gunmetal. **Assumption:** this stays unchanged until the mark is approved.

### 8a. Resonant Field is TasteCheck's face (2026-11-11)

Decision: TasteRoll and the Resonant Field theme share one taste engine.

- **Inputs:** Keep/Pass on rolled columns (and the gate's SHIP/HOLD), plus Resonant Field preset picks and settled custom tunes.
- **Colour comes from the theme, not the stone.** Rolled columns are painted from Resonant Field's six presets (Indigo, Verdant, Daylight, Graphite, ROSI, Walnut) through the same `palette()` that builds the theme. These are the user's page colours, not TasteCheck identity, so the stone accents above still govern the mark.
- **Both ways:** theme picks lean the next rolls; kept rolls (and two or more picks) offer a "Resonant Field · Your taste" theme. It is only offered; the learner never switches the theme.
- **Floors are never learnable.** Every rolled pair is held to 4.5:1 text and 3:1 control borders in every preset and mode, tested in CI.
- **The theme still works alone.** With the gate off, the themes and the Appearance card behave exactly as the standalone theme did.
- **Assumption:** the six preset fields are the whole colour space for now; adding one appends to the end so old seeds replay.

Approval: maintainer visual review.
