#!/usr/bin/env node
// Sol P0-4: the legacy paired/lift/diversity/anti-slop lane must fail closed.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const skills = JSON.parse(readFileSync(join(root, "skills.json"), "utf8")).skills.map((s) => s.name);
let failed = 0;
const check = (ok, msg) => { if (!ok) { failed++; console.error(`FAIL ${msg}`); } else console.log(`ok   ${msg}`); };
const temps = [];
const dir = (files) => {
  const d = mkdtempSync(join(tmpdir(), "check-paired-"));
  temps.push(d);
  for (const [name, body] of Object.entries(files)) { mkdirSync(join(d, name, ".."), { recursive: true }); writeFileSync(join(d, name), typeof body === "string" ? body : JSON.stringify(body)); }
  return d;
};
const run = (script, args) => spawnSync(process.execPath, [join(root, "tools/evals", script), ...args, "--no-write"], { encoding: "utf8" });
const rec = (skill, variant, extra = {}) => ({ skill, scenario_id: `${skill}-s1`, variant, verdict: variant === "upgraded" ? "improved" : "baseline", run_id: `${skill}-${variant}-1`, ...extra });
const pairedFiles = Object.fromEntries(skills.flatMap((s) => [[`${s}-b.json`, rec(s, "baseline")], [`${s}-u.json`, rec(s, "upgraded")]]));

try {
  check(run("check-paired.mjs", ["--check", "padded"]).status === 2, "a misspelled --check exits 2 (no empty pass)");
  check(run("check-paired.mjs", ["--bogus"]).status === 2, "an unknown flag exits 2");
  check(run("check-paired.mjs", ["--check", "paired", "--receipts", dir(pairedFiles)]).status === 0, "complete paired evidence passes the paired check");
  check(run("check-paired.mjs", ["--check", "paired", "--receipts", dir({ ...pairedFiles, "broken.json": "{ nope" })]).status === 1, "a malformed receipt JSON blocks");
  check(run("check-paired.mjs", ["--check", "anti-slop", "--receipts", dir(pairedFiles)]).status === 1, "anti-slop with zero evidence text blocks");
  const oneMissing = { ...pairedFiles }; delete oneMissing[`${skills[0]}-u.json`];
  check(run("check-paired.mjs", ["--check", "lift", "--receipts", dir(oneMissing)]).status === 1, "standalone lift blocks a skill without upgraded data");
  // diversity: three copies of one run with one pair key repeated must not pass
  const dup = { ...pairedFiles };
  for (const s of skills) for (const i of [1, 2, 3]) dup[`${s}-u${i}.json`] = rec(s, "upgraded", { run_id: `${s}-same`, diversity_pair: { pair: "A-B", diversity_passed: true, structural_difference: "x", aesthetic_difference: "y", voice_difference: "z" } });
  check(run("check-paired.mjs", ["--check", "diversity", "--receipts", dir(dup)]).status === 1, "repeated run ids and a repeated pair key cannot satisfy diversity");
  const good = { ...pairedFiles };
  for (const s of skills) ["A-B", "A-C", "B-C"].forEach((pair, i) => { good[`${s}-d${i}.json`] = rec(s, "upgraded", { run_id: `${s}-run-${i}`, diversity_pair: { pair, diversity_passed: true, structural_difference: "x", aesthetic_difference: "y", voice_difference: "z" } }); });
  check(run("check-paired.mjs", ["--check", "diversity", "--receipts", dir(good)]).status === 0, "three distinct runs with distinct A-B/A-C/B-C pairs pass diversity");
  check(run("aggregate-receipts.mjs", ["--receipts", dir(dup)]).status === 1, "aggregate: repeated runs/pair keys block");
  check(run("aggregate-receipts.mjs", ["--receipts", dir({ ...good, "bad.json": "[" })]).status === 1, "aggregate: malformed JSON blocks");
  check(run("aggregate-receipts.mjs", ["--receipts", dir(pairedFiles)]).status === 1, "aggregate: diversity is enforced even with fewer than three runs");
  check(run("aggregate-receipts.mjs", ["--receipts", dir(good)]).status === 0, "aggregate: complete distinct evidence passes");
  check(run("aggregate-receipts.mjs", ["--frob"]).status === 2, "aggregate: unknown flag exits 2");
} finally { for (const t of temps) rmSync(t, { recursive: true, force: true }); }
if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log("check-paired / aggregate-receipts fail-closed tests passed");
