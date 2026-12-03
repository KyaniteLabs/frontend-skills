# TasteCheck — Site Design System

> **North star:** A direct, evidence-first craft reference for developers building with AI coding agents. High-legibility display serif paired with a workhorse grotesque, restrained olive-charcoal dark ground with a single citron signal, and a calm warm-neutral light mode.

## Audience & Voice
Engineers and builders using AI coding agents who want zero rookie mistakes and zero generic template defaults. Direct, concrete, non-judgmental, and transparent about what is verified and what is not.

## Tokens (Canonical Source: `site/tokens.css`)
- **Theme modes:** Dark (default), Light (warm neutral paper + restrained warm neutral surface — never full-bleed neon fills), High-Contrast Dark, plus `forced-colors: active` system color mapping.
- **Dark Ground:** `--color-bg: oklch(20.675% .00601 121.96)` (olive-charcoal), `--color-surface-1: oklch(25.605% .01135 122.21)`, `--color-surface-recessed: oklch(17.5% .006 122)`.
- **Light Ground:** `--color-bg: oklch(96.5% .010 106.65)` (warm paper), `--color-surface-1: oklch(92.5% .012 106.65)` (restrained warm neutral surface), `--color-surface-recessed: oklch(89% .012 106.65)`.
- **Primary Signal:** Dark `--color-primary: oklch(91.992% .14819 113.11)` (citron, dark ink `oklch(20.675% .00601 121.96)` ≥ 13:1). Light `--color-primary: oklch(20.675% .00601 121.96)` (deep olive ink on warm paper ≥ 15:1), with citron reserved for tight highlight accents and dark-ink badges.
- **Border Roles (Split):**
  - `--color-border-subtle` (alias `--color-border`): hairline layout dividers.
  - `--color-border-control` (alias `--color-control-border`): ≥ 3:1 WCAG 1.4.11 non-text contrast for inputs and buttons in every theme mode.
- **Typography:**
  - Display: **Redaction** grade-0 (400/700), self-hosted WOFF2 in `site/fonts/` with metric-matched `Redaction Fallback` (`size-adjust: 96%`).
  - Body: **Archivo** (400/600), self-hosted WOFF2 in `site/fonts/` with metric-matched `Archivo Fallback` (`size-adjust: 104%`).
  - Mono: system monospace for commands, code, indices, and tabular counts (`font-variant-numeric: tabular-nums lining-nums`).
  - Scale: fluid `clamp()` steps with `rem` + `vw` middle terms (WCAG 1.4.4 zoom-safe), body measure `60ch`.
- **Elevation & Shape:** Architectural-ruled (`1px` structural hairlines, hairline control borders, zero decorative drop shadows, zero glassmorphism).
- **Density:** Zone-tiered — generous chapter rhythm paired with compact, scannable skill indices and live contract rails.

## Refusals
- No full-bleed high-chroma surfaces in light mode.
- No connected line/trend charts for nominal categories (use horizontal zero-baseline bars).
- No external font CDNs; all fonts self-hosted with `font-display: swap`.
- No invisible content when JS is disabled; theme persistence degrades cleanly to default dark or `prefers-color-scheme`.
- No internal CI/harness jargon in reader-facing copy.
