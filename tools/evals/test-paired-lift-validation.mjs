#!/usr/bin/env node
// Sol P1-15: paired synthesis validates its inputs at the API boundary and decides with
// exact arithmetic at the 0.60 / -0.25 thresholds.
import assert from "node:assert/strict";
import { synthesizePairedJudgments } from "./evaluators/paired-lift.mjs";

const D = ["a", "b", "c", "d", "e"];
const j = (judge_id, up, base, preference = "A") => ({ judge_id, preference, candidate_scores: { A: Object.fromEntries(D.map((d) => [d, up])), B: Object.fromEntries(D.map((d) => [d, base])) }, regression_flags: [] });
const strong = [j("j1", 4, 3), j("j2", 4, 3), j("j3", 4, 3)];
assert.equal(synthesizePairedJudgments({}, strong, "A").verdict, "improved");
// duplicates: the same judgment three times is not a quorum
const one = j("j1", 4, 3);
assert.equal(synthesizePairedJudgments({}, [one, one, one], "A").release_eligible, false, "the same judgment object three times");
assert.equal(synthesizePairedJudgments({}, [j("j1", 4, 3), j("j1", 4, 3), j("j2", 4, 3)], "A").verdict, "invalid", "repeated judge ids");
// missing dimension is invalid, not a zero
const missing = structuredClone(strong); delete missing[2].candidate_scores.B.e;
assert.equal(synthesizePairedJudgments({}, missing, "A").verdict, "invalid", "missing score");
// packet-pinned dimensions
assert.equal(synthesizePairedJudgments({ dimensions: [...D, "f"] }, strong, "A").verdict, "invalid", "dimensions must equal the packet's pinned set");
assert.equal(synthesizePairedJudgments({ dimensions: D }, strong, "A").verdict, "improved");
// exact 0.60 lift: 9 of 15 cells +1, the rest 0 -> mean exactly 0.6 -> improved
const exact = [0, 1, 2].map((k) => ({ judge_id: `x${k}`, preference: "A", candidate_scores: { A: Object.fromEntries(D.map((d, i) => [d, i < 3 ? 4 : 3])), B: Object.fromEntries(D.map((d) => [d, 3])) }, regression_flags: [] }));
assert.equal(synthesizePairedJudgments({}, exact, "A").verdict, "improved", "an exact 0.60 mean lift meets the threshold");

// mandatory floor: one dimension averaging -1/3 is a regression even with a large overall lift
const floorAt = [0, 1, 2].map((k) => ({ judge_id: `f${k}`, preference: "A", candidate_scores: { A: { a: 5, b: 5, c: 5, d: 5, e: k === 0 ? 2 : 3 }, B: { a: 3, b: 3, c: 3, d: 3, e: 3 } }, regression_flags: [] }));
assert.equal(synthesizePairedJudgments({}, floorAt, "A").mandatory_dimension_regressions.length, 1, "a -1/3 mean dimension delta is below the -0.25 floor");
assert.equal(synthesizePairedJudgments({}, floorAt, "A").verdict, "regressed");
console.log("paired-lift validation tests: 8 passed");
