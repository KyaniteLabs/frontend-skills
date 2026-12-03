# OKLCH Ramp Generator (sRGB Gamut-Clamped)

Drop-in math to produce a gamut-safe ramp for any hue, with binary-search sRGB chroma
clamping (so yellow/cyan stops never clip unpredictably) and full 50–950 neutral stops.

## JS (browser/Node) — gamut-clamped OKLCH ramp + full neutrals
```js
function oklchToLinearSrgb(L, C, H) {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad), b = C * Math.sin(rad);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

function inSrgbGamut(L, C, H) {
  return oklchToLinearSrgb(L, C, H).every(v => v >= -1e-6 && v <= 1 + 1e-6);
}

// Binary-search largest sRGB-valid chroma <= targetC for (L, H)
function clampChroma(L, targetC, H) {
  if (inSrgbGamut(L, targetC, H)) return targetC;
  let lo = 0, hi = targetC;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (inSrgbGamut(L, mid, H)) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo * 1000) / 1000;
}

// hue in degrees; returns gamut-safe {50..900} OKLCH strings
function ramp(hue) {
  const stops = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];
  const Ls    = [0.97, 0.93, 0.86, 0.78, 0.70, 0.62, 0.54, 0.46, 0.38, 0.30];
  const Cs    = [0.02, 0.04, 0.07, 0.10, 0.14, 0.16, 0.16, 0.14, 0.11, 0.08];
  const out = {};
  stops.forEach((s, i) => {
    const c = clampChroma(Ls[i], Cs[i], hue);
    out[s] = `oklch(${Ls[i]} ${c} ${hue})`;
  });
  return out;
}

// Full 50–950 neutral ladder tinted subtly toward brand hue (C = 0.008–0.012)
function neutrals(hue, chroma = 0.01) {
  const Ls = {
    50: 0.985, 100: 0.96, 200: 0.90, 300: 0.82, 400: 0.70,
    500: 0.56, 600: 0.44, 700: 0.34, 800: 0.25, 900: 0.18, 950: 0.13,
  };
  const out = {};
  for (const [k, l] of Object.entries(Ls)) {
    out[k] = `oklch(${l} ${clampChroma(l, chroma, hue)} ${hue})`;
  }
  return out;
}

const b = ramp(250);
console.log(Object.entries(b).map(([k, v]) => `  --brand-${k}: ${v};`).join("\n"));
```

## Hex fallback
Use a CSS build step (PostCSS `@csstools/postcss-oklab-function`) to emit sRGB hex before
each OKLCH line, or convert via `culori` (JS):
```js
import { formatHex } from 'culori';
const hex = formatHex({ mode: 'oklch', l: 0.54, c: 0.16, h: 250 });
```

## Harmony helper
```js
const analogous  = h => [(h + 330) % 360, h, (h + 30) % 360];
const complement = h => (h + 180) % 360;
const triad      = h => [h, (h + 120) % 360, (h + 240) % 360];
```

## Usage
1. Pick brand hue (e.g. 250). Generate gamut-clamped `ramp(hue)` + `neutrals(hue)`.
2. Pick accent hue via a harmony helper; generate its ramp.
3. Add semantic state colors at matched L/C (verify light warning `L <= 0.52` on white).
4. Map semantic tokens (`--color-primary: var(--brand-600)`, `--color-primary-ink: var(--neutral-50)`).
5. Verify WCAG 2.2 contrast on every real foreground/background pair across all modes.
