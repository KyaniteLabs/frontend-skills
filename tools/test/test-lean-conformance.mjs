#!/usr/bin/env node
/**
 * Differential conformance: Lean kernel-checked policy vectors vs TasteCheck JS.
 *
 * Reads verification/lean/policy-vectors.json (written by `lake exe exportPolicy`,
 * freshness-checked by verification/lean/verify.sh) and cross-checks:
 *
 *   1. The shipped colour math, extracted verbatim from source:
 *      - release-gate.mjs `luminance`, `computedRatio`, `minimum`, pass/fail rule
 *      - cdp-qa.mjs `lum`, `ratio`, `over`
 *      against the certified sRGB transfer enclosures for all 256 8-bit codes, the exact
 *      contrast boundary pairs (4.49/4.50, 2.99/3.00, 0.04045, white/black) and the
 *      alpha-compositing vectors.
 *   2. The shipped release-gate blocker predicate and status normalisation (extracted
 *      verbatim) against every gate row vector and the gate candidate scenarios.
 *   3. The shipped paired-lift synthesis (`synthesizePairedJudgments`, imported) against
 *      exact-threshold lift vectors. Known float-boundary divergences are pinned below
 *      and must stay in the fail-closed direction.
 *   4. Geometry, clamp, tick, target and latch laws have no shipped JS implementation
 *      yet; they are checked against the small JS reference interpreter in this file,
 *      which is the implementation future checks should import or copy.
 *
 * Fail-closed: a missing vector file, a source anchor that no longer matches, or any
 * unpinned disagreement exits 1. Mutation self-checks prove the vectors would catch a
 * wrong luminance coefficient, upward rounding at a threshold, and a blocker predicate
 * that accepts required n/a.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { synthesizePairedJudgments } from "../evals/evaluators/paired-lift.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const VECTORS = join(ROOT, "verification/lean/policy-vectors.json");
const RELEASE_GATE = join(ROOT, "skills/tastecheck-pass/assets/release-gate.mjs");
const CDP_QA = join(ROOT, "skills/tastecheck-pass/assets/cdp-qa.mjs");

/**
 * Exact-threshold paired-lift cases where the shipped float pipeline disagrees with the
 * exact rational rule `mean_delta >= 0.60`. Each one computes a mean of 0.6 that lands a
 * few ULPs below 0.6, so the JS reports `no_material_lift` for an exact 3/5 lift.
 * Direction is fail-closed (never a false "improved"), but it is a spec deviation in
 * tools/evals/evaluators/paired-lift.mjs. Remove an id once the evaluator compares
 * exactly (e.g. `5 * totalDelta >= 3 * judgments * dimensions` on integer sums).
 */
const KNOWN_LIFT_DIVERGENCES = new Set();

let checks = 0;
const failures = [];
const notes = [];
function check(condition, message) {
  checks++;
  if (!condition) failures.push(message);
}

if (!existsSync(VECTORS)) {
  console.error(`FAIL: ${VECTORS} missing; run bash verification/lean/verify.sh --update`);
  process.exit(1);
}
const vectors = JSON.parse(readFileSync(VECTORS, "utf8"));
if (vectors.schema !== "tastecheck.lean-policy-vectors/v1") {
  console.error(`FAIL: unexpected vector schema ${vectors.schema}`);
  process.exit(1);
}

/* ---------- source extraction (verbatim, fail closed on drift) ---------- */

function extract(path, regex, label) {
  const match = readFileSync(path, "utf8").match(regex);
  if (!match) {
    console.error(`FAIL: source anchor for ${label} not found in ${path}; update the extraction to the new code shape`);
    process.exit(1);
  }
  return match[0];
}

const rgLuminanceSrc = extract(RELEASE_GATE, /const luminance = \(color\) => color\.map\([\s\S]*?\.reduce\([^;]*;/, "release-gate luminance");
const rgVerdictSrc = extract(RELEASE_GATE, /const \[lighter, darker\] = [^\n]*\n\s*const computedRatio = [^\n]*\n\s*const minimum = [^\n]*\n\s*if \(computedRatio < minimum\) passed = false;/, "release-gate contrast verdict");
const rgBlockedSrc = extract(RELEASE_GATE, /const validOptionalNa = [^\n]*\n\s*return [^\n]*;/, "release-gate blocker predicate");
const rgStatusSrc = extract(RELEASE_GATE, /const status = \["pass", "fail", "n\/a"\]\.includes\(row\.status\) \? row\.status : "fail";/, "release-gate status normalisation");
const cdpLumSrc = extract(CDP_QA, /const lum = \(\[r, g, b\]\) => \{[\s\S]*?\n {2}\};/, "cdp-qa lum");
const cdpRatioSrc = extract(CDP_QA, /const ratio = \(a, b\) => \{[^\n]*\};/, "cdp-qa ratio");
const cdpOverSrc = extract(CDP_QA, /const over = \(top, bot\) => \{[\s\S]*?\n {2}\};/, "cdp-qa over");

const build = (src, ret, ...params) => new Function(...params, `"use strict";\n${src}\n${ret}`);
const rgLuminance = build(rgLuminanceSrc, "return luminance;")();
const makeRgVerdict = (luminance, src = rgVerdictSrc) => build(src, "return { computedRatio, passed };", "luminance", "foreground", "background", "pair", "passed");
const rgVerdict = makeRgVerdict(rgLuminance);
const rgBlocked = build(rgBlockedSrc, "", "row", "check");
const rgStatus = build(rgStatusSrc, "return status;", "row");
const cdp = build(`${cdpLumSrc}\n${cdpRatioSrc}\n${cdpOverSrc}`, "return { lum, ratio, over };")();

/* ---------- helpers ---------- */

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const big = (s) => BigInt(s);
const S = Number(vectors.color.scale);
const LUM = Number(vectors.color.luminance_scale);
const EPS_LIN = 1e-12;
const EPS_RATIO = 1e-9;
const within = (x, lo, hi, eps) => x >= lo - eps && x <= hi + eps;
const KIND_FOR_LEVEL = { aa_body: "body", aa_large: "large", non_text: "ui" };

/* ---------- 1. colour ---------- */

function checkTransfer(luminance, label) {
  let bad = 0;
  for (const t of vectors.color.transfer) {
    const v = luminance([t.code, t.code, t.code]);
    if (!within(v, Number(t.lo) / S, Number(t.hi) / S, EPS_LIN)) bad++;
  }
  return bad;
}

check(vectors.color.transfer.length === 256, "transfer table must cover all 256 8-bit codes");
check(checkTransfer(rgLuminance) === 0, "release-gate luminance leaves the certified sRGB enclosure for some 8-bit code");
check(checkTransfer(cdp.lum) === 0, "cdp-qa lum leaves the certified sRGB enclosure for some 8-bit code");
for (const t of vectors.color.transfer) {
  check(t.branch === t.legacy_0_03928_branch, `code ${t.code}: 0.03928 and 0.04045 thresholds disagree`);
}
check(vectors.color.transfer[10].branch === "linear" && vectors.color.transfer[11].branch === "power", "0.04045 boundary must split codes 10 and 11");

function checkPairs(luminance, verdictFn, label) {
  const problems = [];
  for (const p of vectors.color.pairs) {
    const fg = hexToRgb(p.fg);
    const bg = hexToRgb(p.bg);
    const lf = luminance(fg);
    const lb = luminance(bg);
    if (!within(lf, Number(p.fg_lum_lo) / LUM, Number(p.fg_lum_hi) / LUM, EPS_LIN)) problems.push(`${label} ${p.id}: fg luminance ${lf} outside Lean enclosure`);
    if (!within(lb, Number(p.bg_lum_lo) / LUM, Number(p.bg_lum_hi) / LUM, EPS_LIN)) problems.push(`${label} ${p.id}: bg luminance ${lb} outside Lean enclosure`);
    for (const [level, kind] of Object.entries(KIND_FOR_LEVEL)) {
      const lean = p.verdicts[level];
      const js = verdictFn(luminance, fg, bg, { kind }, true);
      if (!within(js.computedRatio, Number(p.ratio_lo), Number(p.ratio_hi), EPS_RATIO)) problems.push(`${label} ${p.id}: ratio ${js.computedRatio} outside [${p.ratio_lo}, ${p.ratio_hi}]`);
      if (lean === "unknown") continue;
      if ((lean === "pass") !== js.passed) problems.push(`${label} ${p.id} ${level}: JS ${js.passed ? "pass" : "fail"} vs Lean ${lean}`);
    }
  }
  return problems;
}

const pairProblems = checkPairs(rgLuminance, rgVerdict, "release-gate");
checks += vectors.color.pairs.length * 3;
failures.push(...pairProblems);

for (const p of vectors.color.pairs) {
  const r = cdp.ratio(hexToRgb(p.fg), hexToRgb(p.bg));
  check(within(r, Number(p.ratio_lo), Number(p.ratio_hi), EPS_RATIO), `cdp-qa ratio ${p.id}: ${r} outside [${p.ratio_lo}, ${p.ratio_hi}]`);
}

const trap = vectors.color.pairs.find((p) => p.id === "rounding-trap-4.50");
check(trap && trap.verdicts.aa_body === "fail", "rounding-trap-4.50 vector must fail AA body");
if (trap) {
  const js = rgVerdict(rgLuminance, hexToRgb(trap.fg), hexToRgb(trap.bg), { kind: "body" }, true);
  check(js.computedRatio.toFixed(2) === "4.50" && js.passed === false, "release-gate must fail a 4.4999 ratio that prints as 4.50");
}

for (const c of vectors.color.compositing) {
  const a = c.alpha_255 / 255;
  const out = cdp.over([c.top, c.top, c.top, a], [c.bottom, c.bottom, c.bottom, 1]);
  check(Math.abs(out[0] - c.scaled_by_255 / 255) <= 1e-9, `cdp-qa over alpha=${c.alpha_255} top=${c.top} bot=${c.bottom}: ${out[0]} vs ${c.scaled_by_255 / 255}`);
  check(out[0] >= 0 && out[0] <= 255 && out[3] === 1, `cdp-qa over leaves [0,255] for alpha=${c.alpha_255}`);
}

for (const theme of vectors.color.theme_matrix) {
  const palette = new Map(theme.palette.map((e) => [`${e.mode}\u0000${e.token}`, e.color]));
  let allPass = true;
  for (const cell of theme.cells) {
    const fg = palette.get(`${cell.mode}\u0000${cell.fg}`);
    const bg = palette.get(`${cell.mode}\u0000${cell.bg}`);
    const level = theme.pairs.find((p) => p.fg === cell.fg && p.bg === cell.bg).level;
    let js = "fail";
    if (fg && bg) js = rgVerdict(rgLuminance, hexToRgb(fg), hexToRgb(bg), { kind: KIND_FOR_LEVEL[level] }, true).passed ? "pass" : "fail";
    if (js !== "pass") allPass = false;
    check(js === cell.verdict, `theme ${theme.id} ${cell.mode} ${cell.fg}/${cell.bg}: JS ${js} vs Lean ${cell.verdict}`);
  }
  check(allPass === theme.matrix_pass, `theme ${theme.id}: matrix verdict JS ${allPass} vs Lean ${theme.matrix_pass}`);
}

/* ---------- 2. release gate ---------- */

/** Adapter from the Lean row model to release-gate's normalised row shape. */
function jsRow({ status, verified, absence_proven: absenceProven, row_count: count }, check) {
  if (count === 0) return { status: "fail", validation_errors: ["missing ledger row"] };
  const errors = [];
  if (!["pass", "fail", "n/a"].includes(status)) errors.push("status must be pass, fail, or n/a");
  if (!verified) errors.push("evidence.sha256 does not match canonical complete evidence content");
  if (status === "n/a" && check.na_policy !== "subject_absence") errors.push("required row may not use n/a");
  if (status === "n/a" && !absenceProven) errors.push("n/a requires subject_absent=true evidence");
  if (count > 1) errors.push(`duplicate ledger rows: ${count}`);
  return { status: rgStatus({ status }), validation_errors: errors };
}
const jsCheck = (c) => ({ id: c.id ?? 1, required: c.required, na_policy: c.na_policy ? "subject_absence" : "none" });

function gateRowsAgree(blocked) {
  let bad = 0;
  for (const v of vectors.gate.row_vectors) {
    const c = jsCheck(v);
    const ok = v.row_count === 1 && !blocked(jsRow(v, c), c);
    if (ok !== v.check_ok) bad++;
  }
  return bad;
}
const rowDisagreements = gateRowsAgree(rgBlocked);
checks += vectors.gate.row_vectors.length;
if (rowDisagreements) failures.push(`release-gate blocker predicate disagrees with Lean on ${rowDisagreements} row vectors`);

for (const cand of vectors.gate.candidates) {
  const catalog = cand.catalog.map(jsCheck);
  const ids = catalog.map((c) => c.id);
  const known = new Map(catalog.map((c) => [c.id, c]));
  let catalogBlocked = cand.rows.some((r) => !known.has(r.check_id));
  const catalogComplete = new Set(ids).size === ids.length;
  const blockers = [];
  for (const c of catalog) {
    const mine = cand.rows.filter((r) => r.check_id === c.id);
    const first = mine[0] ?? {};
    const row = jsRow({ status: first.status, verified: first.verified, absence_proven: first.absence_proven, row_count: mine.length }, c);
    if (rgBlocked(row, c)) blockers.push(c.id);
  }
  if (catalogBlocked) blockers.push("catalog");
  const eligible = cand.policy_valid && cand.source_current && cand.evidence_complete && catalogComplete && blockers.length === 0;
  check((eligible ? "SHIP" : "HOLD") === cand.verdict, `gate candidate ${cand.id}: JS ${eligible ? "SHIP" : "HOLD"} vs Lean ${cand.verdict}`);
}

/* ---------- 3. paired lift ---------- */

const DIMS = ["d1", "d2", "d3", "d4", "d5"];
const seenDivergences = new Set();
for (const v of vectors.eval.paired_lift) {
  const judgments = v.judgments.map((j) => ({
    preference: j.preference,
    candidate_scores: {
      A: Object.fromEntries(DIMS.map((d, i) => [d, j.A[i]])),
      B: Object.fromEntries(DIMS.map((d, i) => [d, j.B[i]])),
    },
    regression_flags: j.hard_flags.map((candidate) => ({ candidate, category: "accessibility" })),
  }));
  for (const label of ["A", "B"]) {
    const lean = v[`verdict_upgraded_${label}`];
    const js = synthesizePairedJudgments({}, judgments, label).verdict;
    const total = v[`total_delta_${label}`];
    if (js === lean) continue;
    const key = v.id;
    if (KNOWN_LIFT_DIVERGENCES.has(key) && label === "A" && lean === "improved" && js === "no_material_lift") {
      seenDivergences.add(key);
      continue;
    }
    failures.push(`paired-lift ${v.id} upgraded=${label} (total delta ${total}): JS ${js} vs Lean ${lean}`);
  }
  checks += 2;
  check(v.total_delta_A === -v.total_delta_B, `paired-lift ${v.id}: label swap must negate the total delta`);
}
for (const id of KNOWN_LIFT_DIVERGENCES) {
  if (!seenDivergences.has(id)) notes.push(`pinned paired-lift divergence ${id} no longer reproduces; remove it from KNOWN_LIFT_DIVERGENCES`);
}

/* ---------- 4. reference interpreter: geometry, clamp, ticks, targets, latch ---------- */

export const reference = {
  concentricRadius: (rOuter, pad) => Math.max(0, rOuter - pad),
  nestOk(n) {
    const innerW = n.outer_width_lu - 2 * n.border_lu - 2 * n.pad_lu;
    const innerH = n.outer_height_lu - 2 * n.border_lu - 2 * n.pad_lu;
    const expected = Math.max(0, n.outer_radius_lu - n.border_lu - n.pad_lu);
    return n.border_lu >= 0 && n.pad_lu >= 0 && innerW > 0 && innerH > 0 && (n.child_is_pill || n.child_radius_lu === expected);
  },
  strictlyIncreasing: (s) => s.every((x, i) => i === 0 || s[i - 1] < x),
  proximitySeparated: (s) => s.every((x, i) => i === 0 || 3 * s[i - 1] <= 2 * x),
  onGrid: (s, unit) => s.every((x) => x % unit === 0),
  /** clamp() size in device micro-px at zoom `z` percent and viewport `w` CSS px. */
  clampMicroPx: (c, z, w) => Math.max(z * c.min_centipx * 100, Math.min(z * c.base_centipx * 100 + c.slope_centivw * w * 100, z * c.max_centipx * 100)),
  tickErr: (a, t) => t.screen_lu * (a.d1 - a.d0) - (a.r0_lu * (a.d1 - a.d0) + (t.value - a.d0) * (a.r1_lu - a.r0_lu)),
  ticksPass(a) {
    const span = a.d1 - a.d0;
    return span > 0 && a.tol_lu >= 0 && a.ticks.every((t) => Math.abs(reference.tickErr(a, t)) <= a.tol_lu * span);
  },
  clip(clips, x) {
    return clips.reduceRight((acc, c) => [Math.max(c[0], acc[0]), Math.max(c[1], acc[1]), Math.min(c[2], acc[2]), Math.min(c[3], acc[3])], x);
  },
  area: (r) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]),
  targetPass(t, others, lu) {
    const min = 24 * lu;
    if (t[2] - t[0] >= min && t[3] - t[1] >= min) return true;
    const cx = t[0] + t[2];
    const cy = t[1] + t[3];
    return others.every((o) => {
      const dx = Math.max(0, 2 * o[0] - cx, cx - 2 * o[2]);
      const dy = Math.max(0, 2 * o[1] - cy, cy - 2 * o[3]);
      const rectClear = dx * dx + dy * dy >= min * min;
      const oEffective = o[2] - o[0] >= min && o[3] - o[1] >= min;
      const ex = cx - (o[0] + o[2]);
      const ey = cy - (o[1] + o[3]);
      return rectClear && (oEffective || ex * ex + ey * ey >= 4 * min * min);
    });
  },
  legalMove: (from, to) => from === null || (from === "SHIP" && to === "ERROR"),
};

const geo = vectors.geometry;
const LU = geo.layout_unit_per_px;
for (const v of geo.concentric) check(reference.concentricRadius(v.outer_lu, v.pad_lu) === v.inner_lu, `concentric ${v.outer_px}/${v.pad_px}`);
for (const v of geo.nest) check(reference.nestOk(v) === v.ok, `nest ${v.id}`);
for (const v of geo.spacing) {
  check(reference.strictlyIncreasing(v.scale_px) === v.strictly_increasing, `spacing ${v.id} monotone`);
  check(reference.proximitySeparated(v.scale_px) === v.proximity_separated, `spacing ${v.id} separation`);
  check(reference.onGrid(v.scale_px, 2) === v.on_2px_grid, `spacing ${v.id} grid`);
}
const clampById = new Map(geo.clamp.map((c) => [c.id, c]));
for (const c of geo.clamp) {
  for (const s of c.samples) check(reference.clampMicroPx(c, s.zoom_pct, s.viewport_px) === s.size_micropx, `clamp ${c.id} @${s.viewport_px}px ${s.zoom_pct}%`);
  const at = (z, w) => c.samples.find((s) => s.zoom_pct === z && s.viewport_px === w).size_micropx;
  const widths = [...new Set(c.samples.map((s) => s.viewport_px))];
  check(widths.every((w) => 2 * at(100, w) <= at(500, w)) === c.reaches_200_at_500_all_widths, `clamp ${c.id} 200%-at-500% reachability`);
  check(widths.every((w) => 2 * at(100, w) <= at(200, w)) === c.doubles_at_200_all_widths, `clamp ${c.id} doubling at 200%`);
  if (c.max_le_2_5_min) check(c.reaches_200_at_500_all_widths, `clamp ${c.id}: Lean zoom_reaches_200 theorem violated by vectors`);
}
for (const o of geo.clamp_order) {
  const a = clampById.get(o.lower);
  const b = clampById.get(o.upper);
  const ok = a.samples.every((s, i) => s.size_micropx <= b.samples[i].size_micropx);
  check(ok === o.non_inverted_all_samples, `clamp order ${o.lower} <= ${o.upper}`);
}
for (const a of geo.ticks) {
  for (const t of a.ticks) check(reference.tickErr(a, t) === t.err_scaled, `tick ${a.id} value ${t.value} error`);
  check(reference.ticksPass(a) === a.pass, `ticks ${a.id}`);
}
for (const v of geo.clip) {
  const vis = reference.clip(v.clips, v.subject);
  check(JSON.stringify(vis) === JSON.stringify(v.visible), `clip ${v.id} rectangle`);
  check(reference.area(vis) === v.visible_area && v.visible_area <= v.subject_area, `clip ${v.id} area`);
}
for (const v of geo.targets) check(reference.targetPass(v.target, v.others, LU) === v.pass, `target ${v.id}`);

for (const r of vectors.latch.fsm_runs) {
  let state = null;
  let result = "PENDING";
  for (const m of r.moves) {
    if (!reference.legalMove(state, m)) { result = "ILLEGAL"; break; }
    state = m;
    result = m;
  }
  check(result === r.result, `fsm ${r.moves.join(">") || "(empty)"}: JS ${result} vs Lean ${r.result}`);
  if (r.result === "SHIP") check(r.moves.length === 1, "SHIP only by a single move");
}
for (const t of vectors.latch.ledger_traces) {
  for (const fixed of [false, true]) {
    const ledger = [];
    let latched = [];
    const got = [];
    for (const op of t.ops) {
      if (op.op === "write_failed") latched = [op.target, ...latched];
      else {
        ledger.push(op);
        const clears = !fixed || op.verdict !== "ERROR";
        if (clears) { const i = latched.indexOf(op.target); if (i >= 0) latched.splice(i, 1); }
      }
      const gate = ledger.filter((e) => e.target === t.target && e.verdict !== "ERROR").at(-1);
      got.push(!latched.includes(t.target) && gate?.verdict === "SHIP");
    }
    const want = fixed ? t.eligible_fixed : t.eligible_current;
    check(JSON.stringify(got) === JSON.stringify(want), `latch ${t.id} (${fixed ? "fixed" : "current"}): ${got} vs ${want}`);
  }
}
check(JSON.stringify(vectors.latch.ledger_traces.find((t) => t.id === "stale-ship-error-reopen").eligible_current) === "[true,false,true]", "old latch bug counterexample must reopen");

/* ---------- 5. mutation self-checks: the vectors must reject known-wrong code ---------- */

const mutantCoefficients = build(rgLuminanceSrc.replace("0.2126", "0.0722X").replace("0.0722]", "0.2126]").replace("0.0722X", "0.0722"), "return luminance;")();
check(checkPairs(mutantCoefficients, rgVerdict, "mutant").length > 0, "mutation self-check: swapped luminance coefficients must be rejected");

const roundingVerdictSrc = rgVerdictSrc.replace("if (computedRatio < minimum)", "if (Math.round(computedRatio * 100) / 100 < minimum)");
check(roundingVerdictSrc !== rgVerdictSrc, "mutation self-check: rounding mutant must apply");
const mutantRounding = makeRgVerdict(rgLuminance, roundingVerdictSrc);
check(checkPairs(rgLuminance, mutantRounding, "mutant").some((p) => p.includes("rounding-trap")), "mutation self-check: upward rounding across 4.5:1 / 3:1 must be rejected");

const mutantBlocked = build(rgBlockedSrc.replace(/check\?\.required === false && /, ""), "", "row", "check");
check(gateRowsAgree(mutantBlocked) > 0, "mutation self-check: accepting n/a on required checks must be rejected");

/* ---------- report ---------- */

for (const note of notes) console.log(`NOTE: ${note}`);
if (seenDivergences.size) console.log(`KNOWN DIVERGENCE (fail-closed, pinned): paired-lift float mean rejects exact 0.60 lift for ${[...seenDivergences].join(", ")}`);
if (failures.length) {
  for (const f of failures.slice(0, 50)) console.error(`FAIL: ${f}`);
  if (failures.length > 50) console.error(`... ${failures.length - 50} more`);
  console.error(`lean conformance: ${failures.length} failure(s) in ${checks} checks`);
  process.exit(1);
}
console.log(`lean conformance: ${checks} checks passed against ${vectors.lean_version} vectors (${vectors.color.transfer.length} transfer codes, ${vectors.color.pairs.length} contrast pairs, ${vectors.gate.row_vectors.length} gate rows, ${vectors.eval.paired_lift.length} lift cases)`);
