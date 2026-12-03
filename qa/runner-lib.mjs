/* Pure and process-level helpers for qa/run.mjs, factored out so qa/test-runner.mjs can
 * exercise them without launching Chrome or running the operator catalog. */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { ChildTerminated } from "./run-state.mjs";

/* ------------------------------------------------------------ CLI arguments */

export class UsageError extends Error {}

/** Parse qa/run.mjs arguments. Returns { help, out } or throws a UsageError. */
export function parseRunnerArgs(argv, env = {}) {
  let out = env.QA_OUT_DIR || null;
  let help = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--out") {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("-")) {
        throw new UsageError("--out requires a directory argument: qa/run.sh --out <new-run-directory>");
      }
      out = value;
      index++;
    } else if (arg.startsWith("--out=")) {
      const value = arg.slice("--out=".length);
      if (!value) throw new UsageError("--out requires a directory argument: qa/run.sh --out <new-run-directory>");
      out = value;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      throw new UsageError(`unknown argument ${arg} (usage: qa/run.sh [--out <new-run-directory>])`);
    }
  }
  return { help, out };
}

/* ------------------------------------------------------------ Chrome sandbox mode */

export const SANDBOX_MODE = Object.freeze({ SANDBOXED: "sandboxed", NO_SANDBOX: "no-sandbox" });

/** Read the Linux knobs that decide whether unprivileged user namespaces (Chrome's
 *  default sandbox) are available. Missing files are recorded as null. */
export function readSandboxHostFacts(readText = (file) => readFileSync(file, "utf8")) {
  const read = (file) => {
    try { return String(readText(file)).trim(); } catch { return null; }
  };
  return {
    apparmor_restrict_unprivileged_userns: read("/proc/sys/kernel/apparmor_restrict_unprivileged_userns"),
    unprivileged_userns_clone: read("/proc/sys/kernel/unprivileged_userns_clone"),
    max_user_namespaces: read("/proc/sys/user/max_user_namespaces"),
  };
}

/**
 * Decide how audit children launch Chrome. Pure: every input is passed in.
 *   QA_NO_SANDBOX=1 -> no-sandbox (explicit operator override)
 *   QA_NO_SANDBOX=0 -> sandboxed, even on a host that looks restricted
 *   uid 0           -> no-sandbox (cdp-qa always disables the sandbox for root)
 *   Linux with unprivileged user namespaces blocked -> no-sandbox
 *   otherwise       -> sandboxed (the launch most users get)
 * The no-sandbox mode is delivered to cdp-qa via CI=1, the switch its SANDBOX_OFF honours.
 */
export function selectSandboxMode({ platform, uid = null, env = {}, facts = {} }) {
  const override = env.QA_NO_SANDBOX;
  if (override !== undefined && override !== "") {
    if (override === "1") return { mode: SANDBOX_MODE.NO_SANDBOX, reason: "QA_NO_SANDBOX=1 override" };
    if (override === "0") return { mode: SANDBOX_MODE.SANDBOXED, reason: "QA_NO_SANDBOX=0 override" };
    throw new Error(`QA_NO_SANDBOX must be 1 or 0, got ${JSON.stringify(override)}`);
  }
  if (uid === 0) return { mode: SANDBOX_MODE.NO_SANDBOX, reason: "running as root; cdp-qa disables the Chrome sandbox for root" };
  if (platform === "linux") {
    if (facts.apparmor_restrict_unprivileged_userns === "1") {
      return { mode: SANDBOX_MODE.NO_SANDBOX, reason: "kernel.apparmor_restrict_unprivileged_userns=1 blocks unprivileged user namespaces" };
    }
    if (facts.unprivileged_userns_clone === "0") {
      return { mode: SANDBOX_MODE.NO_SANDBOX, reason: "kernel.unprivileged_userns_clone=0 blocks unprivileged user namespaces" };
    }
    if (facts.max_user_namespaces === "0") {
      return { mode: SANDBOX_MODE.NO_SANDBOX, reason: "user.max_user_namespaces=0 blocks user namespaces" };
    }
  }
  return { mode: SANDBOX_MODE.SANDBOXED, reason: "host allows the sandboxed Chrome launch" };
}

/** Environment additions that put a child into the chosen sandbox mode. */
export function sandboxEnv(mode) {
  if (mode === SANDBOX_MODE.NO_SANDBOX) return { CI: "1" };
  if (mode === SANDBOX_MODE.SANDBOXED) return {};
  throw new Error(`unknown sandbox mode ${JSON.stringify(mode)}`);
}

/* ------------------------------------------------------------ static server paths */

/**
 * Map a request URL path to a file under root, or a refusal. Pure except for the
 * filesystem lookups needed to find index.html and to stop symlink escapes.
 * Returns { status: 200, file } or { status: 400|403|404, reason }.
 *   - any dot segment (/.git/config, /a/.env, /..) is 403
 *   - directories serve their index.html; without one they are 404 (no listings)
 */
export function resolveStaticPath(root, rawUrl, fs = { existsSync, statSync, realpathSync }) {
  const base = resolve(root);
  let pathname;
  try { pathname = decodeURIComponent(new URL(rawUrl || "/", "http://127.0.0.1").pathname); }
  catch { return { status: 400, reason: "bad URL" }; }
  if (pathname.includes("\0") || pathname.includes("\\")) return { status: 400, reason: "bad URL" };
  const segments = pathname.split("/").filter(Boolean);
  if (segments.some((segment) => segment.startsWith("."))) return { status: 403, reason: "dot-path segments are not served" };
  let file = resolve(base, ...segments);
  if (file !== base && !file.startsWith(`${base}${sep}`)) return { status: 403, reason: "outside the served root" };
  if (!fs.existsSync(file)) return { status: 404, reason: "not found" };
  if (fs.statSync(file).isDirectory()) {
    file = join(file, "index.html");
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return { status: 404, reason: "directory listings are not served" };
  }
  let real;
  try { real = fs.realpathSync(file); } catch { return { status: 404, reason: "not found" }; }
  const realBase = fs.realpathSync(base);
  if (real !== realBase && !real.startsWith(`${realBase}${sep}`)) return { status: 403, reason: "symlink escapes the served root" };
  return { status: 200, file };
}

/* ------------------------------------------------------------ child processes */

const ACTIVE = new Set();

/** Classify a finished child. A signal or runner timeout is never an exit code. */
export function classifyChildResult({ status, signal, timedOut }) {
  if (timedOut) return { outcome: "TIMEOUT", signal: signal || null };
  if (status === null || status === undefined) return { outcome: "SIGNAL", signal: signal || null };
  return { outcome: "EXIT", code: status };
}

/** Throw ChildTerminated unless the child exited normally with the expected code. */
export function expectExit(result, expected, description) {
  const classified = classifyChildResult(result);
  if (classified.outcome === "TIMEOUT") {
    throw new ChildTerminated("TIMEOUT", `${description}: TIMEOUT after ${result.timeoutMs} ms (process group killed${classified.signal ? `, final signal ${classified.signal}` : ""}); expected exit ${expected}`);
  }
  if (classified.outcome === "SIGNAL") {
    throw new ChildTerminated("SIGNAL", `${description}: killed by signal ${classified.signal || "unknown"}; expected exit ${expected}`);
  }
  if (classified.code !== expected) {
    return `${description}: expected exit ${expected}, got ${classified.code}${result.error ? ` (${result.error.message})` : ""}`;
  }
  return null;
}

function signalGroup(child, signal) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    if (signal === "SIGKILL" || signal === "SIGTERM") {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    }
    return;
  }
  try { process.kill(-child.pid, signal); }
  catch { try { child.kill(signal); } catch { /* already gone */ } }
}

/**
 * Run a child in its own process group. On timeout the whole group gets SIGTERM, then
 * SIGKILL after graceMs, so wrappers that do not forward signals (bin/tastecheck.mjs) and
 * their descendants (cdp-qa, Chromium) are all terminated.
 * Resolves { status, signal, timedOut, timeoutMs, stdout, stderr, error }; never rejects.
 */
export function runChild(executable, args, { cwd, env, timeoutMs = 120_000, graceMs = 5_000, maxBuffer = 12 * 1024 * 1024 } = {}) {
  return new Promise((resolveRun) => {
    let child;
    try {
      child = spawn(executable, args, {
        cwd, env, detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolveRun({ status: null, signal: null, timedOut: false, timeoutMs, stdout: "", stderr: "", error });
      return;
    }
    const handle = { child, terminate: (signal) => signalGroup(child, signal) };
    ACTIVE.add(handle);
    const out = { stdout: "", stderr: "" };
    const collect = (name) => (chunk) => {
      if (out[name].length < maxBuffer) out[name] += chunk.toString("utf8").slice(0, maxBuffer - out[name].length);
    };
    child.stdout.on("data", collect("stdout"));
    child.stderr.on("data", collect("stderr"));
    let timedOut = false;
    let spawnError = null;
    let killTimer = null;
    const timer = setTimeout(() => {
      timedOut = true;
      signalGroup(child, "SIGTERM");
      killTimer = setTimeout(() => signalGroup(child, "SIGKILL"), graceMs);
    }, timeoutMs);
    child.on("error", (error) => { spawnError = error; });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      /* The leader is gone; reap anything it left behind in its group after a timeout. */
      if (timedOut) signalGroup(child, "SIGKILL");
      ACTIVE.delete(handle);
      resolveRun({ status, signal, timedOut, timeoutMs, stdout: out.stdout, stderr: out.stderr, error: spawnError });
    });
  });
}

/** Kill every running child group immediately (used on SIGINT/SIGTERM of the runner). */
export function killAllChildren(signal = "SIGKILL") {
  for (const handle of ACTIVE) handle.terminate(signal);
  return ACTIVE.size;
}

/* ------------------------------------------------------------ provenance */

export function sha256File(file) {
  if (!existsSync(file)) return null;
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** Which binary the operator paths ran, and digests of the audit engine files. */
export function binaryProvenance(root, binPath) {
  const base = resolve(root);
  const rel = (file) => (file.startsWith(`${base}${sep}`) ? file.slice(base.length + 1).split(sep).join("/") : file);
  const assets = ["skills/tastecheck-pass/assets/cdp-qa.mjs", "skills/tastecheck-pass/assets/gate-audit.js"];
  return {
    binary: {
      path: rel(resolve(binPath)),
      source: resolve(binPath).startsWith(`${base}${sep}`) ? "checkout" : "external",
      sha256: sha256File(binPath),
    },
    engine_digests: Object.fromEntries(assets.map((asset) => [asset, sha256File(resolve(base, asset))])),
  };
}

/** Render a thrown value for a transcript, including throw undefined/null. */
export function describeThrown(value) {
  if (value instanceof Error) return value.stack || value.message || String(value);
  return `non-Error thrown: ${value === undefined ? "undefined" : JSON.stringify(value) ?? String(value)}`;
}
