#!/usr/bin/env node
/**
 * tools/evals/check-paired.mjs — paired/lift/diversity/anti-slop checks.
 *
 * Fail-closed: exits 1 and blocks release when any required cell is absent or fails.
 * Never fabricates or infers missing evidence.
 *
 * Checks:
 *   paired    — >=1 paired record per skill (19 required)
 *   lift      — >=1 "improved" verdict per skill; "no_material_lift" or "regressed" returns to rework
 *   diversity — >=3 upgraded runs per skill; each pair (A-B, A-C, B-C) judged materially different
 *   anti-slop — no blocking generic markers, pack-example reuse, or structural fingerprints
 *
 * Input: evals/receipts/v1/ receipt files (sanitized public receipts)
 *
 * Usage:
 *   node tools/evals/check-paired.mjs [--check paired|lift|diversity|anti-slop|all]
 *                                     [--receipts <dir>] [--no-write]
 *
 * Fail-closed (Sol P0-4): an unknown --check or flag exits 2; a malformed receipt JSON
 * blocks; lift blocks a skill without upgraded data; anti-slop blocks with zero evidence;
 * diversity needs >=3 distinct upgraded run ids and the three distinct pair keys A-B, A-C,
 * B-C. This legacy lane is ADVISORY: it cannot by itself authorize a release.
 */
import { readFileSync, existsSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { antiSlopChecks } from "./rubric.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const KNOWN_CHECKS = ["paired", "lift", "diversity", "anti-slop", "all"];
function parseCliArgs(argv) {
  const opts = { check: "all", receipts: join(root, "evals/receipts/v1"), write: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check" || a === "--receipts") {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      if (a === "--check") opts.check = argv[++i]; else opts.receipts = resolve(argv[++i]);
    } else if (a === "--no-write") opts.write = false;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!KNOWN_CHECKS.includes(opts.check)) throw new Error(`unknown --check "${opts.check}" (expected one of ${KNOWN_CHECKS.join(", ")})`);
  return opts;
}
let OPTS;
try { OPTS = parseCliArgs(process.argv.slice(2)); }
catch (e) { console.error(`check-paired: ${e.message}`); process.exit(2); }
const RECEIPTS_DIR = OPTS.receipts;
const OWN_OUTPUTS = new Set(["check-paired.json", "summary.json"]);
const loadErrors = [];

// Load all 19 canonical skill names
const manifest = JSON.parse(readFileSync(join(root, "skills.json"), "utf8"));
const ALL_SKILLS = new Set(manifest.skills.map((s) => s.name));

// Scan for receipt files
function loadReceipts() {
  if (!existsSync(RECEIPTS_DIR)) return [];
  const receipts = [];
  function scan(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { scan(full); continue; }
      if (!entry.name.endsWith(".json")) continue;
      if (OWN_OUTPUTS.has(entry.name)) continue;
      let r;
      try { r = JSON.parse(readFileSync(full, "utf8")); }
      catch (e) { loadErrors.push(`malformed receipt JSON ${full.slice(RECEIPTS_DIR.length + 1)}: ${e.message}`); continue; }
      if (r && r.skill && r.scenario_id && r.variant && r.verdict) receipts.push(r);
    }
  }
  scan(RECEIPTS_DIR);
  return receipts;
}

// --- Paired check ---
function checkPaired(receipts) {
  const missing = [];
  const present = [];
  for (const skill of ALL_SKILLS) {
    const baselineRecords = receipts.filter((r) => r.skill === skill && r.variant === "baseline");
    const upgradedRecords = receipts.filter((r) => r.skill === skill && r.variant === "upgraded");
    if (baselineRecords.length > 0 && upgradedRecords.length > 0) {
      present.push(skill);
    } else {
      missing.push({ skill, has_baseline: baselineRecords.length > 0, has_upgraded: upgradedRecords.length > 0 });
    }
  }
  return {
    check: "paired",
    pass: missing.length === 0,
    present_count: present.length,
    missing_count: missing.length,
    missing,
    requirement: ">=1 baseline and >=1 upgraded record per skill (19 skills required)",
  };
}

// --- Lift check ---
function checkLift(receipts) {
  const no_lift = [];
  const regressed = [];
  const improved = [];
  for (const skill of ALL_SKILLS) {
    const upgradedRecords = receipts.filter((r) => r.skill === skill && r.variant === "upgraded");
    if (upgradedRecords.length === 0) { no_lift.push(skill); continue; } // standalone lift must not skip missing data
    const verdicts = upgradedRecords.map((r) => r.verdict);
    if (verdicts.includes("improved")) { improved.push(skill); continue; }
    if (verdicts.includes("regressed")) { regressed.push(skill); }
    else { no_lift.push(skill); }
  }
  const blocked = no_lift.concat(regressed);
  return {
    check: "lift",
    pass: blocked.length === 0,
    improved_count: improved.length,
    no_material_lift: no_lift,
    regressed,
    blocked_skills: blocked,
    requirement: "Each skill must have >=1 'improved' paired verdict. 'no_material_lift' or 'regressed' returns skill to rework.",
  };
}

// --- Diversity check ---
function checkDiversity(receipts) {
  const missing = [];
  const passed = [];
  for (const skill of ALL_SKILLS) {
    const upgraded = receipts.filter((r) => r.skill === skill && r.variant === "upgraded");
    if (upgraded.length < 3) {
      missing.push({ skill, upgraded_count: upgraded.length, required: 3 });
      continue;
    }
    // Distinct runs: a repeated receipt cannot count as three runs.
    const runIds = new Set(upgraded.map((r) => r.run_id).filter(Boolean));
    if (runIds.size < 3) {
      missing.push({ skill, upgraded_count: upgraded.length, distinct_run_ids: runIds.size, note: "needs >=3 distinct upgraded run_id values" });
      continue;
    }
    // Exactly the three pair keys A-B, A-C, B-C, each passed and citing all three differences.
    const PAIRS = ["A-B", "A-C", "B-C"];
    const byPair = new Map();
    for (const r of upgraded) {
      const dp = r.diversity_pair;
      if (!dp || dp.diversity_passed !== true) continue;
      const key = typeof dp.pair === "string" ? dp.pair.toUpperCase().replace(/\s+/g, "") : null;
      const cited = dp.structural_difference && dp.aesthetic_difference && dp.voice_difference;
      if (key && PAIRS.includes(key) && cited) byPair.set(key, r.run_id);
    }
    const missingPairs = PAIRS.filter((k) => !byPair.has(k));
    if (missingPairs.length === 0) passed.push(skill);
    else missing.push({ skill, upgraded_count: upgraded.length, missing_pairs: missingPairs, note: "each of A-B, A-C, B-C must be a distinct passed diversity_pair citing structural/aesthetic/voice differences" });
  }
  return {
    check: "diversity",
    pass: missing.length === 0,
    passed_count: passed.length,
    missing_count: missing.length,
    missing,
    requirement: "Each skill needs >=3 upgraded runs and 3 diversity pair records (A-B, A-C, B-C), each citing structural/aesthetic/voice differences.",
  };
}

// --- Anti-slop check ---
function checkAntiSlop(receipts) {
  const upgradedWithText = [];
  for (const r of receipts) {
    if (r.variant !== "upgraded" || !r.evidence || r.evidence.length === 0) continue;
    upgradedWithText.push({ run_id: r.run_id, skill: r.skill, text: r.evidence.join("\n") });
  }
  if (upgradedWithText.length === 0) {
    return {
      check: "anti-slop",
      pass: false,
      missing: ["no upgraded receipts with evidence text: anti-slop cannot pass on zero evidence"],
      requirement: "At least one upgraded receipt with evidence text per run, and no blocking findings.",
    };
  }
  const result = antiSlopChecks(upgradedWithText);
  return {
    check: "anti-slop",
    pass: !result.blocked,
    findings_count: result.findings.length,
    blocked: result.blocked,
    findings: result.findings,
    requirement: "No blocking generic SaaS markers, pack-example reuse, or repeated structural fingerprints in accepted upgraded outputs.",
  };
}

// --- Main ---
const checkArg = OPTS.check;
const receipts = loadReceipts();

const checkResults = {};
if (loadErrors.length) checkResults.receipts = { check: "receipts", pass: false, missing: loadErrors, requirement: "every receipt file must be valid JSON" };

if (checkArg === "all" || checkArg === "paired") checkResults.paired = checkPaired(receipts);
if (checkArg === "all" || checkArg === "lift") checkResults.lift = checkLift(receipts);
if (checkArg === "all" || checkArg === "diversity") checkResults.diversity = checkDiversity(receipts);
if (checkArg === "all" || checkArg === "anti-slop") checkResults.anti_slop = checkAntiSlop(receipts);

const allPass = Object.keys(checkResults).length > 0 && Object.values(checkResults).every((r) => r.pass === true);

// Print summary
for (const [name, result] of Object.entries(checkResults)) {
  const icon = result.pass ? "✓" : "✗";
  console.log(`${icon} [${name}] ${result.pass ? "pass" : "BLOCKED"}`);
  if (!result.pass) {
    if (result.missing) {
      for (const m of result.missing) {
        console.error(`  MISSING: ${typeof m === "string" ? m : JSON.stringify(m)}`);
      }
    }
    if (result.blocked_skills) {
      for (const s of result.blocked_skills) console.error(`  RETURN TO REWORK: ${s}`);
    }
    if (result.findings) {
      for (const f of result.findings.slice(0, 5)) console.error(`  SLOP: ${JSON.stringify(f)}`);
    }
  }
}

// Write summary receipt
const summary = {
  schema_version: 1,
  check: checkArg,
  authority: "advisory: legacy paired lane; never a release authorization on its own",
  receipt_count: receipts.length,
  skill_count: ALL_SKILLS.size,
  all_pass: allPass,
  results: checkResults,
};
if (OPTS.write) {
  mkdirSync(RECEIPTS_DIR, { recursive: true });
  writeFileSync(join(RECEIPTS_DIR, "check-paired.json"), JSON.stringify(summary, null, 2));
  console.log(`\nWrote ${join(RECEIPTS_DIR, "check-paired.json").slice(root.length + 1)}`);
}

if (!allPass) {
  console.error("\nBLOCKED: required evaluation evidence is missing or failing.");
  console.error("Run paired evaluations, collect results, then re-run this check.");
  process.exit(1);
}
console.log("\n✓ All paired/lift/diversity/anti-slop checks pass");
