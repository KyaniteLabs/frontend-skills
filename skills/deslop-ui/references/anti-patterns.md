# Deslop UI — Anti-Pattern Catalog (with before/after)

The full reference for each AI visual tell: what it looks like in code, why it reads
as machine-generated, and the concrete fix. Read this when reviewing real code or
when you want the copy-paste correction. Everything here is checkable.

Background, in one line: a model asked to "build a landing page" with no constraints
returns the statistical average of its training data (Tailwind tutorials, 2019–2024).
That average is purple, centered, Inter, pill-buttoned. Deslopping = replacing the
averages with committed choices.

---

## 1. The purple gradient (the flagship tell)

**Before**
```css
.hero { background: linear-gradient(135deg, #6366f1 0%, #a855f7 100%); }
/* or Tailwind */ <section class="bg-gradient-to-br from-indigo-500 to-purple-500">
```
**Why it's a tell:** Tailwind shipped `bg-indigo-500` as the demo default ~2020; it
saturated tutorials and GitHub, so LLMs learned "modern UI = indigo/violet." Adam
Wathan publicly apologized for it in 2025. Indigo→violet on white is now the single
most recognizable AI fingerprint.
**Fix:** commit to one brand hue derived from the product's brief and references (never swap
indigo blindly into generic 2025/2026 teal). If you gradient, stay within-hue or to an
analogous neighbor, keep the spread small, and don't put it on a white page.
```css
:root { --color-primary: oklch(0.46 0.14 25); }              /* brief-derived hue (e.g. oxblood) */
.hero { background: var(--color-primary); color: var(--color-primary-ink); }
```

## 2. Pill CTA buttons

**Before** `<button class="rounded-full px-6 py-3 bg-indigo-500">Get started</button>`
**Why:** `border-radius: 9999px` on a text action button is template DNA when unmotivated by
the brief. Preserve documented functional pills (see SKILL.md), but don't default to them.
**Fix:** pick control radius from the committed system (`0–2px` brutalist/editorial, `4–6px`
technical/instrument, `8–10px` warm humanist). Keep `rounded-full` for chips, tags, avatars,
and icon-only controls unless the brief specifies pill CTAs.
```html
<button class="btn">Get started</button>   <!-- border-radius: var(--radius-control) -->
```

## 3. Same radius everywhere & non-concentric nesting

**Before:** every card, input, modal, button = `rounded-xl` (including a `12px` button nested
inside a `12px` card with `8px` padding, pinching the corner optically).
**Why:** uniformity signals "no system"; non-concentric nested corners are a prime 2026 optical tell.
**Fix:** role-based radius scale + concentric nesting math `r_inner = max(0, r_outer - pad)`.
```css
:root { --radius-control: 4px; --radius-card: 12px; --radius-pill: 9999px; }
.card        { border-radius: var(--radius-card); padding: 8px; }
.card .btn   { border-radius: var(--radius-control); } /* 12 - 8 = 4px concentric */
```

## 4. Uniform heavy shadow — AND its 2026 inverse (Over-Simplification Slop)

**Before (2024):** `class="shadow-2xl"` (or `shadow-lg`) on every card.
**Before (2026):** stripping a tactile workstation, DAW, or hardware instrument down to sparse
flat 1px boxes with giant padding (faux-Linear over-simplification).
**Why:** real interfaces have a **committed elevation/material regime** that fits their domain.
**Fix:** pick ONE of four regimes rather than forcing flat boxes everywhere:
- **flat-hairline** (editorial/utility), **layered-shadow** (spatial cards),
  **tactile-recessed** (hardware/pro-tools: recessed wells, inset shadows, specular top rim),
  or **architectural-ruled** (dense ledgers & spec sheets).
```css
:root { --shadow-card: 0 1px 2px rgb(0 0 0 / .06); --shadow-float: 0 8px 24px rgb(0 0 0 / .12); }
.modal { box-shadow: var(--shadow-float); }
```

## 5. Safe/default fonts

**Before:** `font-family: Inter, Roboto, system-ui` for everything.
**Why:** the "safe fonts" appear in thousands of examples; zero personality.
**Fix:** one distinctive display face, paired on contrast with a clean body face.
State the choice. (Defer to the `web-typography` skill for the full system.)
```css
/* editorial example */ --font-display: "Fraunces", Georgia, serif;
--font-body: "IBM Plex Sans", system-ui, sans-serif;
```
Note: even "anti-default" picks become defaults — Space Grotesk is now over-used by
models. Vary intentionally.

## 6. Timid type scale

**Before:** H1 `text-2xl font-semibold`, body `text-base`.
**Why:** small contrast = nothing leads; the page reads flat and templated.
**Fix:** real jumps — 3×+ size between display and body, weight extremes.
```css
h1 { font-size: clamp(2.5rem, 1.8rem + 3.5vw, 5rem); font-weight: 800; }
p  { font-size: 1.125rem; font-weight: 400; }
```

## 7. The centered-hero + three-icon-cards skeleton (and 2026 generic bento boilerplate)

**Before:** centered headline + subtext + one CTA, then a 3-column grid of identical
icon+title+blurb cards — OR swapping them into a generic 3-box dark bento grid with a teal/cyan dot.
**Why:** both are cloned template skeletons; swapping one template for a newer template is still slop.
**Fix:** derive the topology from the product's actual content and workflow: split/asymmetric
hero, ruled spec ledger, release timeline, dense instrument console with zone-tiered density,
or evidence comparison rows.
```html
<!-- split, asymmetric hero + ruled index ledger -->
<section class="hero-split">
  <div><h1>…</h1><p>…</p><button>…</button></div>
  <figure><img …></figure>
</section>
<ol class="ruled-ledger">
  <li><span class="idx">01</span><div><h3>…</h3><p>…</p></div></li>
  <li><span class="idx">02</span><div><h3>…</h3><p>…</p></div></li>
</ol>
```

## 8. `min-h-screen` flex-center on everything

**Before:** every `<section class="min-h-screen flex items-center justify-center">`.
**Why:** dead-center everything = no compositional intent.
**Fix:** intentional rhythm; left-anchored content; section heights that fit content.

## 9. Glassmorphism by default

**Before:** `backdrop-blur-lg bg-white/10 border border-white/20` on all cards.
**Why:** trendy effect applied indiscriminately; screams "vibe-coded 2024".
**Fix:** at most once, with purpose (sticky nav over a photo). Default cards are solid.

## 10. Background blobs / floating orbs

**Before:** absolutely-positioned blurred gradient circles drifting behind the hero.
**Why:** the canonical AI-hero decoration.
**Fix:** real atmosphere — subtle noise/texture, a committed flat field, or a relevant
image. Often: nothing is better.

## 11. Emoji section headers

**Before:** `<h2>🚀 Features</h2>`, `<h2>✨ Why us</h2>`.
**Why:** emoji-as-iconography is a chat-output tell, not design.
**Fix:** real headings; a consistent SVG icon set if you want marks, aligned and sized.

## 12. Gradient text headlines

**Before:** `bg-gradient-to-r from-indigo-500 to-pink-500 bg-clip-text text-transparent`.
**Why:** the purple tell, applied to type.
**Fix:** solid color; subtle within-hue gradient only if it serves the brand.

## 13. Functional slop (invisible until used)

- **No form states:** no required markers, validation, error/empty/loading. **Fix:**
  add them — see `form-ux` and `empty-states`.
- **Placeholder content left in:** "Lorem ipsum", "John Doe" ×3, "Company Name".
  **Fix:** realistic, varied content (names, lengths, avatars).
- **No focus states / a11y:** missing `:focus-visible`, ARIA, alt text. **Fix:**
  visible focus rings, labels, alt — run `a11y-pass`.

## 14. 2026 Slop Tells (Over-Simplification, Optical, Overlay & Dev-Leak)

- **Over-simplification slop:** flattening high-density pro-tools, audio/video/CAD benches,
  or telemetry consoles into sparse cards with huge empty margins. **Fix:** preserve domain
  density via zone-tiered layout, recessed wells, calibrated verniers, and compact rails.
- **Optical alignment & telemetry slop:** unaligned icon/text baselines, symmetric padding on
  icon+label buttons (looks lopsided), proportional figures jumping horizontally on live updates.
  **Fix:** asymmetric icon+label padding, `font-variant-numeric: tabular-nums lining-nums`,
  thin-space unit kerning (`0.18em`), and concentric nested radii.
- **Detached overlays & trapped mobile modals:** floating coachmarks stranded without an
  anchor caret, or tall mobile modals whose only close control is a tiny `×` under the iOS
  notch. **Fix:** visual tether/caret + viewport flip; thumb-zone `≥44px` close bar inside
  `100dvh` + `env(safe-area-inset-bottom)`.
- **Dev-artifact leaks:** `INTERNAL`, `TODO`, `FIXME`, `WIP`, `/app/`, `/workspace/`,
  `/Users/`, raw JSON/enum keys, `undefined`/`NaN`/`[object Object]` visible in rendered UI.
  **Fix:** strip every dev marker before shipping (pair with `humanize-copy`).

---

## The grep pass (framework-agnostic fast signal scan)

Scan CSS, HTML, JSX/TSX, Vue/Svelte, and token files (not only Tailwind classes in `src/`):
```bash
grep -rniE "rounded-full|9999px" .                                        # check pill CTAs
grep -rniE "indigo|violet|#6366f1|#a855f7|from-indigo|to-purple" .        # 2024 purple
grep -rniE "shadow-2xl|shadow-lg|backdrop-blur" .                         # uniform shadow/glass
grep -rniE "font-(inter|roboto)|'Inter'|\"Inter\"" .                      # unexamined default fonts
grep -rniE "TODO:|FIXME:|DO NOT SHIP|INTERNAL|/workspace/|/app/|/Users/" . # dev-artifact leaks
```
These are starting signals, not proof — confirm on the rendered page before changing.
