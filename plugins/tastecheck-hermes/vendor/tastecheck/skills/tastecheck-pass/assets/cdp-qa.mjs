#!/usr/bin/env node
/* cdp-qa.mjs — zero-dependency tastecheck browser evidence driver.

   Launches a locally installed Chrome/Chromium/Edge headless with a throwaway
   profile (never your real profile), drives it over the Chrome DevTools Protocol
   using Node's built-in WebSocket, runs every probe the tastecheck-pass fast lane
   promises, writes evidence.json + screenshots, and prints a verdict-first summary.

   Usage:   node cdp-qa.mjs <url | file path | file://url> [out-dir] [--json] [--profile <file> | --no-profile]
                                [--no-link-fetch]
            --no-link-fetch: do not GET same-origin <a href> targets (up to 25) to check
            them; they are counted as not fetched. Use it when following links could
            trigger side effects (logout, delete, one-time tokens) on the audited origin.
   Network: the audited page is untrusted. Chrome is launched through a local filtering proxy
            (egress-proxy.mjs; --proxy-server plus "<-loopback>", so loopback is not exempt)
            and every request the page makes, including WebSockets, Web Workers, iframes and
            redirects, to a loopback, link-local or private-network host is refused, except the
            origin being served (bypassed directly). The proxy also refuses a public name whose
            DNS answer is private. Public hosts go through untouched. CDP Fetch adds a second
            layer for plain requests (net::ERR_ACCESS_DENIED), and any WebSocket the guard would
            refuse is recorded as "blocked WebSocket <url>", which fails the resources probe and
            forces HOLD. Not covered: traffic a page sends to the served origin itself, and an
            audited page that is itself served from a private address can reach that one origin.
   Dialogs: alert/confirm/prompt/beforeunload are DISMISSED (confirm/prompt answer cancel).
   Sandbox: Chrome's sandbox is disabled (--no-sandbox) when running as root, with CI set,
            or after a sandboxed start aborts on a userns-restricted host (Ubuntu 24.04
            AppArmor: FATAL "No usable sandbox!" -> SIGABRT) — exactly one automatic retry,
            recorded in evidence.json as browser.sandbox_retry. On Linux the browser also
            gets --password-store=basic --use-mock-keychain: Chrome's dbus keyring backend can
            deadlock profile startup so every page request stalls before the socket opens
            (Page.navigate then never answers). Escape hatch: TASTECHECK_CHROME_ARGS adds
            extra Chrome flags (split on whitespace); it can weaken the egress fence, so it
            is for operators debugging a stuck host, not for routine runs.
            Taste profile (optional, local): $TASTECHECK_PROFILE or ~/.tastecheck/profile.json is read
            if present; it only changes how templateSlop counts individual tells.
   Output:  <out-dir>/evidence.json, report.html, shot-light.png, shot-dark.png, shot-narrow-390.png
            out-dir defaults to a fresh directory under os.tmpdir(). Artifacts are staged in a
            private run directory and published with evidence.json LAST (atomic rename); any
            evidence.json left by an earlier run is removed before the new run starts, so a
            failed run can never leave a stale SHIP behind. evidence.json carries a run id and
            the sha256 + size of every published artifact. URLs are logged without userinfo
            and with secret-looking query values redacted; home-directory paths print as "~".
   Capture: navigation is bound to the main frame's loader (Page.navigate loaderId +
            Page.lifecycleEvent). A navigation that never reaches "load", or any required
            capture (screenshot, probe) that is missing, makes the run HOLD with
            incomplete=true. A probe passes only with a status on its own allowlist; an
            unexpected status is a HOLD, never a silent pass.
   Exit:    0 SHIP · 1 HOLD (any probe fail, a required probe not_run, incomplete capture) · 2 tool error
   Needs:   Node 22+ (global WebSocket; Node 20.10+/21 work with --experimental-websocket)
            and a Chrome/Chromium/Edge. Browser lookup order: CHROME_PATH or
            TASTECHECK_CHROME, then playwright/playwright-core chromium if importable,
            then common macOS / Linux / Windows install locations.

   Every probe reports { status: pass|fail|warn|not_run|n/a, evidence } — nothing is
   silently skipped; a probe that cannot run says why. */
import { spawn, spawnSync } from "node:child_process";
import {
  readFileSync, writeFileSync, renameSync, mkdirSync, mkdtempSync, existsSync, rmSync, statSync, readdirSync, unlinkSync, realpathSync,
} from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir, homedir } from "node:os";
import { join, delimiter, resolve, isAbsolute } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { isBlockedRequest, proxyBypassEntry } from "./request-guard.mjs";
import { startEgressProxy, guardedLinkCheck } from "./egress-proxy.mjs";

const TOOL_VERSION = "2.0.0";
const TIMEOUT_MS = Number(process.env.TASTECHECK_TIMEOUT_MS) || 90_000;
const CMD_TIMEOUT_MS = 20_000;
const NAV_TIMEOUT_MS = Number(process.env.TASTECHECK_NAV_TIMEOUT_MS) || 30_000;

/* Probe policy. Each probe names the statuses that let a run SHIP (an explicit allowlist,
   never a denylist): anything else — fail, not_run on a required probe, an unknown status,
   or an n/a without evidence — is a HOLD. Optional probes may additionally be not_run. */
const PROBES = [
  ["coldLoad", true, ["pass", "warn"]], ["consoleCold", true, ["pass", "warn"]],
  ["keyboard", true, ["pass", "warn", "n/a"]], ["reflow320", true, ["pass", "warn"]],
  ["zoom400", true, ["pass", "warn"]], ["tapTargets", true, ["pass", "warn", "n/a"]],
  ["contrast", true, ["pass", "warn"]], ["contrastModes", false, ["pass", "warn", "n/a"]],
  ["reducedMotion", false, ["pass", "n/a"]], ["themeVariants", true, ["pass", "warn", "n/a"]],
  ["resources", true, ["pass", "warn"]], ["leaks", true, ["pass", "warn"]],
  ["templateSlop", true, ["pass", "warn"]], ["shadowIframes", false, ["pass", "warn", "n/a"]],
  ["textCollision", true, ["pass", "warn", "n/a"]], ["modalEscape", true, ["pass", "warn", "n/a"]],
  ["popoverOverlap", true, ["pass", "warn", "n/a"]], ["axisTicks", true, ["pass", "warn", "n/a"]],
];
const STATUSES = new Set(["pass", "fail", "warn", "not_run", "n/a"]);
const TAB_CAP = 250;
const REQUIRED_SHOTS = ["shot-light.png", "shot-dark.png", "shot-narrow-390.png"];

/** Pure verdict policy (exported for tests): explicit per-probe allowlist + capture completeness. */
export function decideVerdict(probes, { incomplete = [] } = {}) {
  const holdReasons = [...incomplete];
  for (const [name, required, ok] of PROBES) {
    const p = probes[name];
    if (!p) { holdReasons.push(`${name} missing`); continue; }
    const s = p.status;
    if (!STATUSES.has(s)) { holdReasons.push(`${name} has unknown status "${s}"`); continue; }
    if (s === "fail") { holdReasons.push(`${name} failed`); continue; }
    if (s === "not_run") { if (required) holdReasons.push(`${name} not run`); continue; }
    if (!ok.includes(s)) { holdReasons.push(`${name} status ${s} is not a passing status for this probe`); continue; }
    if (s === "n/a" && !String(p.evidence || "").trim()) holdReasons.push(`${name} n/a without evidence of absence`);
  }
  return { verdict: holdReasons.length ? "HOLD" : "SHIP", holdReasons };
}

class ToolError extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tail = (s, n = 70) => (String(s).length > n ? "…" + String(s).slice(-(n - 1)) : String(s));
const trunc = (s, n = 160) => (String(s).length > n ? String(s).slice(0, n - 1) + "…" : String(s));

/* ------------------------------------------------------- sanitization (P1-7)
   Evidence is shareable by default, so everything we log is scrubbed: control characters
   are stripped, URL userinfo is dropped and secret-looking query values are redacted, and
   the user's home directory prints as "~". */
const HOME_DIR = process.env.HOME || homedir();
const SECRET_KEY = /^(?:token|access_token|id_token|auth|authorization|key|api_?key|secret|password|passwd|pwd|sig|signature|session|sid|code|credential)s?$/i;
export function redactUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return String(raw); }
  if (u.username || u.password) { u.username = ""; u.password = ""; }
  for (const k of [...u.searchParams.keys()]) if (SECRET_KEY.test(k)) u.searchParams.set(k, "[redacted]");
  return u.href;
}
export function redactText(s) {
  let t = String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  t = t.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@'"<>]+@/gi, "$1"); // userinfo in any embedded URL
  if (HOME_DIR && HOME_DIR.length > 1) t = t.split(HOME_DIR).join("~");
  try { const fh = pathToFileURL(HOME_DIR).href; if (fh.length > 8) t = t.split(fh).join("file://~"); } catch { /* ignore */ }
  return t;
}
const clean = (s, n = 160) => trunc(redactText(s), n);
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/* ------------------------------------------------------------------ args */
const KNOWN_FLAGS = new Set(["--json", "--help", "-h", "--no-profile", "--no-link-fetch"]);
export function parseArgs(argv) {
  let profile = null;
  const pos = [], flags = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { pos.push(...argv.slice(i + 1)); break; }
    if (a === "--profile") {
      if (!argv[i + 1] || argv[i + 1].startsWith("--")) throw new ToolError("--profile needs a file path");
      profile = argv[++i];
    } else if (a.startsWith("-") && a.length > 1) {
      if (!KNOWN_FLAGS.has(a)) throw new ToolError(`unknown option ${a} (see --help)`);
      flags.add(a);
    } else pos.push(a);
  }
  if (pos.length > 2) throw new ToolError(`too many arguments: ${pos.slice(2).join(" ")} (expected <target> [out-dir])`);
  if (profile && flags.has("--no-profile")) throw new ToolError("--profile and --no-profile are mutually exclusive");
  return { json: flags.has("--json"), help: flags.has("--help") || flags.has("-h"), noProfile: flags.has("--no-profile"), noLinkFetch: flags.has("--no-link-fetch"), profile, target: pos[0], out: pos[1] };
}

/* ------------------------------------------------- taste profile (optional)
   Only the templateSlop judgment reads this. Objective probes never do. The tell
   ids and file format mirror bin/profile.mjs (kept inline so this file stays standalone). */
const TELL_PATTERNS = [
  ["uniform-card-grid", /^uniform card grid/], ["stat-counter-band", /^stat-counter band/],
  ["safe-display-face", /^display face resolves to/], ["pill-cta", /^pill text CTA/],
  ["indigo-violet-gradient", /^indigo→violet gradient/],
];
/* Older calibration ids are aliases of the canonical profile ids (migrated on read). */
const TELL_ALIASES = { "default-display-face": "safe-display-face", "pill-text-cta": "pill-cta" };
const TELL_IDS = TELL_PATTERNS.map(([id]) => id);
const canonicalTell = (id) => TELL_ALIASES[id] || id;
const tellId = (w) => (TELL_PATTERNS.find(([, re]) => re.test(w)) || [])[0] || null;
function scopeMatches(scope, url) {
  if (!scope) return true;
  if (!/[*?]/.test(scope)) { const s = scope.replace(/\/+$/, ""); return url === s || /^[/?#]/.test(url.slice(s.length)) && url.startsWith(s); }
  return new RegExp("^" + scope.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$").test(url);
}
/* Same rules as bin/profile.mjs validateProfile: a profile that is present but invalid is a
   distinct "profile_invalid" tool error, never silently treated as "no preferences". */
function profileProblems(p) {
  const errs = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) return ["profile must be a JSON object"];
  for (const k of Object.keys(p)) if (!["schema_version", "kind", "entries"].includes(k)) errs.push(`unknown field "${k}"`);
  if (p.kind !== "tastecheck-taste-profile") errs.push('kind must be "tastecheck-taste-profile"');
  if (p.schema_version !== 1) errs.push("schema_version must be 1");
  if (!Array.isArray(p.entries)) return [...errs, "entries must be an array"];
  const seen = new Set();
  p.entries.forEach((e, i) => {
    const at = `entries[${i}]`;
    if (!e || typeof e !== "object" || Array.isArray(e)) { errs.push(`${at} must be an object`); return; }
    for (const k of Object.keys(e)) if (!["tell", "decision", "reason", "scope", "decided_at"].includes(k)) errs.push(`${at}: unknown field "${k}"`);
    if (!TELL_IDS.includes(canonicalTell(e.tell))) errs.push(`${at}: unknown tell "${e.tell}"`);
    if (e.decision !== "accept" && e.decision !== "reject") errs.push(`${at}: decision must be accept or reject`);
    if (typeof e.reason !== "string") errs.push(`${at}: reason must be a string`);
    if (e.scope !== undefined && (typeof e.scope !== "string" || !e.scope)) errs.push(`${at}: scope must be a non-empty string`);
    if (typeof e.decided_at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(e.decided_at) || Number.isNaN(Date.parse(e.decided_at))) errs.push(`${at}: decided_at must be an ISO 8601 timestamp`);
    const key = `${canonicalTell(e.tell)}\u0000${e.scope || ""}`;
    if (seen.has(key)) errs.push(`${at}: duplicate decision for ${e.tell}${e.scope ? ` scope ${e.scope}` : ""}`);
    seen.add(key);
  });
  return errs;
}
function loadTasteProfile(args) {
  if (args.noProfile) return null;
  const explicit = args.profile || process.env.TASTECHECK_PROFILE;
  const path = explicit ? resolve(explicit) : join(process.env.HOME || homedir(), ".tastecheck", "profile.json");
  if (!existsSync(path)) {
    if (args.profile) throw new ToolError(`--profile file not found: ${redactText(path)}`);
    return null;
  }
  let raw;
  try { raw = readFileSync(path, "utf8"); } catch (e) { throw new ToolError(`profile_unreadable: cannot read taste profile ${redactText(path)}: ${e.code || e.message}`); }
  let p;
  try { p = JSON.parse(raw); } catch (e) { throw new ToolError(`profile_invalid: ${redactText(path)} is not valid JSON (${e.message}); run: tastecheck profile show`); }
  const errs = profileProblems(p);
  if (errs.length) throw new ToolError(`profile_invalid: ${redactText(path)} is not a valid tastecheck taste profile: ${errs.slice(0, 3).join("; ")} (run: tastecheck profile show)`);
  return { path, entries: p.entries.map((e) => ({ ...e, tell: canonicalTell(e.tell) })) };
}

function toUrl(target) {
  if (/^https?:\/\//i.test(target) || /^file:\/\//i.test(target)) return target;
  if (/^[a-z][a-z0-9+.-]+:/i.test(target) && !/^[a-z]:[\\/]/i.test(target)) {
    throw new ToolError(`unsupported URL scheme in "${target}" (use http(s)://, file://, or a file path)`);
  }
  const abs = isAbsolute(target) ? target : resolve(process.cwd(), target);
  if (!existsSync(abs)) throw new ToolError(`file not found: ${abs}`);
  const p = statSync(abs).isDirectory() ? join(abs, "index.html") : abs;
  if (!existsSync(p)) throw new ToolError(`file not found: ${p}`);
  return pathToFileURL(p).href;
}

/* --------------------------------------------------------- browser lookup */
function onPath(names) {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const dir of (process.env.PATH || "").split(delimiter).filter(Boolean)) {
    for (const n of names) for (const e of exts) {
      const p = join(dir, n + e);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

async function playwrightChromium() {
  const bases = [import.meta.url, pathToFileURL(join(process.cwd(), "noop.js")).href];
  for (const pkg of ["playwright", "playwright-core"]) {
    for (const base of bases) {
      try {
        const resolved = createRequire(base).resolve(pkg);
        const mod = await import(pathToFileURL(resolved).href);
        const chromium = mod.chromium || (mod.default && mod.default.chromium);
        const p = chromium && chromium.executablePath();
        if (p && existsSync(p)) return p;
      } catch { /* not importable from here */ }
    }
  }
  return null;
}

/* Playwright's browser cache, for when the playwright package is absent or wants a
   different revision than the one installed (PLAYWRIGHT_BROWSERS_PATH honored). */
function playwrightCache() {
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, join(homedir(), ".cache", "ms-playwright"),
    join(homedir(), "Library", "Caches", "ms-playwright"), process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "ms-playwright")]
    .filter((r) => r && r !== "0" && existsSync(r));
  const rel = [["chrome-linux", "chrome"], ["chrome-linux64", "chrome"], ["chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"],
    ["chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"], ["chrome-win", "chrome.exe"], ["chrome-win64", "chrome.exe"]];
  for (const r of roots) {
    let dirs = [];
    try { dirs = readdirSync(r).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse(); } catch { /* unreadable */ }
    for (const d of dirs) for (const parts of rel) { const p = join(r, d, ...parts); if (existsSync(p)) return p; }
  }
  return null;
}

async function findBrowser() {
  for (const k of ["CHROME_PATH", "TASTECHECK_CHROME"]) {
    const v = process.env[k];
    if (v) {
      if (existsSync(v)) return { path: v, via: k };
      throw new ToolError(`${k} is set to "${v}" but that file does not exist`);
    }
  }
  const pw = await playwrightChromium();
  if (pw) return { path: pw, via: "playwright" };
  const cached = playwrightCache();
  if (cached) return { path: cached, via: "playwright-cache" };
  const fixed = [];
  if (process.platform === "darwin") {
    fixed.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    );
  } else if (process.platform === "win32") {
    const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean);
    for (const r of roots) {
      fixed.push(
        join(r, "Google", "Chrome", "Application", "chrome.exe"),
        join(r, "Microsoft", "Edge", "Application", "msedge.exe"),
        join(r, "Chromium", "Application", "chrome.exe"),
      );
    }
  } else {
    fixed.push("/opt/google/chrome/chrome", "/snap/bin/chromium", "/usr/bin/microsoft-edge");
  }
  const hit = fixed.find((p) => existsSync(p));
  if (hit) return { path: hit, via: "known-path" };
  const viaPath = onPath(["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome", "microsoft-edge", "msedge"]);
  if (viaPath) return { path: viaPath, via: "PATH" };
  return null;
}

/* ------------------------------------------------------------ CDP session */
const SANDBOX_OFF = Boolean((process.getuid && process.getuid() === 0) || process.env.CI);
let sandboxOff = SANDBOX_OFF; // flipped once by the userns-retry below
let sandboxRetry = false;     // evidence: relaunched with --no-sandbox after a sandbox abort
function launch(browserPath, profileDir, servedHost = null, proxyPort = 0) {
  const args = [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-dev-shm-usage", "--disable-background-networking", "--mute-audio",
    "--remote-debugging-port=0", `--user-data-dir=${profileDir}`, "--window-size=1440,900",
  ];
  if (process.platform === "linux") {
    /* Without a basic password store Chrome's dbus keyring backend (kwallet/libsecret) can
       deadlock profile startup inside the network service: every page request then stalls
       before the socket — requestWillBeSent fires, no connect, no error — and Page.navigate
       never answers. Playwright launches Linux Chromium with the same pair for this reason. */
    args.push("--password-store=basic", "--use-mock-keychain");
  }
  if (sandboxOff) args.push("--no-sandbox");
  /* Network-level fence: all page traffic goes through the filtering egress proxy; only the
     served origin is bypassed. "<-loopback>" removes Chrome's implicit loopback bypass. */
  if (proxyPort) args.push(`--proxy-server=http://127.0.0.1:${proxyPort}`, `--proxy-bypass-list=<-loopback>${servedHost ? `;${servedHost}` : ""}`);
  args.push(...(process.env.TASTECHECK_CHROME_ARGS || "").split(/\s+/).filter(Boolean));
  args.push("about:blank");
  const child = spawn(browserPath, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  let errTail = "";
  if (child.stderr) child.stderr.setEncoding("utf8").on("data", (d) => { errTail = (errTail + d).slice(-4096); });
  child.browserStderr = () => errTail;
  child.spawnError = null;
  child.on("error", (e) => { child.spawnError = e; });
  return child;
}

const SANDBOX_FATAL = /No usable sandbox|SUID sandbox helper|but without the sandbox/i;
const isSandboxFatal = (child) => SANDBOX_FATAL.test(child.browserStderr ? child.browserStderr() : "");
const exited = (child) => child.exitCode !== null || child.signalCode !== null || Boolean(child.spawnError);

async function connect(profileDir, child) {
  const portFile = join(profileDir, "DevToolsActivePort");
  let port = null;
  for (let i = 0; i < 80 && !port; i++) {
    if (exited(child)) {
      const how = child.spawnError ? `spawn error ${child.spawnError.code || child.spawnError.message}` : child.signalCode ? `signal ${child.signalCode}` : `code ${child.exitCode}`;
      const tl = clean((child.browserStderr && child.browserStderr()) || "", 300);
      throw new ToolError(`browser exited immediately (${how})${tl ? `: ${tl}` : ""}; try another CHROME_PATH`);
    }
    let line = "";
    try { line = readFileSync(portFile, "utf8").split("\n")[0].trim(); } catch { /* not yet written */ }
    if (/^\d{2,5}$/.test(line) && Number(line) > 0 && Number(line) < 65536) port = line;
    else await sleep(250); // absent or partially written: wait, never spin
  }
  if (!port) throw new ToolError("browser started but DevToolsActivePort never appeared");
  let page = null;
  let lastErr = null;
  for (let i = 0; i < 40 && !page; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
      page = Array.isArray(list) ? list.find((t) => t.type === "page" && t.url === "about:blank") || list.find((t) => t.type === "page") : null;
    } catch (e) { lastErr = e; }
    if (!page) await sleep(150);
  }
  if (!page) throw new ToolError(`browser exposed no page target${lastErr ? ` (${lastErr.message})` : ""}`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new ToolError("CDP WebSocket did not open within 10s")), 10_000);
    ws.onopen = () => { clearTimeout(t); res(); };
    ws.onerror = () => { clearTimeout(t); rej(new ToolError("CDP WebSocket failed to open")); };
  });
  let msgId = 0;
  const pending = new Map();
  const listeners = new Map();
  const listenerErrors = [];
  ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { listenerErrors.push("unparseable CDP frame"); return; }
    if (m.id && pending.has(m.id)) {
      const { res, rej, timer } = pending.get(m.id);
      clearTimeout(timer); pending.delete(m.id);
      m.error ? rej(new Error(`${m.error.message}`)) : res(m.result || {});
    } else if (m.method) {
      for (const fn of [...(listeners.get(m.method) || [])]) {
        try { fn(m.params || {}); } catch (e) { if (listenerErrors.length < 20) listenerErrors.push(`${m.method}: ${e.message}`); }
      }
    }
  };
  ws.onclose = () => {
    for (const { rej, timer } of pending.values()) { clearTimeout(timer); rej(new Error("browser connection closed")); }
    pending.clear();
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++msgId;
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`CDP ${method} timed out`)); }, CMD_TIMEOUT_MS);
    pending.set(id, { res, rej, timer });
    try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { clearTimeout(timer); pending.delete(id); rej(e); }
  });
  const on = (method, fn) => { if (!listeners.has(method)) listeners.set(method, []); listeners.get(method).push(fn); return () => off(method, fn); };
  const off = (method, fn) => { const l = listeners.get(method); if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } };
  /* Wait for the first event matching `pred`. Resolves {observed:true, params} on the event
     and {observed:false, timedOut:true} on the deadline — the two outcomes are never
     confused — and always removes its listener. */
  const waitForEvent = (method, ms, pred = () => true) => new Promise((res) => {
    let done = false;
    const fn = (params) => {
      if (done || !pred(params)) return;
      done = true; clearTimeout(t); off(method, fn); res({ observed: true, timedOut: false, params });
    };
    const t = setTimeout(() => { if (done) return; done = true; off(method, fn); res({ observed: false, timedOut: true, params: null }); }, ms);
    on(method, fn);
  });
  async function evaluate(expression) {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error("page eval failed: " + trunc((d.exception && d.exception.description) || d.text, 240));
    }
    return r.result ? r.result.value : undefined;
  }
  return { send, on, waitForEvent, evaluate, ws, port, listenerErrors };
}

/* ------------------------------------------ page-side code (serialized) */
/* Everything below this banner runs INSIDE the page. helpers() is injected with every
   page function so they can walk shadow roots and same-origin iframes uniformly. */
function helpers() {
  const px = (v) => parseFloat(v) || 0;
  const cvs = document.createElement("canvas");
  cvs.width = cvs.height = 1;
  const cx = cvs.getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { // any CSS color syntax -> [r,g,b,a]
    cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const win = (el) => el.ownerDocument.defaultView || window;
  const cs = (el) => win(el).getComputedStyle(el);
  const parent = (el) => el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
  function all(frames) {
    const out = [];
    const visit = (root) => {
      for (const el of root.querySelectorAll("*")) {
        out.push(el);
        if (el.shadowRoot) visit(el.shadowRoot);
        if (frames && el.tagName === "IFRAME") {
          try { const d = el.contentDocument; if (d && d.documentElement) visit(d); } catch { /* cross-origin */ }
        }
      }
    };
    visit(document);
    return out;
  }
  function sel(el) {
    let s = el.tagName.toLowerCase() + (el.id ? "#" + el.id : "");
    const c = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
    if (c) s += "." + c;
    if (!el.id && !c && el.parentElement) {
      const sibs = [...el.parentElement.children].filter((x) => x.tagName === el.tagName);
      if (sibs.length > 1) s += `:nth-of-type(${sibs.indexOf(el) + 1})`;
      const p = el.parentElement;
      s = p.tagName.toLowerCase() + (p.id ? "#" + p.id : "") + " > " + s;
    }
    return (el.getRootNode() instanceof ShadowRoot ? "(shadow) " : "") + s;
  }
  const rectOf = (el) => el.getBoundingClientRect();
  function visible(el) {
    const s = cs(el);
    if (s.display === "none" || s.visibility === "hidden" || s.visibility === "collapse" || s.contentVisibility === "hidden") return false;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.tagName === "DETAILS" && !p.open) {
        const sum = el.closest("summary");
        if (!sum || sum.parentElement !== p) return false;
      }
      const ps = cs(p);
      if (ps.display === "none" || ps.contentVisibility === "hidden") return false;
    }
    const r = rectOf(el);
    return r.width > 0 && r.height > 0;
  }
  const lum = ([r, g, b]) => {
    // IEC 61966-2-1 / WCAG 2.2 transfer: 0.04045 (composited channels are fractional, so the
    // old WCAG 2.0 0.03928 constant can disagree with release-gate.mjs at the branch boundary).
    const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const over = (top, bot) => { // composite rgba top over opaque-ish bot
    const a = top[3];
    return [top[0] * a + bot[0] * (1 - a), top[1] * a + bot[1] * (1 - a), top[2] * a + bot[2] * (1 - a), 1];
  };
  const overA = (top, bot) => { // Porter-Duff source-over keeping alpha (both non-premultiplied)
    const ao = top[3] + bot[3] * (1 - top[3]);
    if (ao <= 0) return [0, 0, 0, 0];
    const c = (i) => (top[i] * top[3] + bot[i] * bot[3] * (1 - top[3])) / ao;
    return [c(0), c(1), c(2), ao];
  };
  /* The UA canvas behind a transparent root: white for light, the dark canvas when the root's
     used color-scheme is dark (color-scheme: dark / light dark under a dark preference). */
  function canvasColor() {
    try {
      const probe = document.createElement("div");
      probe.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;background-color:Canvas;color-scheme:inherit;pointer-events:none";
      document.documentElement.appendChild(probe);
      const c = rgba(getComputedStyle(probe).backgroundColor);
      probe.remove();
      if (c[3] >= 1) return c;
    } catch { /* fall through */ }
    return [255, 255, 255, 1];
  }
  function deepActive() {
    let a = document.activeElement;
    while (a) {
      if (a.shadowRoot && a.shadowRoot.activeElement) { a = a.shadowRoot.activeElement; continue; }
      if (a.tagName === "IFRAME") {
        try { const d = a.contentDocument; if (d && d.activeElement && d.activeElement !== d.body) { a = d.activeElement; continue; } } catch { /* cross-origin */ }
      }
      break;
    }
    return a;
  }
  const FOCUSABLE = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,[tabindex],[contenteditable=""],[contenteditable="true"],video[controls],audio[controls],iframe';
  const INTERACTIVE = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="switch"],[role="radio"],[onclick],[tabindex]:not([tabindex="-1"])';
  const disabled = (el) => el.matches(":disabled") || el.getAttribute("aria-disabled") === "true";
  return { px, rgba, cs, parent, all, sel, rectOf, visible, ratio, over, overA, canvasColor, lum, deepActive, FOCUSABLE, INTERACTIVE, disabled };
}

/* contrast over every visible text node (open shadow roots + same-origin iframes).
   Paint model: walk the whole ancestor chain (never stopping early) and composite the text
   pixel and the background pixel through every background layer AND every group opacity, so
   ancestor opacity compounds over opaque children (a 4%-opacity panel is measured as almost
   invisible, not as its inner colors). A background-image with an opaque background-color is
   measured against that solid fallback and counted as textured; one with no solid fallback
   makes only that text unknown. Root canvas follows the used color-scheme. */
function pageContrast(H) {
  const { all, cs, parent, rgba, ratio, overA, canvasColor, visible, sel, px, rectOf } = H;
  const bad = [];
  let checked = 0, skipped = 0, skippedImage = 0, textured = 0, strokeMeasured = 0, worst = null, textBearing = 0;
  const seen = new Set();
  const canvas = canvasColor();
  for (const el of all(true)) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|TITLE|META|LINK|SVG|OPTION)$/i.test(el.tagName)) continue;
    let hasText = false;
    for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim().length > 0) { hasText = true; break; }
    if (!hasText || seen.has(el)) continue;
    seen.add(el);
    if (!visible(el)) continue;
    const r = rectOf(el);
    if (r.width <= 1 && r.height <= 1) continue; // sr-only
    textBearing++;
    if (el.closest("[disabled],[aria-disabled='true']")) { skipped++; continue; }
    const s = cs(el);
    if (s.webkitTextFillColor && rgba(s.webkitTextFillColor)[3] === 0 && rgba(s.color)[3] !== 0 && !(px(s.webkitTextStrokeWidth) > 0)) { skipped++; continue; } // background-clip gradient text
    const fill = rgba(s.webkitTextFillColor || s.color);
    const stroke = rgba(s.webkitTextStrokeColor || "transparent");
    const strokeWidth = px(s.webkitTextStrokeWidth);
    // Transparent-fill text is painted by its outline when a visible text stroke is present.
    // Measure that actual paint; aria-hidden is intentionally not an exclusion from visual QA.
    const strokePaint = fill[3] === 0 && strokeWidth > 0 && stroke[3] > 0;
    const fg0 = strokePaint ? stroke : fill;
    let txt = [fg0[0], fg0[1], fg0[2], fg0[3]];
    let bgp = [0, 0, 0, 0];
    let unknown = false, tex = false;
    for (let p = el; p; p = parent(p)) {
      const ps = cs(p);
      const bc = rgba(ps.backgroundColor);
      const bi = ps.backgroundImage;
      if (bi && bi !== "none") {
        if (bc[3] >= 1) tex = true;          // texture over a solid fallback: measure the fallback
        else if (bgp[3] < 1) unknown = true; // image is the only paint behind the text
      }
      if (bc[3] > 0) { txt = overA(txt, bc); bgp = overA(bgp, bc); }
      const o = parseFloat(ps.opacity);
      if (o < 1) { txt[3] *= o; bgp[3] *= o; } // group opacity applies to everything painted so far
    }
    if (unknown) { skipped++; skippedImage++; continue; }
    if (tex) textured++;
    const base = canvas;
    const fg = overA(txt, base), bg = overA(bgp, base);
    const rt = ratio(fg, bg);
    const size = px(s.fontSize);
    const large = size >= 24 || (size >= 56 / 3 && parseInt(s.fontWeight, 10) >= 700);
    const need = large ? 3 : 4.5;
    const paint = strokePaint ? `text-stroke ${s.webkitTextStrokeWidth}` : "text-fill";
    if (strokePaint) strokeMeasured++;
    checked++;
    if (!worst || rt < worst.exact) worst = { sel: sel(el), ratio: Math.floor(rt * 100) / 100, exact: rt, paint };
    if (rt < need) bad.push({ sel: sel(el), ratio: Math.floor(rt * 100) / 100, need, paint, text: (el.textContent || "").trim().slice(0, 30) });
  }
  if (worst) delete worst.exact;
  return { checked, skipped, skippedImage, textured, textBearing, strokeMeasured, worst, bad: bad.length, sample: bad.slice(0, 5), badSels: bad.slice(0, 300).map((b) => b.sel), canvas: canvas.map((v) => Math.round(v)).join(","), forced: matchMedia("(forced-colors: active)").matches, more: matchMedia("(prefers-contrast: more)").matches };
}

/* horizontal reflow at the current viewport; offenders ignore html/body overflow hacks */
function pageReflow(H) {
  const { all, cs, rectOf, sel, visible } = H;
  const de = document.documentElement;
  const vw = de.clientWidth, sw = de.scrollWidth;
  const offenders = [], clipped = [];
  const clips = (s) => s.overflowX !== "visible";
  for (const el of all(false)) {
    if (el === document.body || el === de) continue;
    const s = cs(el);
    if (s.position === "fixed" || !visible(el)) continue;
    const r = rectOf(el);
    if (r.right > vw + 1) {
      let contained = false;
      for (let p = el.parentElement; p && p !== document.body && p !== de; p = p.parentElement) {
        if (clips(cs(p)) && rectOf(p).right <= vw + 1) { contained = true; break; }
      }
      if (!contained) {
        const t = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 24);
        offenders.push(`${sel(el)} right=${Math.round(r.right)}${t ? ` «${t}»` : ""}`);
      }
    }
    if ((s.overflowX === "hidden" || s.overflowX === "clip") && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 2 && (el.textContent || "").trim()) {
      if (el.children.length === 0 || s.textOverflow !== "ellipsis") clipped.push(`${sel(el)} scrollW=${el.scrollWidth} clientW=${el.clientWidth}`);
    }
  }
  const fixedCover = [];
  for (const el of all(false)) {
    const s = cs(el);
    if ((s.position === "fixed" || s.position === "sticky") && visible(el)) {
      const r = rectOf(el);
      if (r.height / window.innerHeight > 0.4 && r.width / vw > 0.5) fixedCover.push(`${sel(el)} ${Math.round(r.height)}px tall of ${window.innerHeight}px`);
    }
  }
  return { vw, sw, offenders: offenders.slice(0, 5), nOff: offenders.length, clipped: clipped.slice(0, 4), nClip: clipped.length, fixedCover: fixedCover.slice(0, 3) };
}

function pageTapTargets(H) {
  const { all, cs, rectOf, sel, visible, INTERACTIVE, disabled } = H;
  const small = [], medium = [];
  let checked = 0, exempt = 0, min = null;
  for (const el of all(false)) {
    if (!el.matches(INTERACTIVE) || disabled(el) || !visible(el)) continue;
    const s = cs(el);
    let r = rectOf(el);
    if (r.right <= 0 || r.bottom <= 0) continue; // parked off-screen (skip links etc.)
    if (/^(checkbox|radio)$/.test(el.type || "") && el.labels && el.labels[0]) {
      const lr = rectOf(el.labels[0]);
      if (lr.width * lr.height > r.width * r.height) r = lr;
    }
    if (r.width <= 1 && r.height <= 1) continue;
    if (s.display === "inline" && el.tagName === "A") { exempt++; continue; } // inline text link exception
    checked++;
    const m = Math.min(r.width, r.height);
    if (!min || m < min.m) min = { m, sel: sel(el), w: Math.round(r.width), h: Math.round(r.height) };
    if (m < 24) small.push(`${sel(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    else if (m < 44) medium.push(`${sel(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  return { checked, exempt, min, small: small.slice(0, 5), nSmall: small.length, nMedium: medium.length, medium: medium.slice(0, 3) };
}

function pageKeyboardPre(H) {
  const { all, cs, visible, FOCUSABLE, disabled } = H;
  const sig = (el) => { const s = cs(el); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderTopColor, s.backgroundColor, s.color, s.textDecorationLine, s.transform].join("|"); };
  window.__tcBase = new WeakMap();
  window.__tcCounted = new WeakSet();
  window.__tcIds = new WeakMap();
  window.__tcN = 0;
  let n = 0, posTab = 0;
  for (const el of all(true)) {
    if (!el.matches(FOCUSABLE) || disabled(el)) continue;
    const ti = el.getAttribute("tabindex");
    if (ti !== null && parseInt(ti, 10) < 0) continue;
    if (!visible(el)) continue;
    if (ti !== null && parseInt(ti, 10) > 0) posTab++;
    n++;
    window.__tcCounted.add(el);
    window.__tcBase.set(el, sig(el));
  }
  window.__tcSig = sig;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  window.scrollTo(0, 0);
  return { n, posTab };
}

function pageKeyboardStep(H) {
  const { deepActive, cs, rgba, px, sel, rectOf } = H;
  const el = deepActive();
  if (!el || el === document.body || el === document.documentElement) return { body: true };
  let id = window.__tcIds.get(el);
  if (!id) { id = ++window.__tcN; window.__tcIds.set(el, id); (window.__tcEls = window.__tcEls || new Map()).set(id, el); }
  const s = cs(el), r = rectOf(el);
  const proxy = r.width < 2 || r.height < 2 || parseFloat(s.opacity) === 0; // visually-hidden native control: styling lives on a sibling
  const outline = s.outlineStyle !== "none" && px(s.outlineWidth) > 0 && rgba(s.outlineColor)[3] > 0;
  const base = window.__tcBase.get(el);
  const changed = base !== undefined && base !== window.__tcSig(el);
  const shadow = s.boxShadow !== "none" && (!base || !base.includes(s.boxShadow));
  return { id, sel: sel(el), indicator: outline || shadow || changed, proxy };
}

function pageHostPrepare(H, id) {
  // bring a host of native-control stops into view and focus it, so its focus ring can be judged in pixels
  const el = window.__tcEls && window.__tcEls.get(id);
  if (!el) return false;
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  el.focus({ preventScroll: true });
  return true;
}

function pageHostRect(H, id) {
  const el = window.__tcEls && window.__tcEls.get(id);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const x = Math.max(0, r.left), y = Math.max(0, r.top);
  return { x, y, width: Math.max(1, Math.min(r.width, window.innerWidth - x, 800)), height: Math.max(1, Math.min(r.height, window.innerHeight - y, 600)) };
}

function pageResources(H) {
  const { all } = H;
  const links = [], missing = [];
  const seen = new Set();
  for (const a of all(true)) {
    if (a.tagName !== "A" || !a.hasAttribute("href")) continue;
    const raw = a.getAttribute("href").trim();
    if (!raw || /^(mailto:|tel:|javascript:|data:|sms:)/i.test(raw)) continue;
    if (raw.startsWith("#")) {
      let id; try { id = decodeURIComponent(raw.slice(1)); } catch { missing.push(`${raw} (malformed escape)`); continue; }
      if (id && id !== "top" && !document.getElementById(id) && !document.querySelector(`[name="${CSS.escape(id)}"]`)) missing.push(raw);
      continue;
    }
    if (!seen.has(a.href)) { seen.add(a.href); links.push(a.href); }
  }
  const imgs = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc && !i.currentSrc.startsWith("data:")).map((i) => i.currentSrc);
  return { links, missing, brokenImgs: imgs };
}

function pageText(H) {
  const { all } = H;
  const parts = [document.body ? document.body.innerText : ""];
  const attrs = [];
  for (const el of all(true)) {
    if (el.shadowRoot) parts.push(el.shadowRoot.textContent || "");
    if (el.tagName === "IFRAME") { try { parts.push(el.contentDocument.body.innerText); } catch { /* cross-origin */ } }
    for (const a of ["alt", "title", "aria-label", "placeholder"]) { const v = el.getAttribute && el.getAttribute(a); if (v) attrs.push(v); }
  }
  return (parts.join("\n") + "\n" + attrs.join("\n")).slice(0, 1_000_000);
}

function pageColdLoad(H) {
  const de = document.documentElement;
  const text = document.body ? document.body.innerText.trim() : "";
  const imgs = document.images.length;
  return {
    title: document.title, lang: de.getAttribute("lang") || "", viewportMeta: !!document.querySelector('meta[name="viewport"]'),
    h1: document.querySelectorAll("h1").length, textLen: text.length, imgs, readyState: document.readyState,
    landmarks: ["main", "nav", "header", "footer"].filter((t) => document.querySelector(t) || document.querySelector(`[role="${t === "nav" ? "navigation" : t === "header" ? "banner" : t === "footer" ? "contentinfo" : t}"]`)),
  };
}

function pageMotion(H) {
  const anims = (document.getAnimations ? document.getAnimations() : []).filter((a) => a.playState === "running");
  const infinite = anims.filter((a) => { try { return a.effect.getComputedTiming().iterations === Infinity; } catch { return false; } });
  const names = infinite.slice(0, 3).map((a) => a.animationName || a.constructor.name);
  const videos = [...document.querySelectorAll("video")].filter((v) => v.autoplay && !v.paused);
  return { running: anims.length, infinite: infinite.length, names, autoplayVideos: videos.length };
}

function pageThemeProbe(H) {
  const { cs, rgba } = H;
  const eff = () => { for (const el of [document.body, document.documentElement]) { const c = rgba(cs(el).backgroundColor); if (c[3] > 0) return c.map((v) => Math.round(v)).join(","); } return "255,255,255,1"; };
  let mqRules = 0;
  for (const sheet of document.styleSheets) {
    try { for (const r of sheet.cssRules) if (r.media && /prefers-color-scheme/.test(r.media.mediaText)) mqRules++; } catch { /* cross-origin sheet */ }
  }
  return { bg: eff(), fg: rgba(cs(document.body).color).map((v) => Math.round(v)).join(","), mqRules, dataTheme: !!document.querySelector("[data-theme]") || /dark|light/.test(document.documentElement.className) };
}

function pageShadowFrames(H) {
  const { all } = H;
  let shadow = 0, same = 0, cross = 0;
  const crossSrc = [];
  for (const el of all(true)) {
    if (el.shadowRoot) shadow++;
    if (el.tagName === "IFRAME") {
      let ok = false;
      try { ok = !!(el.contentDocument && el.contentDocument.documentElement); } catch { ok = false; }
      if (ok) same++; else { cross++; crossSrc.push(el.src || "(srcdoc/blank)"); }
    }
  }
  return { shadow, same, cross, crossSrc: crossSrc.slice(0, 3) };
}

/* Production-copy hygiene: raw text-node values (NOT innerText, so CSS text-transform never
   manufactures an "INTERNAL"), title and accessible-name attributes. <code>/<pre>/<kbd>/
   <samp>/<var> are allowlisted examples. Matches are returned unredacted to the caller only
   as short snippets; the Node side tokenizes them before logging. */
function pageCopyLeaks(H) {
  const { all, visible } = H;
  const ALLOW = "code,pre,kbd,samp,var,script,style,noscript,template,textarea,[data-tastecheck-allow-dev-copy]";
  const RULES = [
    ["container-path", /(?<![\w.:/~-])\/(?:app|workspaces?|srv|opt|root)\/[\w.@-]+(?:\/[\w.@-]+)*/g],
    ["internal-label", /(?<![\w-])INTERNAL(?![\w-])/g],
    ["todo-fixme", /\b(?:TODO|FIXME|XXX|HACK)\s*:/g],
    ["pending-decision", /\(Default pending decision\.?\)/gi],
    ["object-object", /\[object (?:Object|Promise|HTMLElement|Array)\]/g],
    ["nan", /(?<![\w-])NaN(?![\w-])/g],
    ["undefined", /(?:^\s*undefined\s*$|(?<=[:=$€£#(]\s?)undefined\b|\bundefined(?=\s?(?:%|px|ms|s\b|kb|mb|gb)))/gi],
    ["null-value", /^\s*(?:null|None)\s*$/g],
  ];
  const hits = [];
  const scan = (text, where) => {
    for (const [id, re] of RULES) {
      re.lastIndex = 0;
      const m = re.exec(text);
      if (m) hits.push({ id, where, snippet: m[0].slice(0, 60) });
    }
  };
  let nodes = 0;
  const roots = [document];
  for (const el of all(true)) { if (el.shadowRoot) roots.push(el.shadowRoot); if (el.tagName === "IFRAME") { try { if (el.contentDocument) roots.push(el.contentDocument); } catch { /* cross-origin */ } } }
  for (const root of roots) {
    const walker = (root.ownerDocument || root).createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const v = n.nodeValue;
      if (!v || !v.trim()) continue;
      const pe = n.parentElement;
      if (!pe || pe.closest(ALLOW) || !visible(pe)) continue;
      nodes++;
      scan(v, pe.tagName.toLowerCase());
    }
  }
  scan(document.title || "", "title");
  for (const el of all(true)) {
    if (el.closest && el.closest(ALLOW)) continue;
    for (const a of ["alt", "title", "aria-label", "placeholder"]) { const v = el.getAttribute && el.getAttribute(a); if (v) scan(v, `@${a}`); }
  }
  return { nodes, hits: hits.slice(0, 50), n: hits.length };
}

/* Visible leaf text runs whose rendered line boxes materially overlap another run that is not
   the same element or an ancestor/descendant, and which are both actually on top at the
   overlap (elementFromPoint), i.e. text painted over text. */
function pageTextCollision(H) {
  const { all, cs, rgba, visible, sel } = H;
  const runs = [];
  const vw = document.documentElement.clientWidth, vh = Math.max(document.documentElement.scrollHeight, window.innerHeight);
  for (const el of all(false)) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|TITLE|OPTION|TEXTAREA)$/i.test(el.tagName)) continue;
    if (el.closest("[data-tastecheck-allow-overlap],[aria-hidden='true'] [aria-hidden='true']")) continue;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
      if (!visible(el)) break;
      const s = cs(el);
      if (rgba(s.color)[3] === 0 && !(parseFloat(s.webkitTextStrokeWidth) > 0)) break;
      let o = 1; for (let p = el; p && p.nodeType === 1; p = p.parentElement) o *= parseFloat(cs(p).opacity); if (o < 0.1) break;
      let clipL = -Infinity, clipT = -Infinity, clipR = Infinity, clipB = Infinity;
      for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
        const ps = cs(p);
        const cx = ps.overflowX === "hidden" || ps.overflowX === "clip" || ps.overflowX === "auto" || ps.overflowX === "scroll";
        const cy = ps.overflowY === "hidden" || ps.overflowY === "clip" || ps.overflowY === "auto" || ps.overflowY === "scroll";
        if (cx || cy) {
          const pr = p.getBoundingClientRect();
          if (cx) { clipL = Math.max(clipL, pr.left); clipR = Math.min(clipR, pr.right); }
          if (cy) { clipT = Math.max(clipT, pr.top); clipB = Math.min(clipB, pr.bottom); }
        }
      }
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        const l = Math.max(r.left, clipL), t = Math.max(r.top, clipT), rr = Math.min(r.right, clipR), b = Math.min(r.bottom, clipB);
        if (rr - l < 2 || b - t < 2) continue;
        if (rr < 0 || l > vw || b + window.scrollY < 0 || t + window.scrollY > vh) continue;
        runs.push({ el, r: { l, t, rr, b }, text: n.nodeValue.trim().slice(0, 24) });
        if (runs.length > 4000) break;
      }
    }
  }
  runs.sort((a, b) => a.r.l - b.r.l);
  const hits = [];
  const pairSeen = new Set();
  for (let i = 0; i < runs.length && hits.length < 40; i++) {
    const A = runs[i];
    for (let j = i + 1; j < runs.length && runs[j].r.l < A.r.rr; j++) {
      const B = runs[j];
      if (A.el === B.el || A.el.contains(B.el) || B.el.contains(A.el)) continue;
      const w = Math.min(A.r.rr, B.r.rr) - Math.max(A.r.l, B.r.l);
      const h = Math.min(A.r.b, B.r.b) - Math.max(A.r.t, B.r.t);
      if (w <= 2 || h <= 2) continue;
      const area = w * h;
      const minArea = Math.min((A.r.rr - A.r.l) * (A.r.b - A.r.t), (B.r.rr - B.r.l) * (B.r.b - B.r.t));
      if (area < 0.2 * minArea) continue;
      const cx = Math.max(A.r.l, B.r.l) + w / 2, cy = Math.max(A.r.t, B.r.t) + h / 2;
      if (cy >= 0 && cy <= window.innerHeight && cx >= 0 && cx <= vw) {
        /* Both runs must actually paint at the overlap: walk the hit stack and drop the pair
           when an opaque layer that is not an ancestor of the lower run sits between them
           (text behind an opaque sheet/modal is occluded, not colliding). */
        const stack = document.elementsFromPoint(cx, cy);
        const at = (e) => stack.findIndex((x) => x === e || e.contains(x));
        const ia = at(A.el), ib = at(B.el);
        if (ia < 0 && ib < 0) continue;
        if (ia < 0 || ib < 0) continue; // one run is not hit-testable here (fully covered)
        const [hi, lo] = ia < ib ? [ia, ib] : [ib, ia];
        const lower = ia < ib ? B.el : A.el;
        let occluded = false;
        for (let k = hi + 1; k < lo; k++) {
          const e = stack[k];
          if (e.contains(lower)) continue;
          const es = cs(e);
          if (rgba(es.backgroundColor)[3] >= 0.9 || (es.backgroundImage && es.backgroundImage !== "none")) { occluded = true; break; }
        }
        if (occluded) continue;
      }
      const key = `${sel(A.el)}|${sel(B.el)}`;
      if (pairSeen.has(key)) continue;
      pairSeen.add(key);
      hits.push({ a: sel(A.el), at: A.text, b: sel(B.el), bt: B.text, overlap: Math.round((area / minArea) * 100) });
    }
  }
  return { runs: runs.length, hits };
}

/* Open modal dialogs at the current (mobile) viewport: an actionable close/dismiss control must
   lie inside the visual viewport, or be reachable by vertical scrolling. */
function pageModalEscape(H) {
  const { visible, sel, rectOf, cs } = H;
  const vv = window.visualViewport || { width: window.innerWidth, height: window.innerHeight, offsetLeft: 0, offsetTop: 0 };
  const dialogs = [...document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]')]
    .filter((d, i, arr) => visible(d) && !arr.some((o) => o !== d && o.contains(d)));
  const CLOSE = /\b(close|dismiss|cancel|back|done|exit|skip|no thanks|got it|not now|hide)\b|^[\s✕✖×xX╳⨯]+$|[✕✖×╳⨯]/i;
  const name = (el) => [el.getAttribute("aria-label"), el.getAttribute("title"), el.textContent, el.value].filter(Boolean).join(" ").trim();
  const out = [];
  for (const d of dialogs) {
    const controls = [...d.querySelectorAll('button,a[href],[role="button"],input[type="button"],input[type="submit"],input[type="reset"],[data-dismiss],[data-close]')]
      .filter((c) => !c.matches(":disabled") && visible(c));
    const closers = controls.filter((c) => CLOSE.test(name(c)) || c.matches("[data-dismiss],[data-close]") || (c.closest('form[method="dialog"]') && c.matches("button")));
    const place = (c) => {
      const r = rectOf(c);
      const inX = r.left >= vv.offsetLeft - 1 && r.right <= vv.offsetLeft + vv.width + 1;
      const inY = r.top >= vv.offsetTop - 1 && r.bottom <= vv.offsetTop + vv.height + 1;
      let scrollY = false;
      for (let p = c.parentElement; p; p = p.parentElement) {
        const ps = cs(p);
        if (/(auto|scroll)/.test(ps.overflowY) && p.scrollHeight > p.clientHeight + 1) { scrollY = true; break; }
        if (p === d) { if (cs(d).position !== "fixed" && document.documentElement.scrollHeight > window.innerHeight + 1) scrollY = true; break; }
      }
      return { inView: inX && inY, reachable: inX && (inY || scrollY), r: `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}` };
    };
    const placed = closers.map((c) => ({ sel: sel(c), label: name(c).slice(0, 24), ...place(c) }));
    out.push({ sel: sel(d), closers: placed.length, controls: controls.length, inView: placed.filter((p) => p.inView).length, reachable: placed.filter((p) => p.reachable).length, sample: placed.slice(0, 3) });
  }
  return { vw: Math.round(vv.width), vh: Math.round(vv.height), dialogs: out };
}

/* Floating, non-modal popovers/tooltips/coachmarks that cover a primary chart (svg/canvas) or
   the centre of a primary action control in <main>, without a modal backdrop and without
   being anchored to (described-by / controlling) the thing they cover. */
function pagePopoverOverlap(H) {
  const { all, cs, visible, sel, rectOf } = H;
  if ([...document.querySelectorAll('dialog[open],[aria-modal="true"]')].some((d) => visible(d) && (d.matches(":modal") || d.getAttribute("aria-modal") === "true"))) return { modal: true, floats: 0, hits: [] };
  const FLOATY = /(^|[\s_-])(popover|tooltip|coachmark|coach-mark|tour|onboarding|hint|callout|toast|tip|bubble|flyout)([\s_-]|$)/i;
  const floats = all(false).filter((el) => {
    if (!visible(el)) return false;
    const s = cs(el);
    if (el.matches('[role="tooltip"]') || (el.hasAttribute("popover") && el.matches(":popover-open"))) return true;
    if (s.position !== "absolute" && s.position !== "fixed") return false;
    return FLOATY.test(`${typeof el.className === "string" ? el.className : ""} ${el.id}`) || el.matches('[role="dialog"]:not([aria-modal="true"]),[role="status"][class*="toast"]');
  }).filter((el, i, arr) => !arr.some((o) => o !== el && o.contains(el)));
  const charts = [...document.querySelectorAll("svg,canvas")].filter((c) => { const r = rectOf(c); return visible(c) && r.width >= 120 && r.height >= 80 && !c.parentElement.closest("svg"); });
  const scope = document.querySelector("main,[role='main']") || document.body;
  const actions = [...scope.querySelectorAll('button,a[href],input:not([type="hidden"]),select,textarea,[role="button"]')].filter((c) => visible(c));
  const hits = [];
  const linked = (f, t) => {
    const ids = [f.id].filter(Boolean);
    for (const id of ids) {
      for (const a of document.querySelectorAll(`[aria-describedby~="${CSS.escape(id)}"],[aria-controls~="${CSS.escape(id)}"],[popovertarget="${CSS.escape(id)}"],[aria-details="${CSS.escape(id)}"]`)) if (t === a || t.contains(a)) return true;
    }
    return false;
  };
  for (const f of floats) {
    const fr = rectOf(f);
    for (const t of [...charts, ...actions]) {
      if (f.contains(t) || t.contains(f) || linked(f, t)) continue;
      const r = rectOf(t);
      const w = Math.min(fr.right, r.right) - Math.max(fr.left, r.left), h = Math.min(fr.bottom, r.bottom) - Math.max(fr.top, r.top);
      if (w <= 0 || h <= 0) continue;
      const isChart = t.tagName === "svg" || t.tagName === "CANVAS" || t.tagName === "SVG";
      if (isChart) {
        const frac = (w * h) / (r.width * r.height);
        if (frac >= 0.1) hits.push({ float: sel(f), covers: sel(t), kind: "chart", pct: Math.round(frac * 100) });
      } else {
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        if (cx >= fr.left && cx <= fr.right && cy >= fr.top && cy <= fr.bottom) hits.push({ float: sel(f), covers: sel(t), kind: "action", pct: Math.round(((w * h) / (r.width * r.height)) * 100) });
      }
      if (hits.length >= 20) break;
    }
  }
  return { modal: false, floats: floats.length, charts: charts.length, hits };
}

/* Numeric tick/scale label groups (SVG <text> in a chart, or DOM labels inside an element whose
   class/id/role says axis/tick/scale/ruler/gauge/track/meter): labels on one line must be
   monotonic in position and proportionally (linearly, or log-) spaced. */
function pageAxisTicks(H) {
  const { all, visible, sel, rectOf } = H;
  const AXISY = /(^|[\s_-])(axis|axes|ticks?|scale|ruler|gauge|track|meter|vernier)(?=[\s_-]|$)/i;
  const PANEL = /(^|[\s_-])(panel|sidebar|drawer|menu|list|card|dialog|modal)(?=[\s_-]|$)/i;
  const LAYOUT_TAG = /^(ASIDE|NAV|SECTION|MAIN|UL|OL|TABLE|FORM)$/i;
  const num = (t) => {
    const m = /^\s*([$€£]?\s*)([-+−]?\d{1,3}(?:[,   ]\d{3})+(?:\.\d+)?|[-+−]?\d+(?:\.\d+)?)\s*(%|[a-zA-Z]{0,3}|°)?\s*$/.exec(t);
    if (!m) return null;
    const v = parseFloat(m[2].replace(/[,   ]/g, "").replace("−", "-"));
    return Number.isFinite(v) ? v : null;
  };
  const containerOf = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      // Only containers that SAY they are a scale count; layout panels/lists (e.g. aside.dial-panel
      // holding a vertical model-size list) are skipped unless explicitly marked as an axis/meter.
      if (p.hasAttribute("data-axis") || p.matches('[role="meter"],[role="slider"],[role="progressbar"]')) return p;
      const id = `${typeof p.className === "string" ? p.className : (p.className && p.className.baseVal) || ""} ${p.id} ${p.getAttribute("role") || ""} ${p.getAttribute("aria-label") || ""}`;
      if (LAYOUT_TAG.test(p.tagName) || PANEL.test(id)) continue;
      if (AXISY.test(id)) return p;
    }
    return null;
  };
  const labels = [];
  for (const el of all(false)) {
    if (el.children.length) continue;
    const t = (el.textContent || "").trim();
    if (!t || t.length > 12) continue;
    const v = num(t);
    if (v === null || !visible(el)) continue;
    const c = containerOf(el);
    if (!c) continue;
    const r = rectOf(el);
    labels.push({ el, c, v, t, l: r.left, cx: r.left + r.width / 2, rr: r.right, t0: r.top, cy: r.top + r.height / 2, b: r.bottom });
  }
  // group by outermost axis-like container, then by line (same centre y = horizontal axis; same centre x = vertical axis)
  const byC = new Map();
  for (const L of labels) { let c = L.c; for (let p = c.parentElement; p; p = p.parentElement) if (labels.some((o) => o.c === p)) c = p; (byC.get(c) || byC.set(c, []).get(c)).push(L); }
  const groups = [];
  for (const [c, ls] of byC) {
    for (const axis of ["x", "y"]) {
      const key = axis === "x" ? "cy" : "cx";
      const buckets = [];
      for (const L of ls) { const b = buckets.find((g) => Math.abs(g[0][key] - L[key]) <= 3); if (b) b.push(L); else buckets.push([L]); }
      for (const g of buckets) if (g.length >= 3) groups.push({ c, axis, g });
    }
  }
  const fit = (xs, ys) => {
    const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
    let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
    const b = sxx ? sxy / sxx : 0, a = my - b * mx;
    return Math.max(...xs.map((x, i) => Math.abs(a + b * x - ys[i])));
  };
  const results = [];
  for (const { c, axis, g } of groups) {
    const posKeys = axis === "x" ? ["l", "cx", "rr"] : ["t0", "cy", "b"];
    const sorted = [...g].sort((A, B) => A[posKeys[1]] - B[posKeys[1]]);
    const vals = sorted.map((L) => L.v);
    const inc = vals.every((v, i) => i === 0 || v > vals[i - 1]), dec = vals.every((v, i) => i === 0 || v < vals[i - 1]);
    const span = Math.abs(sorted[sorted.length - 1][posKeys[1]] - sorted[0][posKeys[1]]);
    const res = { container: sel(c), axis, labels: sorted.map((L) => L.t).join(" "), n: sorted.length, span: Math.round(span) };
    if (!inc && !dec) {
      const k = vals.findIndex((v, i) => i > 0 && (vals[1] > vals[0] ? v < vals[i - 1] : v > vals[i - 1]));
      results.push({ ...res, problem: "non-monotonic", detail: k > 0 ? `${sorted[k].t} placed ${axis === "x" ? "right of" : "below"} ${sorted[k - 1].t}` : "values out of order" });
      continue;
    }
    const tol = Math.max(4, span * 0.02);
    const linRes = Math.min(...posKeys.map((k) => fit(vals, sorted.map((L) => L[k]))));
    let logRes = Infinity;
    if (vals.every((v) => v > 0)) logRes = Math.min(...posKeys.map((k) => fit(vals.map(Math.log), sorted.map((L) => L[k]))));
    if (linRes > tol && logRes > tol) results.push({ ...res, problem: "non-proportional", detail: `max ${Math.round(linRes)}px off a linear scale (tolerance ${Math.round(tol)}px)` });
    else results.push({ ...res, problem: null, scale: linRes <= tol ? "linear" : "log" });
  }
  return { groups: results.length, results: results.slice(0, 20) };
}

/* ------------------------------------------------------------------- main */
const page = (fn, ...args) => `(${fn})((${helpers})(), ...${JSON.stringify(args)})`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.target) {
    const usage = [
      "usage: node cdp-qa.mjs <url | file path | file://url> [out-dir] [--json] [--profile <file> | --no-profile] [--no-link-fetch]",
      "  out-dir          where evidence.json, report.html and shot-*.png are published (default: a new temp dir)",
      "  --json           print evidence.json to stdout instead of the summary",
      "  --no-link-fetch  do not GET same-origin links (they are counted as not fetched)",
      "  --profile <file> / --no-profile   taste profile for the templateSlop judgment only",
      "  --               end of options (for targets that start with a dash)",
      "exit: 0 SHIP, 1 HOLD, 2 tool error",
    ].join("\n") + "\n";
    (args.help ? process.stdout : process.stderr).write(usage);
    return args.help ? 0 : 2;
  }
  if (typeof WebSocket === "undefined") {
    throw new ToolError(`cdp-qa requires Node 22+ (global WebSocket); you have ${process.version}. Upgrade Node, or on Node 20.10+/21 run: node --experimental-websocket ${process.argv[1]} ...`);
  }
  const url = toUrl(args.target);
  const tasteProfile = loadTasteProfile(args);
  const found = await findBrowser();
  if (!found) {
    throw new ToolError([
      "no Chrome/Chromium/Edge found. Install one, or point at it with CHROME_PATH, e.g.",
      "  CHROME_PATH=/usr/bin/chromium node cdp-qa.mjs <target>          (macOS/Linux)",
      '  $env:CHROME_PATH="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"   (Windows PowerShell)',
      "(TASTECHECK_CHROME works too; an installed playwright/playwright-core chromium is picked up automatically)",
    ].join("\n"));
  }
  const OUT = args.out ? resolve(args.out) : mkdtempSync(join(tmpdir(), "tastecheck-qa-"));
  mkdirSync(OUT, { recursive: true });
  /* P1-8: a previous run's evidence must never survive a failed run. Remove it first, stage
     every artifact in a private run directory, publish evidence.json last. */
  const RUN_ID = `${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${randomBytes(6).toString("hex")}`;
  for (const stale of ["evidence.json", ".evidence.json.tmp"]) { try { unlinkSync(join(OUT, stale)); } catch { /* absent */ } }
  const STAGE = mkdtempSync(join(OUT, `.run-${RUN_ID}-`));
  const auditPath = new URL("./gate-audit.js", import.meta.url);
  const auditSrc = existsSync(auditPath) ? readFileSync(auditPath, "utf8") : null;

  /* Register every acquired resource for cleanup the moment it exists. */
  let profile = null, egress = null, child = null, cdp = null;
  let cleanupPromise = null;
  const cleanup = () => cleanupPromise || (cleanupPromise = (async () => {
    try { if (cdp) cdp.ws.close(); } catch { /* already closed */ }
    try {
      if (child && !exited(child)) {
        if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", timeout: 5000 });
        else child.kill("SIGKILL");
        await Promise.race([new Promise((r) => child.once("exit", r)), sleep(2000)]);
      }
    } catch { /* best effort */ }
    try { if (egress) await Promise.race([egress.close(), sleep(2000)]); } catch { /* best effort */ }
    try { if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* best effort */ }
    try { rmSync(STAGE, { recursive: true, force: true }); } catch { /* best effort */ }
  })());
  process.on("exit", () => { try { if (child) child.kill("SIGKILL"); if (profile) rmSync(profile, { recursive: true, force: true }); rmSync(STAGE, { recursive: true, force: true }); } catch { /* best effort */ } });
  const die = (sig) => () => { cleanup().finally(() => process.exit(sig === "INT" ? 130 : 2)); };
  process.on("SIGINT", die("INT")); process.on("SIGTERM", die("TERM"));
  const timer = setTimeout(() => {
    process.stderr.write(`cdp-qa: timed out after ${TIMEOUT_MS / 1000}s\n`);
    cleanup().finally(() => process.exit(2));
  }, TIMEOUT_MS);

  try {
    profile = mkdtempSync(join(tmpdir(), "tastecheck-profile-"));
    egress = await startEgressProxy();
    const startBrowser = () => launch(found.path, profile, /^https?:/i.test(url) ? proxyBypassEntry(url) : null, egress.port);
    child = startBrowser();
    cdp = await connect(profile, child).catch((e) => {
      /* userns-restricted hosts (Ubuntu 24.04 AppArmor) abort sandboxed starts before any
         port appears; retry exactly once with --no-sandbox and record it in the evidence. */
      if (!sandboxOff && exited(child) && isSandboxFatal(child)) {
        sandboxRetry = true;
        sandboxOff = true;
        try { child.kill("SIGKILL"); } catch { /* gone */ }
        child = startBrowser();
        return connect(profile, child);
      }
      throw e;
    });
    const { send, on, waitForEvent, evaluate } = cdp;
    const browserVersion = await send("Browser.getVersion").then((v) => v.product).catch(() => "unknown");

    /* ---- event capture (bounded, with loss markers) */
    const CAP = 200;
    const cold = { console: [], exceptions: [], dropped: 0 };
    const pushCapped = (arr, v) => { if (arr.length < CAP) arr.push(v); else cold.dropped++; };
    let coldOpen = true;
    const net = new Map(); // requestId -> {url, status}
    const bad = [];
    let badDropped = 0;
    const pushBad = (v) => { if (bad.length < 500) bad.push(v); else badDropped++; };
    on("Runtime.consoleAPICalled", (p) => { if (coldOpen && (p.type === "error" || p.type === "warning")) pushCapped(cold.console, { level: p.type === "error" ? "error" : "warn", text: clean((p.args || []).map((a) => a.value ?? a.description ?? "").join(" "), 140) }); });
    on("Runtime.exceptionThrown", (p) => { if (coldOpen) pushCapped(cold.exceptions, clean((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text, 140)); });
    on("Log.entryAdded", (p) => { const e = p.entry; if (coldOpen && e.source !== "network" && (e.level === "error" || e.level === "warning")) pushCapped(cold.console, { level: e.level === "error" ? "error" : "warn", text: clean(e.text, 140) }); });
    on("Network.requestWillBeSent", (p) => { if (net.size < 5000) net.set(p.requestId, { url: p.request.url, status: null }); });
    on("Network.responseReceived", (p) => { const r = net.get(p.requestId) || { url: p.response.url }; r.status = p.response.status; if (net.size < 5000) net.set(p.requestId, r); if (p.response.status >= 400) pushBad(`${p.response.status} ${redactUrl(p.response.url)}`); });
    on("Network.loadingFailed", (p) => {
      const r = net.get(p.requestId);
      if (!r || /^(data|blob|chrome-extension):/.test(r.url) || p.errorText === "net::ERR_ABORTED" || p.canceled) return;
      pushBad(`${p.errorText} ${redactUrl(r.url)}`);
    });
    const dialogErrors = [];
    on("Page.javascriptDialogOpening", () => { send("Page.handleJavaScriptDialog", { accept: false }).catch((e) => dialogErrors.push(e.message)); });
    const lifecycle = [];
    on("Page.lifecycleEvent", (p) => { if (lifecycle.length < 500) lifecycle.push(p); });

    const media = { scheme: "light", motion: "no-preference", extra: [] };
    const applyMedia = () => send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: media.scheme }, { name: "prefers-reduced-motion", value: media.motion }, ...media.extra] });
    const setMedia = (scheme = "light", motion = "no-preference", extra = []) => { Object.assign(media, { scheme, motion, extra }); return applyMedia(); };
    const viewport = (w, h, dsf = 1) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dsf, mobile: false });
    const settle = (ms = 350) => evaluate(`new Promise((r) => { const t = setTimeout(r, ${ms}); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, ${Math.min(ms, 150)}); })); })`).catch(() => sleep(ms));

    await Promise.all(["Page.enable", "Runtime.enable", "Network.enable", "Log.enable"].map((m) => send(m)));
    await send("Page.setLifecycleEventsEnabled", { enabled: true });
    /* The audited page is untrusted: fail any request to loopback, link-local or private
       addresses, except the single origin being served (see request-guard.mjs). Redirect
       hops are paused and judged again. Enabled before navigation so nothing slips past. */
    const servedOrigin = /^https?:/i.test(url) ? new URL(url).origin : null;
    const fetchErrors = [];
    on("Fetch.requestPaused", (p) => {
      const act = isBlockedRequest(p.request.url, servedOrigin)
        ? send("Fetch.failRequest", { requestId: p.requestId, errorReason: "AccessDenied" })
        : send("Fetch.continueRequest", { requestId: p.requestId });
      act.catch((e) => { if (!/Invalid InterceptionId|Invalid state/i.test(e.message) && fetchErrors.length < 20) fetchErrors.push(e.message); });
    });
    await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }); // fail closed: throws (tool error) when the policy cannot be installed
    /* The egress proxy is what actually stops WebSocket handshakes (CDP Fetch never pauses them
       and Network.setBlockedURLs ignores them). This listener is the audit trail: a refused
       ws(s):// attempt fails the resources probe and forces HOLD, so it is never a quiet SHIP. */
    on("Network.webSocketCreated", (p) => {
      if (isBlockedRequest(p.url, servedOrigin)) pushBad(`blocked WebSocket ${redactUrl(p.url)}`);
    });
    await send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
    await setMedia("light", "no-preference");
    await viewport(1440, 900);

    /* ---- cold load: bound to the main frame's loader (P0-2) */
    const incomplete = [];
    const tree = await send("Page.getFrameTree");
    const mainFrameId = tree.frameTree.frame.id;
    const nav = await send("Page.navigate", { url });
    if (nav.errorText) throw new ToolError(`could not load ${redactText(redactUrl(url))}: ${nav.errorText}`);
    const isLoad = (p) => p.name === "load" && p.frameId === (nav.frameId || mainFrameId) && (!nav.loaderId || p.loaderId === nav.loaderId);
    let navOk = lifecycle.some(isLoad);
    if (!navOk) navOk = (await waitForEvent("Page.lifecycleEvent", NAV_TIMEOUT_MS, isLoad)).observed;
    let navNote = navOk ? "main-frame load observed for the navigation's loader" : `main-frame load event not observed within ${NAV_TIMEOUT_MS / 1000}s`;
    if (!navOk) incomplete.push(`incomplete capture: ${navNote}`);
    // readiness: fonts settled and two animation frames, bounded; then a short settle for late scripts
    const ready = await evaluate(`Promise.race([(document.fonts ? document.fonts.ready : Promise.resolve()).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))), new Promise((r) => setTimeout(() => r(false), 5000))])`).catch(() => false);
    if (!ready) navNote += "; fonts/frames not settled within 5s";
    await sleep(900); // settle: late scripts and lazy content that renders without input
    const finalTree = await send("Page.getFrameTree").catch(() => null);
    const finalUrl = finalTree ? finalTree.frameTree.frame.url + (finalTree.frameTree.frame.urlFragment || "") : null;
    const coldInfo = await evaluate(page(pageColdLoad));
    const gate = auditSrc ? await evaluate(`${auditSrc}\n;JSON.parse(JSON.stringify(window.__gateAudit || null))`).catch((e) => ({ error: e.message })) : null;
    coldOpen = false;

    /* ---- probe runner: never silently skip */
    const probes = {};
    const run = async (name, fn) => {
      try {
        const r = await fn();
        probes[name] = r && typeof r === "object" ? { ...r, evidence: redactText(r.evidence) } : { status: "not_run", evidence: "probe returned no result" };
      } catch (e) { probes[name] = { status: "not_run", evidence: `probe error: ${clean(e.message, 200)}` }; }
    };

    await run("coldLoad", async () => {
      if (!navOk) return { status: "not_run", evidence: `navigation incomplete: ${navNote}` };
      const issues = [], warns = [];
      if (coldInfo.textLen < 1) issues.push("body has no visible text (blank page)");
      if (!coldInfo.title) warns.push("no <title>");
      if (!coldInfo.lang) warns.push("no html lang");
      if (!coldInfo.viewportMeta) warns.push("no viewport meta");
      if (coldInfo.h1 === 0) warns.push("no <h1>");
      let gateNote = "gate-audit.js missing";
      if (gate && gate.fails) {
        gateNote = `gate-audit cold-load: ${gate.fails.length} fail`;
        // dev-copy leaks and broken images are judged by the leaks / resources probes
        issues.push(...gate.fails.filter((f) => !/^(dev copy leak|broken image)/.test(f)).map((f) => trunc(f, 100)).slice(0, 4));
        const coldWarns = (gate.warns || []).filter((w) => /opacity 0|skeleton/.test(w));
        warns.push(...coldWarns.map((w) => trunc(w, 100)).slice(0, 2));
      } else if (gate && gate.error) gateNote = `gate-audit error: ${trunc(gate.error, 80)}`;
      if (coldInfo.readyState !== "complete") warns.push(`document.readyState was "${coldInfo.readyState}" after load`);
      const base = `title "${trunc(coldInfo.title, 40)}", ${coldInfo.textLen} chars of text, h1×${coldInfo.h1}; ${navNote}`;
      if (issues.length) return { status: "fail", evidence: `${issues.join("; ")} (${base})` };
      if (warns.length) return { status: "warn", evidence: `${warns.join("; ")} (${base})` };
      return { status: "pass", evidence: `${base}; ${gateNote}` };
    });

    await run("consoleCold", async () => {
      if (!navOk) return { status: "not_run", evidence: `navigation incomplete: ${navNote}` };
      const errs = [...cold.exceptions.map((t) => `exception: ${t}`), ...cold.console.filter((c) => c.level === "error").map((c) => `error: ${c.text}`)];
      const warns = cold.console.filter((c) => c.level === "warn").map((c) => `warn: ${c.text}`);
      const lost = cold.dropped ? ` (+${cold.dropped} more not recorded)` : "";
      if (errs.length) return { status: "fail", evidence: `${errs.length} error(s) on cold load${lost}: ${errs.slice(0, 3).join(" | ")}` };
      if (warns.length) return { status: "warn", evidence: `${warns.length} warning(s) on cold load: ${warns.slice(0, 3).join(" | ")}` };
      return { status: "pass", evidence: "0 console errors/warnings and 0 uncaught exceptions on cold load" };
    });

    let profileBlock = null;
    await run("templateSlop", async () => {
      if (!gate) return { status: "not_run", evidence: "assets/gate-audit.js not found next to cdp-qa.mjs" };
      if (gate.error) return { status: "not_run", evidence: `gate-audit.js failed to run: ${trunc(gate.error, 120)}` };
      const tells = (gate.warns || []).filter((w) => !/opacity 0|skeleton/.test(w));
      if (tasteProfile) {
        profileBlock = { path: redactText(tasteProfile.path), applied: [], ignored_objective: true };
        const counted = [], accepted = [], rejected = [];
        for (const w of tells) {
          const id = tellId(w);
          const hits = id ? tasteProfile.entries.filter((e) => e.tell === id && scopeMatches(e.scope, url)) : [];
          const d = hits.find((e) => e.decision === "reject") || hits[0];
          if (d && d.decision === "reject") { rejected.push(w); profileBlock.applied.push({ tell: id, decision: "reject", reason: d.reason || "" }); }
          else if (d) { accepted.push(`${trunc(w, 70)} [accepted by your taste profile: ${d.reason || "no reason given"}]`); profileBlock.applied.push({ tell: id, decision: "accept", reason: d.reason || "" }); }
          else counted.push(w);
        }
        if (rejected.length) return { status: "fail", evidence: `${rejected.length} tell(s) you asked to treat strictly: ${rejected.slice(0, 3).map((w) => trunc(w, 90)).join(" | ")}${counted.length ? `; plus ${counted.length} other tell(s)` : ""}` };
        if (accepted.length) {
          const note = `accepted by your taste profile, not counted: ${accepted.join(" | ")}`;
          if (counted.length) return { status: "warn", evidence: `${counted.length} template tell(s): ${counted.slice(0, 3).map((w) => trunc(w, 90)).join(" | ")}; ${note}` };
          return { status: "pass", evidence: `no uncounted template tells; ${note}` };
        }
      }
      const craft = Array.isArray(gate.craft) ? gate.craft : [];
      const craftNote = craft.length ? `; craft: ${craft.slice(0, 2).map((c) => trunc(c, 90)).join(" | ")}${craft.length > 2 ? ` (+${craft.length - 2})` : ""}` : "";
      if (tells.length) return { status: "warn", evidence: `${tells.length} template tell(s): ${tells.slice(0, 3).map((w) => trunc(w, 90)).join(" | ")}${craftNote}` };
      if (craft.length) return { status: "warn", evidence: `no template tells; ${craft.length} craft finding(s)${craftNote}` };
      return { status: "pass", evidence: `gate-audit verdict ${gate.verdict}; no uniform card grids, stat bands, pill CTAs, default faces, indigo gradient, untabular figures, sparse cards or non-concentric radii` };
    });

    /* ---- Gyro deterministic geometry probes (cold, before keyboard moves focus/scroll) */
    const geo = { collision: [], popover: [], axis: [], modal: [] };
    const collectGeo = async (label) => {
      geo.collision.push({ label, r: await evaluate(page(pageTextCollision)) });
      geo.popover.push({ label, r: await evaluate(page(pagePopoverOverlap)) });
      geo.axis.push({ label, r: await evaluate(page(pageAxisTicks)) });
    };
    const geoErrors = [];
    await collectGeo("1440px").catch((e) => geoErrors.push(`1440px: ${e.message}`));

    /* ---- narrow viewports: reflow, zoom, taps, modal escape, geometry at 390 */
    const reflowProbe = (label) => async () => {
      const r = await evaluate(page(pageReflow));
      const dims = `${label}: scrollWidth ${r.sw} vs clientWidth ${r.vw}`;
      if (r.sw > r.vw + 1 || r.nOff > 0) return { status: "fail", evidence: `horizontal overflow — ${dims}; ${r.nOff} element(s) past the right edge: ${r.offenders.slice(0, 3).join(", ")}` };
      const warns = [];
      if (r.nClip) warns.push(`${r.nClip} clipped text container(s): ${r.clipped.slice(0, 2).join(", ")}`);
      if (r.fixedCover.length) warns.push(`fixed/sticky element covers much of the viewport: ${r.fixedCover.join(", ")}`);
      if (warns.length) return { status: "warn", evidence: `${warns.join("; ")} (${dims})` };
      return { status: "pass", evidence: `no horizontal scroll or clipping — ${dims}` };
    };
    await viewport(320, 900);
    await settle(350);
    await run("reflow320", reflowProbe("320px"));
    geo.modal.push({ label: "320px", r: await evaluate(page(pageModalEscape)).catch((e) => ({ error: e.message })) });
    await viewport(320, 256, 4); // 1280x1024 at 400% zoom == 320x256 CSS px
    await settle(350);
    await run("zoom400", reflowProbe("400% zoom (320x256 CSS px)"));

    await viewport(390, 844);
    await settle(350);
    await run("tapTargets", async () => {
      const r = await evaluate(page(pageTapTargets));
      if (r.checked === 0) return { status: "n/a", evidence: `no standalone interactive elements (${r.exempt} inline text links exempt)` };
      const m = r.min ? `smallest ${r.min.w}x${r.min.h} ${r.min.sel}` : "";
      if (r.nSmall) return { status: "fail", evidence: `${r.nSmall}/${r.checked} target(s) under 24x24 CSS px: ${r.small.slice(0, 3).join(", ")}` };
      if (r.nMedium) return { status: "warn", evidence: `${r.nMedium}/${r.checked} target(s) under the 44px recommendation (all ≥24px): ${r.medium.join(", ")}` };
      return { status: "pass", evidence: `${r.checked} targets all ≥44px; ${m}` };
    });
    geo.modal.push({ label: "390px", r: await evaluate(page(pageModalEscape)).catch((e) => ({ error: e.message })) });
    await collectGeo("390px").catch((e) => geoErrors.push(`390px: ${e.message}`));

    await run("modalEscape", async () => {
      const errs = geo.modal.filter((m) => m.r.error);
      if (errs.length) return { status: "not_run", evidence: `modal probe error: ${errs.map((m) => `${m.label} ${clean(m.r.error, 80)}`).join("; ")}` };
      const all = geo.modal.flatMap((m) => m.r.dialogs.map((d) => ({ ...d, label: m.label })));
      if (!all.length) return { status: "n/a", evidence: "no open dialog / [role=dialog] / [aria-modal=true] at 320px or 390px" };
      const trapped = all.filter((d) => d.closers > 0 && d.reachable === 0);
      const unlabeled = all.filter((d) => d.closers === 0);
      if (trapped.length) return { status: "fail", evidence: `mobile modal escape off-screen: ${trapped.slice(0, 3).map((d) => `${d.sel} at ${d.label}: ${d.closers} close control(s), none inside the ${d.label} visual viewport (${d.sample.map((c) => `«${c.label}» @${c.r}`).join(", ")})`).join("; ")}` };
      if (unlabeled.length) return { status: "warn", evidence: `${unlabeled.length} open dialog(s) with no labeled close/dismiss control (Escape only?): ${[...new Set(unlabeled.map((d) => `${d.sel} at ${d.label}`))].slice(0, 3).join(", ")}` };
      return { status: "pass", evidence: `${all.length} open dialog check(s) at 320/390px: every dialog has a close control inside the visual viewport or reachable by scrolling` };
    });

    /* ---- back to desktop: keyboard (mutates focus/scroll, so after geometry) */
    await viewport(1440, 900);
    await settle(250);
    await run("keyboard", async () => {
      const pre = await evaluate(page(pageKeyboardPre));
      if (pre.n === 0) return { status: "n/a", evidence: "no focusable elements on the page" };
      /* A native control (video, audio, date pickers…) and any closed shadow component keeps
         several Tab stops inside a shadow tree the page cannot read: document.activeElement
         stays the host for all of them. The accessibility tree still names the node that really
         has focus, so a run on one host is only asked about when the host repeats — never on
         pages where focus moves normally. If the tree cannot be read, the host id stands and a
         long run still reads as a trap (fail closed). */
      let axOn = false;
      const innerStop = async () => {
        try {
          if (!axOn) { await send("Accessibility.enable"); axOn = true; }
          const { nodes } = await send("Accessibility.getFullAXTree");
          /* pre-order traversal: among the nodes marked focused the last one is the deepest, i.e. the
             node that really has focus (its focused ancestors, up to the RootWebArea, come first) */
          const focused = (nodes || []).filter((nd) => Array.isArray(nd.properties) && nd.properties.some((p) => p.name === "focused" && p.value && p.value.value === true)).pop();
          if (!focused || focused.role && focused.role.value === "RootWebArea") return null;
          const role = focused.role && focused.role.value ? focused.role.value : "control";
          const name = focused.name && focused.name.value ? ` "${trunc(focused.name.value, 40)}"` : "";
          return { key: `${role}/${focused.backendDOMNodeId}`, label: `(${role}${name})` };
        } catch { return null; }
      };
      const steps = [];
      let endedNaturally = false;
      const innerKeys = () => new Set(steps.filter((s) => s.inner).map((s) => s.inner.key)).size;
      for (let i = 0; i < Math.min(pre.n + 5 + innerKeys(), TAB_CAP); i++) { // every distinct stop inside a native control grants one more press
        await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        const st = await evaluate(page(pageKeyboardStep));
        const prev = steps[steps.length - 1];
        if (!st.body && prev && !prev.body && prev.id === st.id) st.inner = await innerStop();
        steps.push(st);
        if (st.body && i > 0) { endedNaturally = true; break; } // focus left the document: natural end of the tab cycle
      }
      if (axOn) await send("Accessibility.disable").catch(() => {});
      const hits = steps.filter((s) => !s.body);
      /* The focus ring of a stop inside a native control is drawn in the control's own shadow
         tree, out of reach of computed style, so the host's own style never changes. Judge it in
         pixels instead: the host is captured focused, then blurred twice. Two different blurred
         frames mean the host animates (a playing video) and a ring cannot be told from motion;
         the same frame focused and blurred means no ring is drawn at all. */
      const rings = {};
      const clipShot = async (r) => (await send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 1 } })).data;
      for (const id of new Set(hits.filter((s) => s.inner).map((s) => s.id))) {
        try {
          if (!(await evaluate(page(pageHostPrepare, id)))) continue;
          await sleep(400);
          // host.focus() lands on the host itself, where no control draws a ring yet: one Tab moves to its first inner stop
          await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
          await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
          if (!(await evaluate(page((H, id) => document.activeElement === (window.__tcEls && window.__tcEls.get(id)), id)))) { rings[id] = "left"; continue; }
          await sleep(500);
          const r = await evaluate(page(pageHostRect, id));
          if (!r) continue;
          const focused = await clipShot(r);
          await evaluate("(document.activeElement && document.activeElement.blur && document.activeElement.blur(), true)").catch(() => {});
          await sleep(1500); // native controls fade out after focus leaves them: let the fade finish (settle() returns early)
          const a = await clipShot(r);
          await sleep(500);
          const b = await clipShot(r);
          rings[id] = a !== b ? "animates" : focused !== a ? "seen" : "missing";
        } catch { rings[id] = "unreadable"; }
      }
      await evaluate("(document.activeElement && document.activeElement.blur && document.activeElement.blur(), window.scrollTo(0, 0), true)").catch(() => {});
      const ids = new Set(hits.map((s) => s.id)); // page-level elements reached (a native control is one of them)
      const innerIds = new Set(hits.filter((s) => s.inner).map((s) => s.id));
      // an element whose Tab stops live in a closed shadow tree is not in the page-level focusable count
      const known = await evaluate(page((H, list) => list.filter((id) => { const el = window.__tcEls && window.__tcEls.get(id); return el && window.__tcCounted && window.__tcCounted.has(el); }), [...ids])).catch(() => [...ids]);
      const reached = known.length, extra = ids.size - reached;
      const stop = (s) => (s.inner ? `${s.id}:${s.inner.key}` : String(s.id)); // one key per real Tab stop
      let run1 = 1, maxRun = 1;
      for (let i = 1; i < hits.length; i++) { run1 = stop(hits[i]) === stop(hits[i - 1]) ? run1 + 1 : 1; maxRun = Math.max(maxRun, run1); }
      const innerStops = hits.filter((s) => s.inner);
      const innerHosts = [...new Set(innerStops.map((s) => s.sel))];
      const unchecked = innerHosts.filter((sel) => { const id = innerStops.find((s) => s.sel === sel).id; return rings[id] !== "seen" && rings[id] !== "missing"; });
      const ringless = innerHosts.filter((sel) => rings[innerStops.find((s) => s.sel === sel).id] === "missing").map((sel) => `${sel} (its inner stops draw no ring)`);
      const noRing = [...new Set([...hits.filter((s) => !s.indicator && !s.proxy && !innerIds.has(s.id)).map((s) => s.sel), ...ringless])];
      /* Budget spent without focus ever leaving the page means Tab is cycling somewhere. A walk that
         can leave reaches the document again within n + 5 + inner stops, at any page size, and even
         when every page focusable was touched once on the way: a cage may let focus land and pull it
         back. (The old rule kept a size gate and an older run-length rule; a control cycling among
         distinct inner stops defeated both.) */
      const budgetSpent = !endedNaturally && steps.length < TAB_CAP;
      const trap = budgetSpent || maxRun >= 4 || (pre.n >= 6 && hits.length >= pre.n && reached < pre.n / 2);
      const order = hits.slice(0, 6).map((s) => s.sel + (s.inner ? ` ${s.inner.label}` : "")).join(" → ");
      const capNote = !endedNaturally && steps.length >= TAB_CAP ? `; Tab cap ${TAB_CAP} reached before focus left the page (coverage partial)` : "";
      const innerNote = innerStops.length ? ` (${innerStops.length} of them inside ${trunc(innerHosts.join(", "), 80)}, controls the page script cannot see)` : "";
      const extraNote = extra > 0 ? ` (+${extra} element${extra > 1 ? "s" : ""} whose Tab stops live in a tree the page cannot see)` : "";
      const stats = `${reached}/${pre.n} focusables reached${extraNote} in ${steps.length} Tab presses${innerNote}${capNote}; order: ${trunc(order, 100)}`;
      if (trap) return { status: "fail", evidence: `keyboard trap: focus stuck/cycling in ${reached} of ${pre.n} focusables (${stats})` };
      if (hits.length === 0) return { status: "fail", evidence: `Tab never moved focus to any of ${pre.n} focusable elements` };
      if (noRing.length) return { status: "fail", evidence: `no visible focus indicator on ${noRing.length}: ${noRing.slice(0, 3).join(", ")} (${stats})` };
      const warns = [];
      if (pre.posTab) warns.push(`${pre.posTab} element(s) with tabindex>0 override natural order`);
      if (unchecked.length) warns.push(`focus ring on the stops inside ${trunc(unchecked.join(", "), 80)} not pixel-checked (host animates or could not be captured)`);
      if (capNote) warns.push(`Tab cap ${TAB_CAP} reached`);
      if (pre.n - reached > 2) warns.push(`${pre.n - reached} focusable(s) not reached by Tab (cross-origin iframe or hidden?)`);
      if (warns.length) return { status: "warn", evidence: `${warns.join("; ")} (${stats})` };
      return { status: "pass", evidence: stats };
    });

    await run("textCollision", async () => {
      if (!geo.collision.length) return { status: "not_run", evidence: `collision probe error: ${geoErrors.join("; ")}` };
      const runs = geo.collision.reduce((a, c) => a + c.r.runs, 0);
      if (!runs) return { status: "n/a", evidence: "no visible text runs to compare" };
      const hits = geo.collision.flatMap((c) => c.r.hits.map((h) => ({ ...h, label: c.label })));
      if (hits.length) return { status: "fail", evidence: `${hits.length} text-on-text collision(s): ${hits.slice(0, 3).map((h) => `«${h.at}» ${h.a} overlaps «${h.bt}» ${h.b} by ${h.overlap}% at ${h.label}`).join("; ")}` };
      return { status: "pass", evidence: `${runs} text line boxes at ${geo.collision.map((c) => c.label).join(" + ")}: no text painted over other text` };
    });

    await run("popoverOverlap", async () => {
      if (!geo.popover.length) return { status: "not_run", evidence: `popover probe error: ${geoErrors.join("; ")}` };
      if (geo.popover.every((p) => p.r.modal)) return { status: "n/a", evidence: "a modal dialog is open; covering content is its job" };
      const floats = Math.max(...geo.popover.map((p) => p.r.floats));
      if (!floats) return { status: "n/a", evidence: "no visible floating popover/tooltip/coachmark on load" };
      const hits = geo.popover.flatMap((p) => p.r.hits.map((h) => ({ ...h, label: p.label })));
      if (hits.length) return { status: "fail", evidence: `detached overlay covers primary content: ${hits.slice(0, 3).map((h) => `${h.float} covers ${h.kind} ${h.covers} (${h.pct}%) at ${h.label}`).join("; ")}` };
      return { status: "pass", evidence: `${floats} floating overlay(s): none covers a primary chart or the centre of a main action control` };
    });

    await run("axisTicks", async () => {
      if (!geo.axis.length) return { status: "not_run", evidence: `axis probe error: ${geoErrors.join("; ")}` };
      const groups = geo.axis.flatMap((a) => a.r.results.map((g) => ({ ...g, label: a.label })));
      if (!groups.length) return { status: "n/a", evidence: "no labeled numeric axis/tick/scale groups (≥3 numeric labels in an axis/tick/scale/gauge/track container)" };
      const badG = groups.filter((g) => g.problem);
      if (badG.length) return { status: "fail", evidence: `${badG.length} axis label group(s) not proportional: ${badG.slice(0, 3).map((g) => `${g.container} [${trunc(g.labels, 40)}] ${g.problem}: ${g.detail} at ${g.label}`).join("; ")}` };
      return { status: "pass", evidence: `${groups.length} axis label group(s) monotonic and proportionally spaced (${[...new Set(groups.map((g) => g.scale))].join("/")})` };
    });

    /* ---- contrast + themes + motion at desktop */
    const contrastLine = (r) => `${r.checked} text pairs measured of ${r.textBearing} visible text elements${r.skipped ? `; ${r.skipped} unknown (image/gradient-only background, disabled, gradient text)` : ""}${r.textured ? `; ${r.textured} over a texture with a solid fallback` : ""}; canvas ${r.canvas}`;
    await run("contrast", async () => {
      const r = await evaluate(page(pageContrast));
      if (r.checked === 0) return { status: r.textBearing ? "not_run" : "n/a", evidence: r.textBearing ? `0 measurable text pairs on a page with ${r.textBearing} visible text elements (${r.skipped} unknown): coverage cannot support an AA claim` : "no visible text" };
      const w = r.worst ? `worst ${r.worst.ratio}:1 at ${r.worst.sel}` : "";
      if (r.bad) return { status: "fail", evidence: `${r.bad}/${r.checked} text pair(s) below WCAG AA: ${r.sample.slice(0, 3).map((s) => `${s.sel} ${s.ratio}:1 (needs ${s.need}${s.paint === "text-fill" ? "" : `; ${s.paint}`}) «${s.text}»`).join(", ")} (${contrastLine(r)})` };
      if (r.skipped > r.checked) return { status: "not_run", evidence: `measured coverage too low for an AA claim: ${contrastLine(r)}` };
      return { status: "pass", evidence: `${r.checked} text pairs ≥ AA; ${w}${r.strokeMeasured ? `; ${r.strokeMeasured} transparent-fill text stroke(s) measured` : ""}; ${contrastLine(r)}` };
    });

    let lightTheme = null, darkTheme = null, darkContrast = null, dataThemeRun = null;
    const themeErrors = [];
    try {
      lightTheme = await evaluate(page(pageThemeProbe));
      await setMedia("dark");
      await settle(350);
      darkTheme = await evaluate(page(pageThemeProbe));
      darkContrast = await evaluate(page(pageContrast));
    } catch (e) { themeErrors.push(e.message); } finally { await setMedia("light").catch(() => {}); await settle(200); }
    if (lightTheme && lightTheme.dataTheme) {
      try {
        dataThemeRun = await evaluate(`(() => { const de = document.documentElement; const prev = de.getAttribute("data-theme"); const cur = prev || (/(^|\\s)dark(\\s|$)/.test(de.className) ? "dark" : "light"); const next = cur === "dark" ? "light" : "dark"; window.__tcPrevTheme = prev; de.setAttribute("data-theme", next); de.classList.toggle("dark", next === "dark"); de.classList.toggle("light", next === "light"); window.__tcPrevClass = cur; return next; })()`);
        await settle(250);
        const toggled = await evaluate(page(pageThemeProbe));
        const c = await evaluate(page(pageContrast));
        dataThemeRun = { to: dataThemeRun, changed: toggled.bg !== lightTheme.bg || toggled.fg !== lightTheme.fg, contrast: c };
      } catch (e) { themeErrors.push(e.message); }
      await evaluate(`(() => { const de = document.documentElement; if (window.__tcPrevTheme === null) de.removeAttribute("data-theme"); else de.setAttribute("data-theme", window.__tcPrevTheme); de.classList.toggle("dark", window.__tcPrevClass === "dark"); de.classList.toggle("light", window.__tcPrevClass === "light"); return true; })()`).catch(() => {});
      await settle(200);
    }
    await run("themeVariants", async () => {
      if (!lightTheme || !darkTheme || !darkContrast) return { status: "not_run", evidence: `theme probe error: ${clean(themeErrors.join("; "), 160)}` };
      const themed = lightTheme.bg !== darkTheme.bg || lightTheme.fg !== darkTheme.fg;
      const w = darkContrast.worst ? `worst ${darkContrast.worst.ratio}:1 at ${darkContrast.worst.sel}` : "no measurable text";
      // Component-level dark contrast is measured whether or not body colors change.
      if (darkContrast.bad) return { status: "fail", evidence: `prefers-color-scheme: dark${themed ? "" : " (body unchanged; component-level)"}: ${darkContrast.bad}/${darkContrast.checked} text pair(s) below AA: ${darkContrast.sample.slice(0, 3).map((s) => `${s.sel} ${s.ratio}:1 «${s.text}»`).join(", ")}` };
      if (dataThemeRun && dataThemeRun.contrast.bad) return { status: "fail", evidence: `[data-theme="${dataThemeRun.to}"] toggle: ${dataThemeRun.contrast.bad}/${dataThemeRun.contrast.checked} text pair(s) below AA: ${dataThemeRun.contrast.sample.slice(0, 3).map((s) => `${s.sel} ${s.ratio}:1`).join(", ")}` };
      if (themed && darkContrast.checked === 0) return { status: "not_run", evidence: `dark variant (bg ${lightTheme.bg} → ${darkTheme.bg}) has 0 measurable text pairs (${darkContrast.skipped} unknown)` };
      const dt = dataThemeRun ? `; [data-theme="${dataThemeRun.to}"] toggle ${dataThemeRun.changed ? "changed colors" : "changed nothing"}, ${dataThemeRun.contrast.checked} pairs ≥ AA` : "";
      if (themed) return { status: "pass", evidence: `dark variant (bg ${lightTheme.bg} → ${darkTheme.bg}): ${darkContrast.checked} text pairs ≥ AA; ${w}${dt}` };
      if (dataThemeRun && dataThemeRun.changed) return { status: "pass", evidence: `class/[data-theme] theming exercised${dt}` };
      if (lightTheme.mqRules > 0) return { status: "pass", evidence: `${lightTheme.mqRules} prefers-color-scheme rule(s); body colors unchanged in dark, component-level dark contrast measured: ${darkContrast.checked} pairs ≥ AA; ${w}${dt}` };
      if (lightTheme.dataTheme) return { status: "warn", evidence: `page uses [data-theme]/class theming but toggling it changed nothing measurable${dt}` };
      return { status: "n/a", evidence: `no dark variant detected (identical colors in light and dark); dark-preference contrast re-measured: ${darkContrast.checked} pairs ≥ AA` };
    });

    await run("contrastModes", async () => {
      /* Judged as a delta against the default light measurement: a pair that already fails is
         the contrast probe's HOLD; this probe reports pairs that only break under the mode. */
      const baseRun = await evaluate(page(pageContrast));
      const baseBad = new Set(baseRun.badSels);
      const out = [];
      try {
        for (const [label, extra, flag] of [["prefers-contrast: more", [{ name: "prefers-contrast", value: "more" }], "more"], ["forced-colors: active", [{ name: "forced-colors", value: "active" }], "forced"]]) {
          await setMedia("light", "no-preference", extra);
          await settle(250);
          const r = await evaluate(page(pageContrast));
          out.push({ label, r, emulated: r[flag], fresh: r.badSels.filter((x) => !baseBad.has(x)) });
        }
      } finally { await setMedia("light", "no-preference").catch(() => {}); await settle(150); }
      const notEmulated = out.filter((o) => !o.emulated).map((o) => o.label);
      const judged = out.filter((o) => o.emulated);
      if (!judged.length) return { status: "not_run", evidence: `browser did not apply ${notEmulated.join(" / ")} emulation` };
      /* prefers-contrast: more is author CSS, so computed styles are exact: new failures fail.
         Under forced-colors the UA overrides author colors at paint time and getComputedStyle
         can report a mixed author/system pair, so new forced-colors pairs are a warning to
         inspect (shot it with forced colors), never a silent pass and never a false HOLD. */
      const failing = judged.filter((o) => o.fresh.length && o.label.startsWith("prefers-contrast"));
      const forcedWarn = judged.filter((o) => o.fresh.length && o.label.startsWith("forced-colors"));
      if (failing.length) return { status: "fail", evidence: failing.map((o) => `${o.label}: ${o.fresh.length} text pair(s) fall below AA only in this mode: ${o.fresh.slice(0, 3).join(", ")}`).join("; ") };
      if (forcedWarn.length) return { status: "warn", evidence: forcedWarn.map((o) => `${o.label}: ${o.fresh.length} computed pair(s) below AA only in this mode (forced-color-adjust or author paint may defeat the UA palette; verify visually): ${o.fresh.slice(0, 3).join(", ")}`).join("; ") };
      if (judged.every((o) => o.r.checked === 0)) return { status: baseRun.textBearing ? "not_run" : "n/a", evidence: "no measurable text under prefers-contrast: more / forced-colors: active" };
      return { status: "pass", evidence: `${judged.map((o) => `${o.label}: ${o.r.checked} pairs measured, no new failures`).join("; ")}${notEmulated.length ? `; not emulated: ${notEmulated.join(", ")}` : ""}` };
    });

    await run("reducedMotion", async () => {
      await setMedia("light", "no-preference"); await sleep(500);
      const before = await evaluate(page(pageMotion));
      await setMedia("light", "reduce"); await sleep(500);
      const after = await evaluate(page(pageMotion));
      await setMedia("light", "no-preference");
      if (before.infinite + before.autoplayVideos + before.running === 0) return { status: "n/a", evidence: "no running animations, transitions or autoplay video on cold load" };
      if (after.infinite > 0 || after.autoplayVideos > 0) return { status: "fail", evidence: `under prefers-reduced-motion: reduce still ${after.infinite} infinite animation(s) [${after.names.join(", ")}] and ${after.autoplayVideos} autoplaying video(s) (normal: ${before.infinite} infinite)` };
      return { status: "pass", evidence: `reduce stops continuous motion: infinite animations ${before.infinite}→${after.infinite}, running ${before.running}→${after.running}` };
    });

    await run("resources", async () => {
      const r = await evaluate(page(pageResources));
      const failed = [...new Set(bad)];
      const brokenLinks = [];
      let external = 0, checked = 0;
      const todo = [];
      for (const href of r.links) {
        let u; try { u = new URL(href); } catch { brokenLinks.push(`${redactUrl(href)} (unparseable)`); continue; }
        if (u.protocol === "file:" && url.startsWith("file:")) {
          checked++;
          let p = null; try { p = fileURLToPath(new URL(u.href.replace(/[?#].*$/, ""))); } catch { p = null; }
          if (!p) brokenLinks.push(`unresolvable file URL ${tail(redactText(href), 70)}`);
          else if (!existsSync(p)) brokenLinks.push(`missing file ${tail(redactText(href), 70)}`);
        } else if (servedOrigin && u.origin === servedOrigin) { const k = u.href.replace(/#.*$/, ""); if (!todo.includes(k)) todo.push(k); }
        else external++;
      }
      const slice = args.noLinkFetch ? [] : todo.slice(0, 25);
      for (let i = 0; i < slice.length; i += 5) {
        await Promise.all(slice.slice(i, i + 5).map(async (h) => {
          checked++;
          // P1-6: same request policy as the browser (request-guard + DNS vetting), redirects re-checked per hop
          const res = await guardedLinkCheck(h, servedOrigin, { timeoutMs: 8000 });
          if (!res.ok) brokenLinks.push(`${res.reason} ${trunc(redactUrl(h), 80)}`);
        }));
      }
      const skippedNote = args.noLinkFetch
        ? (todo.length ? `; ${todo.length} same-origin links not fetched (--no-link-fetch)` : "")
        : todo.length > 25 ? `; ${todo.length - 25} same-origin links not fetched (cap 25)` : "";
      const lostNote = badDropped ? `; ${badDropped} further failed requests not recorded` : "";
      const summary = `${net.size} requests, ${failed.length} failed${lostNote}; ${checked + r.missing.length} links checked, ${external} external not fetched${skippedNote}`;
      const problems = [
        ...failed.slice(0, 4).map((f) => `request ${tail(f, 90)}`),
        ...r.brokenImgs.filter((i) => !failed.some((f) => f.endsWith(i))).slice(0, 2).map((i) => `broken image ${tail(redactUrl(i), 70)}`),
        ...brokenLinks.slice(0, 4).map((l) => `link ${l}`),
        ...r.missing.slice(0, 3).map((m) => `in-page anchor ${m} has no target`),
        ...fetchErrors.slice(0, 2).map((e) => `request policy action failed: ${clean(e, 80)}`),
      ];
      if (problems.length) return { status: "fail", evidence: `${problems.join("; ")} (${summary})` };
      return { status: "pass", evidence: summary };
    });

    await run("leaks", async () => {
      const text = await evaluate(page(pageText));
      const copy = await evaluate(page(pageCopyLeaks));
      const fails = [], warns = [];
      const uniq = (re, f = (x) => x) => [...new Set([...text.matchAll(re)].map((m) => f(m[0])))];
      const paths = uniq(/(?<![\w.-])(?:\/Users\/[^\s/'"<>)]+|\/home\/[a-z_][\w.-]*|[A-Za-z]:\\Users\\[^\s\\'"]+|\/private\/var\/\S+|\/var\/folders\/\S+)/g);
      if (paths.length) fails.push(`machine path(s): ${paths.slice(0, 3).map((p) => trunc(p, 50)).join(", ")}`);
      const secrets = uniq(/\b(?:sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})\b/g, (s) => s.slice(0, 4) + "…[redacted]");
      if (secrets.length) fails.push(`credential-shaped string(s): ${secrets.join(", ")}`);
      if (/\b\d{3}-\d{2}-\d{4}\b/.test(text)) fails.push("SSN-shaped number");
      const luhn = (d) => { let s = 0, alt = false; for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; } return s % 10 === 0; };
      const cards = uniq(/\b(?:\d[ -]?){13,19}\b/g).filter((c) => { const d = c.replace(/\D/g, ""); return d.length >= 13 && d.length <= 19 && luhn(d) && !/^(\d)\1+$/.test(d); });
      if (cards.length) fails.push("payment-card-shaped number (passes Luhn)");
      // Production copy & dev-artifact gate (code/pre examples allowlisted)
      const byId = new Map();
      for (const h of copy.hits) { if (!byId.has(h.id)) byId.set(h.id, []); byId.get(h.id).push(h); }
      const LABEL = { "container-path": "container path(s)", "internal-label": "INTERNAL label(s)", "todo-fixme": "TODO/FIXME note(s)", "pending-decision": "unresolved \"(Default pending decision.)\" copy", "object-object": "[object Object] rendered", nan: "NaN rendered", undefined: "\"undefined\" rendered", "null-value": "bare null/None value rendered" };
      for (const [id, hs] of byId) {
        const line = `${LABEL[id] || id}: ${[...new Set(hs.map((h) => `«${trunc(h.snippet, 40)}» in ${h.where}`))].slice(0, 3).join(", ")}`;
        (id === "null-value" ? warns : fails).push(line);
      }
      const emails = uniq(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g).filter((e) => !/@example\.(com|org|net)$/i.test(e) && !/@\d+x\b/.test(e) && !/\.(png|jpe?g|webp|svg|gif)$/i.test(e));
      if (emails.length) warns.push(`email address(es) visible: ${emails.slice(0, 3).join(", ")}`);
      const local = uniq(/\b(?:localhost|127\.0\.0\.1):\d{2,5}\b/g);
      if (local.length) warns.push(`local dev address visible: ${local.slice(0, 2).join(", ")}`);
      if (/lorem ipsum|dolor sit amet/i.test(text)) warns.push("placeholder copy (lorem ipsum)");
      if (fails.length) return { status: "fail", evidence: fails.join("; ") };
      if (warns.length) return { status: "warn", evidence: warns.join("; ") };
      return { status: "pass", evidence: `scanned ${text.length} chars of rendered text/alt/aria-label and ${copy.nodes} text nodes (incl. shadow roots, same-origin iframes; <code>/<pre> examples allowlisted): no machine or container paths, credentials, PII patterns, dev notes, INTERNAL labels, NaN/undefined/[object Object] or placeholder copy` };
    });

    await run("shadowIframes", async () => {
      const r = await evaluate(page(pageShadowFrames));
      if (!r.shadow && !r.same && !r.cross) return { status: "n/a", evidence: "no shadow roots or iframes on the page" };
      const cov = `${r.shadow} open shadow root(s) and ${r.same} same-origin iframe(s) traversed by the contrast, text, leak and focus probes (reflow/tap-target/geometry probes: top document + open shadow roots)`;
      if (r.cross) return { status: "warn", evidence: `${r.cross} cross-origin iframe(s) NOT inspectable (${r.crossSrc.map((s) => trunc(redactUrl(s), 60)).join(", ")}); ${cov}` };
      return { status: "pass", evidence: cov };
    });

    /* ---- screenshots (required artifacts; staged, published atomically) */
    const shots = [];
    const artifacts = {};
    const shot = async (name, scheme, w, h) => {
      try {
        await setMedia(scheme); await viewport(w, h); await settle(400);
        const s = await send("Page.captureScreenshot", { format: "png" });
        const buf = Buffer.from(s.data, "base64");
        if (buf.length < 67) throw new Error("empty screenshot");
        writeFileSync(join(STAGE, name), buf, { mode: 0o600 });
        artifacts[name] = { sha256: sha256(buf), bytes: buf.length };
        shots.push(name);
      } catch (e) { incomplete.push(`incomplete capture: ${name} failed (${clean(e.message, 60)})`); }
    };
    await shot("shot-light.png", "light", 1440, 900);
    await shot("shot-dark.png", "dark", 1440, 900);
    await shot("shot-narrow-390.png", "light", 390, 844);
    for (const n of REQUIRED_SHOTS) if (!shots.includes(n) && !incomplete.some((x) => x.includes(n))) incomplete.push(`incomplete capture: ${n} missing`);
    if (cdp.listenerErrors.length) incomplete.push(`incomplete capture: ${cdp.listenerErrors.length} CDP event handler error(s): ${clean(cdp.listenerErrors[0], 80)}`);

    /* ---- verdict (explicit allowlist) + report + atomic evidence publication */
    const { verdict, holdReasons } = decideVerdict(probes, { incomplete });
    const evidence = {
      tool: "tastecheck cdp-qa", version: TOOL_VERSION, run_id: RUN_ID, verdict, holdReasons,
      incomplete: incomplete.length > 0,
      target: /^[a-z][a-z0-9+.-]*:\/\//i.test(args.target) ? redactText(redactUrl(args.target)) : redactText(resolve(args.target)),
      url: redactText(redactUrl(url)), final_url: finalUrl ? redactText(redactUrl(finalUrl)) : null,
      generatedAt: new Date().toISOString(),
      navigation: { main_frame_load_observed: navOk, loader_id: nav.loaderId || null, note: navNote },
      browser: { product: browserVersion, found: found.via, sandbox: !sandboxOff, ...(sandboxRetry ? { sandbox_retry: true } : {}) },
      linkFetch: !args.noLinkFetch, node: process.version,
      outDir: redactText(OUT), screenshots: shots, artifacts, probes,
      probe_policy: Object.fromEntries(PROBES.map(([n, req, ok]) => [n, { required: req, passing: ok }])),
      ...(dialogErrors.length ? { dialog_errors: dialogErrors.slice(0, 5).map((e) => clean(e, 80)) } : {}),
      ...(profileBlock ? { profile: profileBlock } : {}),
    };
    const reportHtml = renderReport(evidence, Object.fromEntries(shots.map((n) => [n, readFileSync(join(STAGE, n))])));
    writeFileSync(join(STAGE, "report.html"), reportHtml, { mode: 0o600 });
    evidence.artifacts["report.html"] = { sha256: sha256(reportHtml), bytes: Buffer.byteLength(reportHtml) };
    for (const n of [...shots, "report.html"]) renameSync(join(STAGE, n), join(OUT, n));
    for (const n of REQUIRED_SHOTS) if (!shots.includes(n)) { try { unlinkSync(join(OUT, n)); } catch { /* absent */ } } // never pair new evidence with an old screenshot
    const evText = JSON.stringify(evidence, null, 2) + "\n";
    writeFileSync(join(STAGE, "evidence.json"), evText, { mode: 0o600 });
    renameSync(join(STAGE, "evidence.json"), join(OUT, "evidence.json")); // publication point
    try { rmSync(STAGE, { recursive: true, force: true }); } catch { /* best effort */ }

    let outText;
    if (args.json) outText = evText;
    else {
      const lines = [verdict];
      if (holdReasons.length) lines.push(`  hold: ${holdReasons.join(", ")}`);
      for (const [name] of PROBES) lines.push(`  ${probes[name].status.toUpperCase().padEnd(7)} ${name.padEnd(14)} ${clean(probes[name].evidence)}`);
      lines.push(`evidence: ${join(OUT, "evidence.json")}`);
      lines.push(`report:   ${join(OUT, "report.html")}`);
      outText = lines.join("\n") + "\n";
    }
    clearTimeout(timer);
    await cleanup();
    await new Promise((r) => process.stdout.write(outText, r));
    return verdict === "SHIP" ? 0 : 1;
  } catch (e) {
    clearTimeout(timer);
    await cleanup();
    throw e;
  }
}

/* ------------------------------------------------------- visual contact sheet
   report.html: one self-contained page (screenshots inlined as data: URIs, no scripts, no
   network) so a human or an agent can read the verdict, the failing probes and all three
   previews in a few seconds. */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function renderReport(ev, images = {}) {
  const order = { fail: 0, not_run: 1, warn: 2, "n/a": 3, pass: 4 };
  const rows = Object.entries(ev.probes || {}).sort((a, b) => (order[a[1].status] ?? 0) - (order[b[1].status] ?? 0) || a[0].localeCompare(b[0]));
  const fig = (name, caption) => images[name]
    ? `<figure><img src="data:image/png;base64,${Buffer.from(images[name]).toString("base64")}" alt="${esc(caption)} screenshot" loading="lazy"><figcaption>${esc(caption)}</figcaption></figure>`
    : `<figure class="missing"><div>missing</div><figcaption>${esc(caption)} — not captured</figcaption></figure>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>TasteCheck ${esc(ev.verdict)} report</title>
<style>
:root { color-scheme: light dark; --bg: #f7f6f2; --ink: #1b1a17; --mute: #5d5a52; --line: #d9d5cb; --card: #fff;
  --fail: #a3261b; --warn: #8a5a00; --pass: #1e6b3a; --na: #4f5b66; --ship: #1e6b3a; --hold: #a3261b; }
@media (prefers-color-scheme: dark) { :root { --bg: #14130f; --ink: #efece4; --mute: #aaa597; --line: #34322c; --card: #1d1c18;
  --fail: #ff8a7d; --warn: #f0c060; --pass: #7fd39a; --na: #a9b6c2; --ship: #7fd39a; --hold: #ff8a7d; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1200px; margin: 0 auto; padding: 24px 16px 48px; }
header { display: flex; flex-wrap: wrap; gap: 8px 20px; align-items: baseline; border-bottom: 1px solid var(--line); padding-bottom: 12px; }
.verdict { font: 700 2rem/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .04em; }
.verdict.SHIP { color: var(--ship); } .verdict.HOLD { color: var(--hold); }
.meta { color: var(--mute); font-size: .875rem; overflow-wrap: anywhere; }
.reasons { margin: 12px 0 0; padding-left: 1.2rem; color: var(--hold); }
.shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; margin: 20px 0; }
figure { margin: 0; background: var(--card); border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
figure img { display: block; width: 100%; height: 260px; object-fit: cover; object-position: top; }
figure.missing div { height: 260px; display: grid; place-items: center; color: var(--hold); font-weight: 600; }
figcaption { padding: 6px 10px; font-size: .8125rem; color: var(--mute); border-top: 1px solid var(--line); }
table { width: 100%; border-collapse: collapse; background: var(--card); border: 1px solid var(--line); }
th, td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid var(--line); font-size: .875rem; }
th { font-weight: 600; color: var(--mute); }
td.probe { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
.st { font: 700 .75rem/1 ui-monospace, monospace; text-transform: uppercase; letter-spacing: .05em; }
.st.fail { color: var(--fail); } .st.not_run { color: var(--fail); } .st.warn { color: var(--warn); } .st.pass { color: var(--pass); } .st.na { color: var(--na); }
td.ev { overflow-wrap: anywhere; }
@media (max-width: 600px) { td.probe { white-space: normal; } }
</style></head>
<body><main>
<header><span class="verdict ${esc(ev.verdict)}">${esc(ev.verdict)}</span>
<span class="meta">${esc(ev.url)} · run ${esc(ev.run_id)} · ${esc(ev.generatedAt)} · ${esc(ev.browser && ev.browser.product)}</span></header>
${ev.holdReasons && ev.holdReasons.length ? `<ul class="reasons">${ev.holdReasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
<section class="shots" aria-label="Screenshots">${fig("shot-light.png", "Light · 1440×900")}${fig("shot-dark.png", "Dark · 1440×900")}${fig("shot-narrow-390.png", "Narrow · 390×844")}</section>
<table><caption class="meta" style="caption-side:bottom;text-align:left;padding:8px 0">Probes sorted by severity. Evidence is redacted (no userinfo, secret query values or home paths).</caption>
<thead><tr><th scope="col">Probe</th><th scope="col">Status</th><th scope="col">Evidence</th></tr></thead>
<tbody>${rows.map(([n, p]) => `<tr><td class="probe">${esc(n)}</td><td><span class="st ${esc(p.status === "n/a" ? "na" : p.status)}">${esc(p.status)}</span></td><td class="ev">${esc(p.evidence)}</td></tr>`).join("")}</tbody></table>
</main></body></html>
`;
}

/* Run only as a CLI (the module also exports the pure verdict policy and renderers for tests). */
const isMain = (() => {
  try { return process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();
if (isMain) {
  main().then((code) => process.exit(code), (e) => {
    process.stderr.write(`cdp-qa: ${e instanceof ToolError ? e.message : redactText(e.stack || e.message)}\n`);
    process.exit(2);
  });
}
