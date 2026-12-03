#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const out = execFileSync("npm", ["pack", "--dry-run", "--json"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" });
const files = JSON.parse(out)[0].files.map((f) => f.path);
const set = new Set(files);
const failures = [];

const forbiddenName = [/\.bak/, /\.key$/, /\.pem$/, /(^|\/)\.env/, /\.tmp$/, /(^|\/)\.DS_Store$/];
const forbiddenDir = [".checkyourself/", "reports-tmp/", ".scratch/", "evals/", "docs/superpowers"];
for (const f of files) {
  if (forbiddenName.some((re) => re.test(f))) failures.push(`forbidden file in tarball: ${f}`);
  if (forbiddenDir.some((d) => f.startsWith(d))) failures.push(`forbidden path in tarball: ${f}`);
}

const required = ["bin/tastecheck.mjs", "bin/install.mjs", "bin/profile.mjs", "install.sh", "tools/lib/main-entry.mjs", "tools/contracts/validate.mjs", "skills/tastecheck-pass/assets/cdp-qa.mjs", "skills/tastecheck-pass/assets/request-guard.mjs", "skills/tastecheck-pass/assets/egress-proxy.mjs", "skills/tastecheck-pass/assets/gate-audit.js"];
const manifest = JSON.parse(readFileSync(join(root, "skills.json"), "utf8"));
if (manifest.skills.length !== 20) failures.push(`skills.json lists ${manifest.skills.length} skills, expected 20`);
for (const s of manifest.skills) required.push(`skills/${s.name}/SKILL.md`);
for (const r of required) if (!set.has(r)) failures.push(`missing from tarball: ${r}`);

// Every relative import reachable from the shipped entrypoints must itself be shipped
// (this is how `tastecheck profile` broke: bin/profile.mjs imported an unpacked helper).
{
  const seen = new Set();
  const visit = (rel) => {
    if (seen.has(rel)) return; seen.add(rel);
    if (!set.has(rel)) { failures.push(`shipped code imports ${rel}, which is not in the tarball`); return; }
    const src = readFileSync(join(root, rel), "utf8");
    for (const m of src.matchAll(/(?:^|[\s;])(?:import|export)\s[^"'`]*?from\s+["'](\.{1,2}\/[^"']+)["']|import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g)) {
      const spec = m[1] || m[2];
      const abs = new URL(spec, `file:///${rel}`).pathname.slice(1);
      visit(abs);
    }
  };
  for (const entry of ["bin/tastecheck.mjs", "bin/install.mjs", "bin/profile.mjs", "skills/tastecheck-pass/assets/cdp-qa.mjs"]) visit(entry);
}

// Round trip from the real packed tarball: unpack it in a temp dir AND install it through npm
// (the npm bin shim), then run --version, profile show and a temp-HOME profile edit cycle.
if (!failures.length && process.env.TASTECHECK_SKIP_TARBALL !== "1") {
  const work = mkdtempSync(join(tmpdir(), "tastecheck-pack-"));
  try {
    const pack = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", work], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" }))[0];
    const tgz = join(work, pack.filename);
    const unpacked = join(work, "unpacked");
    mkdirSync(unpacked);
    execFileSync("tar", ["-xzf", tgz, "-C", unpacked]);
    const pkgDir = join(unpacked, "package");
    const home = join(work, "home");
    mkdirSync(home);
    const env = { ...process.env, HOME: home, USERPROFILE: home, TASTECHECK_PROFILE: "" };
    delete env.TASTECHECK_PROFILE;
    const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
    const runBin = (bin, args) => spawnSync(bin.endsWith(".mjs") ? process.execPath : bin, bin.endsWith(".mjs") ? [bin, ...args] : args, { encoding: "utf8", env, cwd: work, shell: process.platform === "win32" && !bin.endsWith(".mjs") });
    const roundTrip = (label, bin) => {
      const v = runBin(bin, ["--version"]);
      if (v.status !== 0 || v.stdout.trim() !== version) failures.push(`${label}: --version exited ${v.status} printing "${v.stdout.trim()}" ${v.stderr.slice(0, 200)}`);
      const show = runBin(bin, ["profile", "show"]);
      if (show.status !== 0 || !/entries: 0/.test(show.stdout)) failures.push(`${label}: profile show exited ${show.status}: ${show.stderr.slice(0, 300)}`);
      const acc = runBin(bin, ["profile", "accept", "pill-cta", "--reason", "brand"]);
      const show2 = runBin(bin, ["profile", "show"]);
      if (acc.status !== 0 || !/pill-cta: accept/.test(show2.stdout)) failures.push(`${label}: profile accept/show round trip failed: ${acc.stderr.slice(0, 200)}`);
      const reset = runBin(bin, ["profile", "reset", "--yes"]);
      if (reset.status !== 0) failures.push(`${label}: profile reset failed: ${reset.stderr.slice(0, 200)}`);
      const help = runBin(bin, ["audit", "--help"]);
      if (help.status !== 0 || !/usage: node cdp-qa\.mjs/.test(help.stdout)) failures.push(`${label}: audit --help exited ${help.status}: ${help.stderr.slice(0, 200)}`);
    };
    roundTrip("unpacked tarball", join(pkgDir, "bin", "tastecheck.mjs"));
    const consumer = join(work, "consumer");
    mkdirSync(consumer);
    const inst = spawnSync("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--offline", "--prefix", consumer, tgz], { encoding: "utf8", shell: process.platform === "win32" });
    const shim = join(consumer, "node_modules", ".bin", process.platform === "win32" ? "tastecheck.cmd" : "tastecheck");
    if (inst.status !== 0 || !existsSync(shim)) failures.push(`npm install of the tarball failed (${inst.status}): ${inst.stderr.slice(0, 300)}`);
    else roundTrip("npm-installed shim", shim);
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (failures.length) {
  console.error("test-package-contents FAILED:\n" + failures.map((f) => "  - " + f).join("\n"));
  process.exit(1);
}
console.log(`test-package-contents: ok (${files.length} files; packed tarball round trip: --version, profile show/accept/reset, audit --help via unpacked bin and npm shim)`);
