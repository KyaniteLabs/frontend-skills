/* profile.mjs — the local taste profile (v0).

   A small JSON file the user owns. It records which template tells they have
   deliberately accepted or want treated strictly. It is read only by the
   templateSlop judgment in cdp-qa; objective probes never consult it.
   Local only: nothing here reads the network or ships anywhere. */
import {
  readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, rmSync, chmodSync,
  openSync, closeSync, fsyncSync, writeSync, statSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";

export const SCHEMA_VERSION = 1;
export const KIND = "tastecheck-taste-profile";

/* Stable ids for the template tells gate-audit.js can emit. `match` recognises
   the warning text. cdp-qa.mjs keeps its own copy of these patterns so the skill
   asset stays standalone; tools/test/test-profile.mjs checks the two agree. */
export const TELLS = [
  { id: "uniform-card-grid", match: /^uniform card grid/, about: "three or more identical bordered or rounded cards in a row" },
  { id: "stat-counter-band", match: /^stat-counter band/, about: "a band of three or more big numeric callouts" },
  { id: "safe-display-face", match: /^display face resolves to/, about: "headline set in a default sans (Inter, Roboto, Arial, system-ui...)" },
  { id: "pill-cta", match: /^pill text CTA/, about: "a fully rounded pill-shaped text button" },
  { id: "indigo-violet-gradient", match: /^indigo→violet gradient/, about: "the indigo to violet gradient" },
];
export const TELL_IDS = TELLS.map((t) => t.id);
export const tellForWarning = (w) => (TELLS.find((t) => t.match.test(String(w))) || {}).id || null;
/* One id per tell. The calibration corpus historically used other names; they are accepted as
   aliases and migrated to the canonical id on read (explicit preferences are preserved). */
export const TELL_ALIASES = Object.freeze({ "default-display-face": "safe-display-face", "pill-text-cta": "pill-cta" });
export const canonicalTell = (id) => TELL_ALIASES[id] || id;

/* Distinct, machine-readable failure classes: corrupt/invalid content vs. unreadable storage
   vs. absent preferences (absent is not an error: loadProfile returns null). */
export class ProfileError extends Error {
  constructor(code, message) { super(`${code}: ${message}`); this.code = code; }
}
const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

const DECISIONS = ["accept", "reject"];
const ENTRY_KEYS = new Set(["tell", "decision", "reason", "scope", "decided_at"]);
const TOP_KEYS = new Set(["schema_version", "kind", "entries"]);

export function profilePath(env = process.env, home = homedir()) {
  if (env.TASTECHECK_PROFILE) return resolve(env.TASTECHECK_PROFILE);
  return join(env.HOME || home, ".tastecheck", "profile.json");
}

export function emptyProfile() { return { schema_version: SCHEMA_VERSION, kind: KIND, entries: [] }; }

/* Returns an array of problems; empty means valid. Unknown fields are refused, decided_at must
   be a real ISO 8601 timestamp, and each (tell, scope) pair may be decided only once. */
export function validateProfile(p) {
  const errs = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) return ["profile must be a JSON object"];
  for (const k of Object.keys(p)) if (!TOP_KEYS.has(k)) errs.push(`unknown field "${k}"`);
  if (p.schema_version !== SCHEMA_VERSION) errs.push(`schema_version must be ${SCHEMA_VERSION}`);
  if (p.kind !== KIND) errs.push(`kind must be "${KIND}"`);
  if (!Array.isArray(p.entries)) { errs.push("entries must be an array"); return errs; }
  const seen = new Set();
  p.entries.forEach((e, i) => {
    const at = `entries[${i}]`;
    if (!e || typeof e !== "object" || Array.isArray(e)) { errs.push(`${at} must be an object`); return; }
    for (const k of Object.keys(e)) if (!ENTRY_KEYS.has(k)) errs.push(`${at}: unknown field "${k}"`);
    if (!TELL_IDS.includes(canonicalTell(e.tell))) errs.push(`${at}: unknown tell "${e.tell}"`);
    if (!DECISIONS.includes(e.decision)) errs.push(`${at}: decision must be accept or reject`);
    if (typeof e.reason !== "string") errs.push(`${at}: reason must be a string`);
    if (e.scope !== undefined && (typeof e.scope !== "string" || !e.scope)) errs.push(`${at}: scope must be a non-empty string`);
    if (typeof e.decided_at !== "string" || !ISO_8601.test(e.decided_at) || Number.isNaN(Date.parse(e.decided_at))) errs.push(`${at}: decided_at must be an ISO 8601 timestamp`);
    const key = `${canonicalTell(e.tell)}\u0000${e.scope || ""}`;
    if (seen.has(key)) errs.push(`${at}: duplicate decision for ${e.tell}${e.scope ? ` (scope ${e.scope})` : ""}`);
    seen.add(key);
  });
  return errs;
}

const migrate = (p) => ({ ...p, entries: p.entries.map((e) => ({ ...e, tell: canonicalTell(e.tell) })) });

export function loadProfile(path) {
  if (!existsSync(path)) return null;
  let raw;
  try { raw = readFileSync(path, "utf8"); } catch (e) { throw new ProfileError("profile_unreadable", `cannot read ${path} (${e.code || e.message})`); }
  let p;
  try { p = JSON.parse(raw); } catch (e) { throw new ProfileError("profile_invalid", `${path} is not valid JSON (${e.message})`); }
  const errs = validateProfile(p);
  if (errs.length) throw new ProfileError("profile_invalid", `invalid profile at ${path}: ${errs.join("; ")}`);
  return migrate(p);
}

/* Atomic, exclusive replacement: a fresh random temp file created with O_EXCL (never reused,
   never a predictable name), fsynced, then renamed over the target. The temp file is removed if
   anything fails before the rename. The profile is validated before it is written. */
export function saveProfile(path, profile) {
  const errs = validateProfile(profile);
  if (errs.length) throw new ProfileError("profile_invalid", `refusing to write an invalid profile: ${errs.join("; ")}`);
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, `.profile.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  let fd = null;
  try {
    fd = openSync(tmp, "wx", 0o600);
    writeSync(fd, JSON.stringify(profile, null, 2) + "\n");
    fsyncSync(fd);
    closeSync(fd); fd = null;
    try { chmodSync(tmp, 0o600); } catch { /* non-posix */ }
    renameSync(tmp, path);
  } catch (e) {
    if (fd !== null) { try { closeSync(fd); } catch { /* ignore */ } }
    rmSync(tmp, { force: true });
    throw e;
  }
}

/* Serialize read-modify-write cycles: concurrent `accept`/`reject` calls must not lose each
   other's entries. A lock older than 30 s is from a crashed process and is broken. */
export function withProfileLock(path, fn, { staleMs = 30_000, waitMs = 5_000 } = {}) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lock = `${path}.lock`;
  const deadline = Date.now() + waitMs;
  for (;;) {
    try { closeSync(openSync(lock, "wx", 0o600)); break; }
    catch (e) {
      if (e.code !== "EEXIST") throw new ProfileError("profile_unreadable", `cannot lock ${path} (${e.code || e.message})`);
      try { if (Date.now() - statSync(lock).mtimeMs > staleMs) { rmSync(lock, { force: true }); continue; } } catch { continue; }
      if (Date.now() > deadline) throw new ProfileError("profile_locked", `${lock} is held by another tastecheck process`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { return fn(); } finally { rmSync(lock, { force: true }); }
}

/* A scope is an origin ("https://example.com") or a glob ("*example.com/app/*").
   It is matched against the full target URL; file: targets also match by path. */
export function scopeMatches(scope, url) {
  if (!scope) return true;
  const re = (g) => new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
  if (!/[*?]/.test(scope)) {
    const s = scope.replace(/\/+$/, "");
    return url === s || url.startsWith(s + "/") || url.startsWith(s + "?") || url.startsWith(s + "#");
  }
  return re(scope).test(url);
}

/* Which decision applies to this tell for this url. reject beats accept. */
export function decisionFor(profile, tell, url) {
  if (!profile) return null;
  const hits = profile.entries.filter((e) => e.tell === tell && scopeMatches(e.scope, url));
  return hits.find((e) => e.decision === "reject") || hits[0] || null;
}

/* ------------------------------------------------------------------- CLI */
export const USAGE = `usage: tastecheck profile <command>

  show                                   path, entry count, decisions per tell
  accept <tell> [--reason "..."] [--scope <origin-or-glob>]
                                         keep this tell on purpose (not counted as slop)
  reject <tell> [--reason "..."] [--scope <origin-or-glob>]
                                         treat this tell strictly (warn becomes fail)
  forget <tell> [--scope <...>]          remove your decision(s) for a tell
  export [file] [--force]                write the profile as JSON (stdout by default;
                                         an existing file is only replaced with --force)
  import <file>                          replace the profile from a JSON file (validated)
  reset --yes                            delete the profile file

File: $TASTECHECK_PROFILE, else ~/.tastecheck/profile.json. Local only; never uploaded.
Exit: 0 ok, 1 error, 2 usage/refused input, 3 profile_invalid (the stored file is corrupt).
Only the template-tell judgment uses it. Objective checks never do.
Tells: ${TELL_IDS.join(", ")}`;

function parseFlags(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--yes" || a === "--help" || a === "--force") flags[a.slice(2)] = true;
    else if (a === "-h") flags.help = true;
    else if (a === "--reason" || a === "--scope") {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    } else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else pos.push(a);
  }
  return { pos, flags };
}

export function runProfile(argv, { home, stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  const out = (s) => stdout.write(s + "\n");
  const err = (s) => stderr.write(s + "\n");
  let parsed;
  try { parsed = parseFlags(argv); } catch (e) { err(`profile: ${e.message}\n${USAGE}`); return 2; }
  const { pos, flags } = parsed;
  const [cmd, arg] = pos;
  if (!cmd || flags.help || cmd === "help") { (cmd || flags.help ? out : err)(USAGE); return cmd || flags.help ? 0 : 2; }
  const ARITY = { show: 1, accept: 2, reject: 2, forget: 2, export: 2, import: 2, reset: 1 };
  const FLAGS = { accept: ["reason", "scope"], reject: ["reason", "scope"], forget: ["scope"], export: ["force"], reset: ["yes"] };
  if (ARITY[cmd] && pos.length > ARITY[cmd]) { err(`profile ${cmd}: unexpected argument(s): ${pos.slice(ARITY[cmd]).join(" ")}\n${USAGE}`); return 2; }
  const stray = Object.keys(flags).filter((f) => f !== "help" && ARITY[cmd] && !(FLAGS[cmd] || []).includes(f));
  if (stray.length) { err(`profile ${cmd}: option(s) not valid here: ${stray.map((f) => `--${f}`).join(" ")}`); return 2; }
  const path = profilePath(home ? { ...env, HOME: home, TASTECHECK_PROFILE: env.TASTECHECK_PROFILE } : env, home || homedir());

  const needTell = () => {
    if (!arg) { err(`profile ${cmd}: missing tell id\nvalid tells: ${TELL_IDS.join(", ")}`); return false; }
    if (!TELL_IDS.includes(canonicalTell(arg))) { err(`profile: unknown tell "${arg}"\nvalid tells: ${TELL_IDS.join(", ")}`); return false; }
    return true;
  };
  try {
    switch (cmd) {
      case "show": {
        const p = loadProfile(path);
        out(`path: ${path}`);
        if (!p) { out("entries: 0 (no profile file; every tell is judged by the defaults)"); return 0; }
        out(`entries: ${p.entries.length}`);
        for (const t of TELL_IDS) {
          for (const e of p.entries.filter((x) => x.tell === t)) {
            out(`  ${t}: ${e.decision}${e.scope ? ` (scope ${e.scope})` : ""}${e.reason ? ` - ${e.reason}` : ""} [${e.decided_at.slice(0, 10)}]`);
          }
        }
        return 0;
      }
      case "accept": case "reject": {
        if (!needTell()) return 2;
        const tell = canonicalTell(arg);
        return withProfileLock(path, () => {
          const p = loadProfile(path) || emptyProfile();
          const entry = { tell, decision: cmd, reason: flags.reason || "", ...(flags.scope ? { scope: flags.scope } : {}), decided_at: new Date().toISOString() };
          p.entries = p.entries.filter((e) => !(e.tell === tell && (e.scope || "") === (flags.scope || "")));
          p.entries.push(entry);
          saveProfile(path, p);
          out(`${cmd === "accept" ? "accepted" : "rejected"} ${tell}${flags.scope ? ` for ${flags.scope}` : ""} -> ${path}`);
          return 0;
        });
      }
      case "forget": {
        if (!needTell()) return 2;
        const tell = canonicalTell(arg);
        return withProfileLock(path, () => {
          const p = loadProfile(path);
          const keep = p ? p.entries.filter((e) => !(e.tell === tell && (!flags.scope || e.scope === flags.scope))) : [];
          const removed = p ? p.entries.length - keep.length : 0;
          if (removed) { p.entries = keep; saveProfile(path, p); }
          out(`forgot ${removed} decision(s) for ${tell}`);
          return 0;
        });
      }
      case "export": {
        const p = loadProfile(path) || emptyProfile();
        const text = JSON.stringify(p, null, 2) + "\n";
        if (arg) {
          const dest = resolve(arg);
          if (existsSync(dest) && !flags.force) { err(`profile export: ${dest} already exists (use --force to replace it)`); return 2; }
          mkdirSync(dirname(dest), { recursive: true });
          if (flags.force) rmSync(dest, { force: true });
          writeFileSync(dest, text, { mode: 0o600, flag: "wx" });
          out(`exported ${p.entries.length} entries to ${dest}`);
        }
        else stdout.write(text);
        return 0;
      }
      case "import": {
        if (!arg) { err("profile import: missing file"); return 2; }
        let p;
        try { p = JSON.parse(readFileSync(resolve(arg), "utf8")); } catch (e) { err(`profile import: cannot read ${arg}: ${e.message}`); return 2; }
        const errs = validateProfile(p);
        if (errs.length) { err(`profile import: refused, ${errs.length} problem(s):\n  ${errs.join("\n  ")}`); return 2; }
        withProfileLock(path, () => saveProfile(path, migrate(p)));
        out(`imported ${p.entries.length} entries -> ${path}`);
        return 0;
      }
      case "reset": {
        if (!flags.yes) { err("profile reset deletes your profile file. Re-run with --yes to confirm."); return 2; }
        const had = existsSync(path);
        rmSync(path, { force: true });
        out(had ? `deleted ${path}` : `nothing to delete at ${path}`);
        return 0;
      }
      default:
        err(`profile: unknown command "${cmd}"\n${USAGE}`);
        return 2;
    }
  } catch (e) { err(`profile: ${e.message}`); return e.code === "profile_invalid" ? 3 : 1; }
}

/* run directly: node bin/profile.mjs <command> */
import { isMainEntry } from "../tools/lib/main-entry.mjs";
if (isMainEntry(import.meta.url)) {
  process.exit(runProfile(process.argv.slice(2), {}));
}
