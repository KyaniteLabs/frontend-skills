#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const rootArgument = process.argv.find((argument) => argument.startsWith("--root="));
const root = resolve(rootArgument ? rootArgument.slice("--root=".length) : new URL("..", import.meta.url).pathname);
const page = join(root, "index.html");
const html = readFileSync(page, "utf8");
const failures = [];

function fail(message) {
  failures.push(message);
}

function rel(path) {
  return relative(root, path);
}

function count(pattern, text = html) {
  return [...text.matchAll(pattern)].length;
}

function assertLandingSkillCoverage() {
  const manifest = JSON.parse(readFileSync(join(root, "skills.json"), "utf8"));
  const landingSkills = manifest.skills.filter((s) => s.landing).map((s) => s.name).sort();
  // Every manifest skill must exist on disk regardless of landing coverage.
  for (const s of manifest.skills) {
    try {
      if (!statSync(join(root, "skills", s.name)).isDirectory()) throw new Error("not a directory");
    } catch {
      fail(`skills.json lists ${s.name} but skills/${s.name}/ is not a directory`);
    }
  }
  const covered = new Set([...html.matchAll(/data-skill="([^"]+)"/g)].map((match) => match[1]));

  for (const skill of landingSkills) {
    if (!covered.has(skill)) fail(`${rel(page)} does not represent the ${skill} concern`);
  }
  for (const skill of covered) {
    if (!landingSkills.includes(skill)) fail(`${rel(page)} claims data-skill="${skill}" not marked landing:true in skills.json`);
  }
  if (!/window\.tastecheckLanding=/.test(html)) fail(`${rel(page)} missing landing-page browser contract`);
  const countPattern = new RegExp(`skillCount:\\s*${landingSkills.length}\\b`);
  if (!countPattern.test(html)) {
    fail(`${rel(page)} browser contract does not expose skillCount: ${landingSkills.length} (the landing-covered skills)`);
  }
}

function assertLandingOperatorPaths() {
  const requiredTests = [
    "theme-light",
    "theme-dark",
    "theme-contrast",
    "primary-action",
    "hero-status",
    "state-cycle",
    "state-status",
    "landing-form",
    "email-input",
    "email-status",
    "show-empty",
    "show-error",
    "retry-list",
    "task-list",
    "a11y-focus"
  ];

  for (const name of requiredTests) {
    if (!html.includes(`data-test="${name}"`)) fail(`${rel(page)} missing landing operator data-test="${name}"`);
  }

  for (const fn of ["setTheme", "cycleState", "submitInvalid", "submitValid", "showEmpty", "showError", "retryList", "a11yAudit"]) {
    const exposesFunction = html.includes(`${fn}:`) || new RegExp(`\\b${fn}\\s*,`).test(html);
    if (!exposesFunction) fail(`${rel(page)} landing browser contract missing ${fn}`);
  }
  if (!/smokeA11y|window\.a11yAudit/.test(html)) fail(`${rel(page)} missing browser-visible smokeA11y / a11yAudit contract`);
  const emailReMatch = html.match(/!\s*(\/[^/\n]+\/)\.test\(value\)/);
  if (!emailReMatch) {
    fail(`${rel(page)} missing email validation regex`);
  } else {
    const emailRe = new Function(`return ${emailReMatch[1]}`)();
    if (!emailRe.test("reader@example.com") || emailRe.test("broken@example.")) {
      fail(`${rel(page)} email validation regex fails basic valid/invalid checks`);
    }
  }
}

function assertA11yStructure() {
  if (!/<a class="skip" href="#main">/.test(html)) fail(`${rel(page)} missing skip link`);
  if (count(/<main\b/g) !== 1) fail(`${rel(page)} should have exactly one main landmark`);
  if (count(/<h1\b/g) !== 1) fail(`${rel(page)} should have exactly one h1`);
  if (!/<nav\b[^>]*class="menu"[^>]*aria-label="Primary"/.test(html)) fail(`${rel(page)} missing named primary nav`);
  if (count(/aria-live=/g) < 4) fail(`${rel(page)} needs live regions for dynamic landing state updates`);
  if (!/:focus-visible/.test(html)) fail(`${rel(page)} missing visible focus styles`);
  if (!/prefers-reduced-motion:reduce/.test(html)) fail(`${rel(page)} missing reduced-motion guard`);
  if (!/forced-colors:active/.test(html)) fail(`${rel(page)} missing forced-colors guard`);

  const labels = new Set([...html.matchAll(/<label[^>]*for="([^"]+)"/g)].map((match) => match[1]));
  for (const [, tagName, attributes] of html.matchAll(/<(input|select)\b([^>]*)>/g)) {
    const tag = `${tagName}${attributes}`;
    if (/type="hidden"/.test(tag)) continue;
    const id = tag.match(/\bid="([^"]+)"/)?.[1];
    const named = /aria-label=|aria-labelledby=/.test(tag) || (id && labels.has(id));
    if (!named) fail(`${rel(page)} has unnamed landing form control: <${tag.trim()}>`);
  }
}

function assertDataVizIntegrity() {
  const chartSvg = html.match(/<figure class="landing-chart"[\s\S]*?<svg[\s\S]*?<\/svg>/)?.[0] ?? "";
  const barWidths = [...chartSvg.matchAll(/<rect class="bar"[^>]*width="(\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
  const barVals = [...chartSvg.matchAll(/<text class="bar-val"[^>]*>(\d+)<\/text>/g)].map((m) => Number(m[1]));
  const table = html.match(/<table id="landing-chart-table"[\s\S]*?<\/table>/)?.[0] ?? "";
  const rowVals = [...table.matchAll(/<tr><td>[^<]+<\/td><td>(\d+) skills?<\/td><\/tr>/g)].map((m) => Number(m[1]));
  if (barWidths.length !== 8) fail(`${rel(page)} expected 8 landing chart bars, found ${barWidths.length}`);
  if (rowVals.length !== barWidths.length) fail(`${rel(page)} chart has ${barWidths.length} bars but ${rowVals.length} table rows`);
  if (barVals.length === barWidths.length && rowVals.length === barWidths.length) {
    const unit = barWidths[0] / barVals[0];
    for (let i = 0; i < barWidths.length; i++) {
      if (barVals[i] !== rowVals[i]) fail(`${rel(page)} chart bar ${i} value (${barVals[i]}) disagrees with table (${rowVals[i]})`);
      if (Math.abs(barWidths[i] / barVals[i] - unit) > 0.01) fail(`${rel(page)} chart bar ${i} width (${barWidths[i]}) is not proportional to value (${barVals[i]})`);
    }
  }
  if (!/<title id="landing-chart-title">/.test(html) || !/<desc id="landing-chart-desc">/.test(html)) {
    fail(`${rel(page)} landing chart is missing SVG title/desc`);
  }
}

function assertLandingIsCanonicalProof() {
  const proof = html.match(/<section id="proof"[\s\S]*?<\/section>/)?.[0] ?? "";
  if (!proof) fail(`${rel(page)} missing #proof section`);
  if (/demos\/skill-integration\.html/.test(proof)) {
    fail(`${rel(page)} proof section still sends the primary proof journey to the side demo`);
  }
  if (!/SHIP|HOLD/.test(proof)) {
    fail(`${rel(page)} proof section does not surface SHIP/HOLD gate contract`);
  }
}

function assertThemingAndColorTokens() {
  for (const theme of ['data-theme="dark"', 'data-theme="light"', 'data-theme="contrast"']) {
    if (!html.includes(theme)) fail(`${rel(page)} missing ${theme}`);
  }
  if (count(/oklch\(/g) < 20) fail(`${rel(page)} should use OKLCH tokenized landing colors`);
  if (!/data-test\^="theme-"/.test(html)) fail(`${rel(page)} missing page-level theme button wiring`);
}

assertLandingSkillCoverage();
assertLandingOperatorPaths();
assertA11yStructure();
assertDataVizIntegrity();
assertLandingIsCanonicalProof();
assertThemingAndColorTokens();

if (failures.length) {
  console.error(`landing verification failed (${failures.length})`);
  for (const item of failures) console.error(`- ${item}`);
  process.exit(1);
}

console.log("landing verification passed");
