#!/usr/bin/env node
/**
 * tools/evals/context-budget.mjs — context and portability budget checker.
 *
 * Measures byte/line/estimated-token budgets for each skill against the frozen baseline.
 * Fails if any skill exceeds absolute caps or grows by more than the relative cap.
 *
 * Budget limits (from test spec):
 *   - SKILL.md: <=5,000 estimated tokens; <=15% growth per skill vs baseline
 *   - Resources per task: <=6,000 additional tokens, <=3 files
 *   - Full pipeline: <=40,000 cumulative tokens; <=20% over baseline
 *   - Generated contract block: <=250 tokens per skill
 *
 * Token estimation: 1 token ≈ 4 bytes (rough heuristic, no tokenizer dependency)
 */
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeSourceTreeSha256 } from "../release/engineering-receipt.mjs";

const root = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");

const SKILL_MD_MAX_TOKENS = 5000;
const SKILL_MD_GROWTH_LIMIT = 0.15;
const CONTRACT_BLOCK_MAX_TOKENS = 250;
const BYTES_PER_TOKEN = 4;

function estimateTokens(bytes) {
  return Math.ceil(bytes / BYTES_PER_TOKEN);
}

const START_MARKER = "<!-- contract:v1:start -->";
const END_MARKER = "<!-- contract:v1:end -->";

export function buildContextBudgetReport(repoRoot = root) {
  const baselineManifestPath = join(repoRoot, "evals/baselines/context-budget-v0.1.0.json");
  const baselineManifest = JSON.parse(readFileSync(baselineManifestPath, "utf8"));
  if (baselineManifest.schema_version !== 1 || baselineManifest.baseline_release !== "0.1.0") {
    throw new Error("context budget baseline identity mismatch");
  }
  const skillDirs = readdirSync(join(repoRoot, "skills"))
    .filter((name) => statSync(join(repoRoot, "skills", name)).isDirectory())
    .sort();
  const findings = [];
  const report = { schema_version: 1, source_tree_sha256: computeSourceTreeSha256(repoRoot), skills: [], overall_pass: true };

  for (const skill of skillDirs) {
  const skillMdPath = join(repoRoot, "skills", skill, "SKILL.md");
  const relPath = `skills/${skill}/SKILL.md`;
  const body = readFileSync(skillMdPath, "utf8");
  const currentBytes = Buffer.byteLength(body, "utf8");
  const currentTokens = estimateTokens(currentBytes);

  const baselineTokens = baselineManifest.skills[skill];
  if (!Number.isInteger(baselineTokens) || baselineTokens <= 0) {
    throw new Error(`missing frozen context budget baseline for ${skill}`);
  }

  const contractStartIdx = body.indexOf(START_MARKER);
  const contractEndIdx = body.indexOf(END_MARKER);
  let contractTokens = 0;
  if (contractStartIdx !== -1 && contractEndIdx !== -1) {
    const block = body.slice(contractStartIdx, contractEndIdx + END_MARKER.length);
    contractTokens = estimateTokens(Buffer.byteLength(block, "utf8"));
  }

  const skillReport = {
    skill,
    skill_md_bytes: currentBytes,
    skill_md_tokens: currentTokens,
    baseline_tokens: baselineTokens,
    contract_block_tokens: contractTokens,
    checks: {},
  };

  // Absolute cap
  skillReport.checks.within_absolute_cap = currentTokens <= SKILL_MD_MAX_TOKENS;
  if (!skillReport.checks.within_absolute_cap) {
    findings.push(`FAIL: ${skill}/SKILL.md: ${currentTokens} tokens exceeds ${SKILL_MD_MAX_TOKENS} cap`);
  }

  // Growth check vs baseline
  const growthRatio = (currentTokens - baselineTokens) / Math.max(baselineTokens, 1);
  skillReport.growth_ratio = parseFloat(growthRatio.toFixed(3));
  skillReport.checks.within_growth_cap = growthRatio <= SKILL_MD_GROWTH_LIMIT
    || currentTokens <= baselineTokens; // growing below baseline is always fine
  if (!skillReport.checks.within_growth_cap) {
    findings.push(`FAIL: ${skill}/SKILL.md: grew ${Math.round(growthRatio * 100)}% (limit ${Math.round(SKILL_MD_GROWTH_LIMIT * 100)}%)`);
  }

  // Contract block cap
  if (contractTokens > 0) {
    skillReport.checks.contract_block_within_cap = contractTokens <= CONTRACT_BLOCK_MAX_TOKENS;
    if (!skillReport.checks.contract_block_within_cap) {
      findings.push(`FAIL: ${skill}/SKILL.md: contract block ${contractTokens} tokens exceeds ${CONTRACT_BLOCK_MAX_TOKENS} cap`);
    }
  }

  const skillPass = Object.values(skillReport.checks).every(Boolean);
  skillReport.pass = skillPass;
  if (!skillPass) report.overall_pass = false;
    report.skills.push(skillReport);
  }
  return { report, findings };
}

if (realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes("--help") || cliArgs.includes("-h")) {
    console.log("usage: node tools/evals/context-budget.mjs\n  Recomputes per-skill context budgets and writes evals/receipts/v1/context-budget.json.");
    process.exit(0);
  }
  if (cliArgs.length) { console.error(`unknown argument ${cliArgs[0]}`); process.exit(2); }
  const { report, findings } = buildContextBudgetReport(root);
  const receiptsDir = join(root, "evals/receipts/v1");
  mkdirSync(receiptsDir, { recursive: true });
  writeFileSync(join(receiptsDir, "context-budget.json"), JSON.stringify(report, null, 2));
  for (const finding of findings) console.error(finding);
  if (findings.length === 0) {
    console.log(`context-budget: ${report.skills.length} skills, all within caps`);
  } else {
    console.error(`context-budget: ${findings.length} violations`);
    process.exit(1);
  }
}
