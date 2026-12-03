#!/usr/bin/env node
// tastecheck installer (Node port of install.sh). Dependency-free; works on macOS, Linux
// and Windows. Links skills into ~/.agents/skills and mirrors into existing agent homes.
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync, statSync, existsSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HOMES = [".claude", ".codex", ".gemini", ".cursor", ".kilocode", ".kimi"];
export const COPY_MARKER = "<!-- tastecheck:installed-copy -->";

const USAGE = `Usage: tastecheck install [--force] [--yes|--no-commands] [--uninstall]

  --force        Move pre-existing real skill dirs/files aside before linking.
  --yes          Link Claude Code slash commands without prompting.
  --no-commands  Do not link Claude Code slash commands.
  --uninstall    Remove every symlink this installer created (links that point
                 into this repo) from all agent homes, then exit.

Notes on agent homes: skills are always linked into the canonical ~/.agents/skills/.
They are also mirrored into ~/.claude, ~/.codex, ~/.gemini, ~/.cursor, ~/.kilocode and
~/.kimi when those directories already exist — but whether an agent AUTO-LOADS from
its directory varies by agent and version. If yours doesn't, point it at the SKILL.md
files in ~/.agents/skills/ directly.
`;

const lstat = (p) => { try { return lstatSync(p); } catch { return null; } };
const exists = (p) => { try { statSync(p); return true; } catch { return false; } };
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

// Normalise a link target for comparison (Windows junctions come back with \\?\ and a trailing slash).
function norm(p) {
  let s = String(p).replace(/^\\\\\?\\/, "");
  s = s.replace(/[\\/]+$/, "");
  return process.platform === "win32" ? s.replace(/\//g, "\\").toLowerCase() : s;
}
const samePath = (a, b) => norm(a) === norm(b);
const under = (target, dir) => {
  const t = norm(target), d = norm(dir);
  return t.startsWith(d + (process.platform === "win32" ? "\\" : "/"));
};

function readLinkSafe(p) { try { return readlinkSync(p); } catch { return null; } }
const sha = (s) => createHash("sha256").update(s).digest("hex");
/* A copy is ours only while it is byte-identical to what we wrote: the marker line carries the
   sha256 of the body. An edited copy (or a legacy marker whose body no longer matches the
   source) is the user's file now and is never deleted or overwritten. */
export function copyBody(body) { return `${COPY_MARKER}<!-- sha256:${sha(body)} -->\n${body}`; }
function isOurCopy(p, src = null) {
  const st = lstat(p);
  if (!st || !st.isFile()) return false;
  let text;
  try { text = readFileSync(p, "utf8"); } catch { return false; }
  if (!text.startsWith(COPY_MARKER)) return false;
  const m = /^<!-- tastecheck:installed-copy --><!-- sha256:([0-9a-f]{64}) -->\n/.exec(text);
  if (m) return sha(text.slice(m[0].length)) === m[1];
  // legacy marker (no digest): ours only if the body still equals the source byte for byte
  if (!src) return false;
  try { return text.slice(COPY_MARKER.length + 1) === readFileSync(src, "utf8"); } catch { return false; }
}

/* Frontmatter `name:` must be inside the leading --- block, not anywhere in the text. */
function frontmatterName(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!m) return null;
  const n = /^name:[ \t]*(.+?)[ \t]*$/m.exec(m[1]);
  return n ? n[1].replace(/^["']|["']$/g, "") : null;
}

/* Validate the whole source payload before touching any home: the manifest itself, exact
   inventory equality (manifest == skill directories), parsed frontmatter, contracts, asset
   references constrained to the skill directory, and a non-empty command list. */
export async function preflightPayload(repo) {
  const errors = [];
  const skillsSrc = join(repo, "skills");
  let dirs = [];
  try { dirs = readdirSync(skillsSrc, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { /* reported below */ }
  if (!dirs.length) return { errors: [`no skill directories found under ${skillsSrc}`], skills: [], commands: [] };
  let manifest = null;
  try { manifest = JSON.parse(readFileSync(join(repo, "skills.json"), "utf8")); } catch (e) { errors.push(`skills.json is missing or not valid JSON (${e.code || e.message})`); }
  const listed = manifest && Array.isArray(manifest.skills) ? manifest.skills.map((x) => x && x.name) : null;
  if (manifest && (!listed || listed.some((n) => typeof n !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(n)))) errors.push("skills.json: skills must be an array of { name } with lowercase-kebab names");
  if (listed && new Set(listed).size !== listed.length) errors.push("skills.json lists a skill twice");
  if (listed) {
    for (const n of listed) if (!dirs.includes(n)) errors.push(`skills.json lists ${n} but skills/${n}/ is missing`);
    for (const d of dirs) if (!listed.includes(d)) errors.push(`skills/${d}/ is not listed in skills.json`);
  }
  let validate = () => ["validator unavailable"];
  try { validate = (await import(pathToFileURL(join(repo, "tools", "contracts", "validate.mjs")).href)).validateSkillContract; } catch { /* reported per skill */ }
  const known = new Set(listed || []);
  const size = (p) => { try { return statSync(p).size; } catch { return 0; } };
  for (const name of dirs) {
    const dir = join(skillsSrc, name);
    const skillFile = join(dir, "SKILL.md");
    const contractFile = join(dir, "contract.json");
    let text = "";
    if (!isFile(skillFile) || size(skillFile) === 0) errors.push(`${name} is missing a non-empty SKILL.md`);
    else {
      text = readFileSync(skillFile, "utf8");
      if (frontmatterName(text) !== name) errors.push(`${name} SKILL.md frontmatter name does not match the directory`);
    }
    if (!isFile(contractFile) || size(contractFile) === 0) errors.push(`${name} is missing a non-empty contract.json`);
    else {
      let good = false;
      try { const c = JSON.parse(readFileSync(contractFile, "utf8")); good = c.skill === name && validate(c, { knownSkills: known }).length === 0; } catch { good = false; }
      if (!good) errors.push(`${name} contract.json is invalid, incomplete, or names a different skill`);
    }
    const refs = [...new Set((text.match(/(?:assets|references)\/[A-Za-z0-9._/-]+/g) || []))].sort();
    for (const ref of refs) {
      const clean = ref.replace(/[.]+$/, "");
      if (clean.split("/").includes("..")) { errors.push(`${name} SKILL.md reference escapes the skill directory: ${ref}`); continue; }
      if (!isFile(join(dir, ref))) errors.push(`${name} SKILL.md references missing ${ref}`);
    }
  }
  let commands = [];
  try { commands = readdirSync(join(repo, "commands")).filter((f) => f.endsWith(".md") && isFile(join(repo, "commands", f))).sort(); } catch { /* reported below */ }
  if (!commands.length) errors.push("commands/ has no slash-command .md files");
  return { errors, skills: dirs, commands };
}

function stamp(d = new Date()) {
  const z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

function readLine(stdin) {
  return new Promise((res) => {
    if (!stdin) return res(null);
    let buf = "";
    const done = (v) => { stdin.off("data", onData); stdin.off("end", onEnd); stdin.off("error", onEnd); stdin.pause?.(); res(v); };
    const onData = (c) => { buf += c; const i = buf.indexOf("\n"); if (i >= 0) done(buf.slice(0, i)); };
    const onEnd = () => done(buf.length ? buf : null);
    stdin.setEncoding?.("utf8");
    stdin.on("data", onData); stdin.on("end", onEnd); stdin.on("error", onEnd);
    stdin.resume?.();
  });
}

export function defaultHome() {
  if (process.env.HOME) return process.env.HOME;
  if (process.platform === "win32" && process.env.USERPROFILE) return process.env.USERPROFILE;
  return homedir();
}

export async function runInstall(argv = [], opts = {}) {
  const repo = resolve(opts.repoRoot ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const home = opts.home ?? defaultHome();
  const stdin = "stdin" in opts ? opts.stdin : process.stdin;
  const out = opts.stdout ?? process.stdout;
  const err = opts.stderr ?? process.stderr;
  const forceCopy = Boolean(opts.forceCopy); // test hook: behave as if file symlinks are denied
  const log = (s = "") => out.write(`${s}\n`);
  const elog = (s = "") => err.write(`${s}\n`);
  const skillsSrc = join(repo, "skills");
  const win = process.platform === "win32";

  let force = false, commands = "ask", uninstall = false;
  for (const a of argv) {
    if (a === "--force") force = true;
    else if (a === "--yes") { if (commands === "no") { elog("ERROR: --yes and --no-commands are mutually exclusive"); err.write(USAGE); return 2; } commands = "yes"; }
    else if (a === "--no-commands") { if (commands === "yes") { elog("ERROR: --yes and --no-commands are mutually exclusive"); err.write(USAGE); return 2; } commands = "no"; }
    else if (a === "--uninstall") uninstall = true;
    else if (a === "-h" || a === "--help") { out.write(USAGE); return 0; }
    else { elog(`ERROR: unknown option: ${a}`); err.write(USAGE); return 2; }
  }

  // ---- uninstall ----
  if (uninstall) {
    let removed = 0;
    for (const h of [".agents", ...HOMES]) {
      const sk = join(home, h, "skills");
      if (!isDir(sk)) continue;
      for (const name of readdirSync(sk).sort()) {
        const p = join(sk, name);
        const st = lstat(p);
        if (!st || !st.isSymbolicLink()) continue;
        const t = readLinkSafe(p);
        if (t !== null && under(t, skillsSrc)) { rmSync(p, { force: true }); removed++; }
      }
    }
    const cmds = join(home, ".claude", "commands");
    if (isDir(cmds)) {
      for (const name of readdirSync(cmds).sort()) {
        if (!name.endsWith(".md")) continue;
        const p = join(cmds, name);
        const st = lstat(p);
        if (!st) continue;
        if (st.isSymbolicLink()) {
          const t = readLinkSafe(p);
          if (t !== null && under(t, join(repo, "commands"))) { rmSync(p, { force: true }); removed++; }
        } else if (isOurCopy(p, join(repo, "commands", name))) { rmSync(p, { force: true }); removed++; }
      }
    }
    log(`Removed ${removed} tastecheck symlinks.`);
    return 0;
  }

  // ---- preflight: the whole source payload, before any home is touched ----
  const pre = await preflightPayload(repo);
  if (pre.errors.length) {
    for (const e of pre.errors) elog(`ERROR: ${e}`);
    elog("ERROR: source preflight failed; no skill links were changed");
    return 1;
  }
  const skills = pre.skills;

  // Decide the slash-command question up front so the complete plan is known before mutating.
  if (isDir(join(home, ".claude")) && commands === "ask") {
    if (stdin && stdin.isTTY) err.write("\nLink slash commands into ~/.claude/commands/ (Claude Code)? [y/N] ");
    const ans = await readLine(stdin);
    commands = ans !== null && /^[Yy]$/.test(ans) ? "yes" : "no";
  }

  // ---- plan: every destination is classified before anything changes ----
  const commandsSrc = join(repo, "commands");
  const owned = (target, srcRoot) => target !== null && (under(target, srcRoot) || samePath(target, srcRoot));
  const plan = []; // { src, dest, dir, action: "skip" | "create" | "relink" | "backup" | "replace-copy" }
  const conflicts = [];
  const homes = [".agents", ...HOMES.filter((h) => isDir(join(home, h)))];
  const classify = (src, dest, isDirectory, srcRoot) => {
    const st = lstat(dest);
    if (!st) return plan.push({ src, dest, isDirectory, action: "create" });
    if (st.isSymbolicLink()) {
      const t = readLinkSafe(dest);
      if (t !== null && samePath(t, src) && exists(dest)) return plan.push({ src, dest, isDirectory, action: "skip" });
      if (owned(t, srcRoot) || !exists(dest)) return plan.push({ src, dest, isDirectory, action: "relink" }); // ours, or dangling
      if (force) return plan.push({ src, dest, isDirectory, action: "backup" });
      return conflicts.push(`ERROR: ${dest} is a symlink to ${t}, which this installer did not create.\n       Move it aside, or rerun with --force to create a timestamped backup.`);
    }
    if (!isDirectory && isOurCopy(dest, src)) return plan.push({ src, dest, isDirectory, action: "replace-copy" });
    if (force) return plan.push({ src, dest, isDirectory, action: "backup" });
    return conflicts.push(`ERROR: ${dest} already exists and is not a symlink.\n       Move it aside, or rerun with --force to create a timestamped backup.`);
  };
  for (const h of homes) for (const sname of skills) classify(join(skillsSrc, sname), join(home, h, "skills", sname), true, skillsSrc);
  const linkCommands = isDir(join(home, ".claude")) && commands === "yes";
  if (linkCommands) for (const f of pre.commands) classify(join(commandsSrc, f), join(home, ".claude", "commands", f), false, commandsSrc);
  if (conflicts.length) {
    elog(conflicts[0]);
    if (conflicts.length > 1) elog(`       (${conflicts.length - 1} more conflicting destination(s); nothing was changed)`);
    return 1;
  }

  log("tastecheck installer");
  log(`repo: ${repo}`);
  log();

  // ---- apply (plan is conflict-free; each step is journaled so a failure rolls back) ----
  class LinkError extends Error {}
  const journal = [];
  const backupName = (dest) => {
    const base = `${dest}.backup.${stamp()}`;
    let n = base, i = 1;
    while (lstat(n)) n = `${base}.${i++}`; // exclusive: never clobber an earlier backup
    return n;
  };

  function makeLink(src, dest, isDirectory) {
    if (!isDirectory && forceCopy) return copyFallback(src, dest);
    try {
      if (win && isDirectory) symlinkSync(src, dest, "junction");
      else symlinkSync(src, dest, isDirectory ? "dir" : "file");
    } catch (e) {
      if (!isDirectory && win && (e.code === "EPERM" || e.code === "EACCES")) return copyFallback(src, dest);
      throw new LinkError(`ERROR: failed to link ${dest} -> ${src} (${e.code || e.message})`);
    }
    const st = lstat(dest);
    const t = st && st.isSymbolicLink() ? readLinkSafe(dest) : null;
    if (t === null || !samePath(t, src)) throw new LinkError(`ERROR: failed to link ${dest} -> ${src}`);
  }

  function copyFallback(src, dest) {
    writeFileSync(dest, copyBody(readFileSync(src, "utf8")), { flag: "wx" });
  }

  function apply(step) {
    const { src, dest, isDirectory, action } = step;
    if (action === "skip") return;
    if (action === "backup") {
      const backup = backupName(dest);
      renameSync(dest, backup);
      journal.push({ undo: () => renameSync(backup, dest) });
      log(`    moved existing ${basename(dest)} to ${backup}`);
    } else if (action === "relink" || action === "replace-copy") {
      const prevLink = action === "relink" ? readLinkSafe(dest) : null;
      const prevBody = action === "replace-copy" ? readFileSync(dest) : null;
      rmSync(dest, { force: true });
      journal.push({ undo: () => { rmSync(dest, { force: true }); if (prevLink !== null) symlinkSync(prevLink, dest, isDirectory ? (win ? "junction" : "dir") : "file"); else if (prevBody) writeFileSync(dest, prevBody); } });
    }
    makeLink(src, dest, isDirectory);
    journal.push({ undo: () => rmSync(dest, { force: true }) });
  }

  try {
    for (const h of homes) {
      mkdirSync(join(home, h, "skills"), { recursive: true });
      for (const step of plan.filter((p) => p.dest.startsWith(join(home, h, "skills") + sep))) apply(step);
      log(`  linked ${skills.length} skills into ~/${h}/skills/`);
    }
    if (homes.length === 1) {
      log("  No detected agent-specific home found (.claude/.codex/.gemini/.cursor/.kilocode/.kimi).");
      log("  Canonical skills are available at ~/.agents/skills/.");
    }
    if (linkCommands) {
      mkdirSync(join(home, ".claude", "commands"), { recursive: true });
      for (const step of plan.filter((p) => !p.isDirectory)) apply(step);
      log(`  linked ${pre.commands.length} Claude Code slash commands into ~/.claude/commands/ (git pull updates them)`);
    }
  } catch (e) {
    for (const j of journal.reverse()) { try { j.undo(); } catch { /* best effort rollback */ } }
    elog(e instanceof LinkError ? e.message : `ERROR: ${e.message}`);
    elog("ERROR: install failed; changes made by this run were rolled back");
    return 1;
  }

  log();
  log("Done. Canonical skills: ~/.agents/skills/");
  log("Verify: test -L ~/.agents/skills/theming && test -L ~/.agents/skills/web-typography");
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  runInstall(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
