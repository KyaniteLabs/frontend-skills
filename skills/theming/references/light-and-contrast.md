# Light-theme mapping

Read when light is a supported mode. Establish the semantic structure in the product's
default mode, then map the same roles here.

## Choose endpoints from context
Pure white/black gives maximum nominal contrast. Softer endpoints can reduce glare in
some environments and support a warmer or quieter art direction; pure endpoints can be
appropriate for stark systems or user-selected high contrast. Test real text at target
brightness and preference settings instead of assigning one palette to a diagnosis.

- **Ground:** choose pure or softened white from brand, ambient use, and display context.
- **Ink:** choose black or near-black, then measure every real pair.
- **Neutrals:** true and hue-biased neutrals are both valid when their role is explicit.

## Elevation in light = monotonic surface steps + chosen material regime
Opposite of dark. In light, raised surfaces step monotonically lighter toward `#ffffff` over a grounded base, while recessed wells step darker:
```css
--color-surface-recessed:#ede8dd; --color-bg:#f6f3ec;
--color-surface-1:#fbf9f4; --color-surface-2:#ffffff;
--shadow-card:0 1px 2px rgb(0 0 0 / .06); --shadow-float:0 10px 30px rgb(0 0 0 / .12);
```
Commit to one elevation/material regime (`flat-hairline`, `layered-shadow`, `tactile-recessed`, or `architectural-ruled`) that fits the product domain—do not flatten tactile or recessed workstation surfaces into generic flat boxes. Split `--color-border-subtle` (hairlines) from `--color-border-control` (≥3:1 WCAG 1.4.11 for inputs and buttons).

## Accent contrast in light
- Accent **text/links** on the light ground need ≥4.5:1 — that usually means a *deeper*
  accent than you'd use on dark (e.g. OKLCH L≈0.50–0.55, higher chroma).
- Accent **fills** (buttons): the label on the fill must hit ≥4.5:1 — white on a mid
  accent, or dark ink on a light accent. Verify the pair, not the color.
- Choose neutral temperature from the content; do not import a stock gray without a role.

## Light → dark relationship (one token set)
Define roles once. Other authored modes remap them; forced colors lets system colors take
authority. Do not assume every product needs every authored mode.
