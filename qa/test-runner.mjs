#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCatalog } from "./catalog.mjs";
import {
  Blocked, ChildTerminated, PATH_STATUS, countStatuses, createRunState, exitCodeFor, failureKindFor, pathStatusFor,
  runnerProvenance,
} from "./run-state.mjs";
import {
  SANDBOX_MODE, UsageError, binaryProvenance, classifyChildResult, describeThrown, expectExit, parseRunnerArgs,
  readSandboxHostFacts, resolveStaticPath, runChild, sandboxEnv, selectSandboxMode,
} from "./runner-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const catalog = loadCatalog();
const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
const head = git(["rev-parse", "--verify", "HEAD"]);
const status = git(["status", "--porcelain=v1", "--untracked-files=normal"]);
assert.equal(head.status, 0, "test checkout must have a readable Git HEAD");
assert.equal(status.status, 0, "test checkout dirty state must be readable");

const provenance = runnerProvenance(root, catalog.tested_merge_sha);
assert.equal(provenance.checkout.revision, head.stdout.trim(), "summary provenance must identify the actual checkout revision");
assert.equal(provenance.checkout.dirty, status.stdout.trim().length > 0, "summary must not label a modified checkout clean");
assert.equal(typeof provenance.checkout.kind, "string", "summary must state whether this is a linked worktree or primary checkout");
assert.equal(provenance.catalog_source_revision, catalog.tested_merge_sha, "historical catalog source revision must be recorded separately");
assert.equal(Object.hasOwn(provenance, "catalog_tested_merge_sha"), false, "catalog source history must not masquerade as the tested checkout SHA");

const ownedState = createRunState(root);
const neighbor = mkdtempSync(join(tmpdir(), "tastecheck-qa-neighbor-"));
const sentinel = join(neighbor, "preserve.txt");
writeFileSync(sentinel, "not owned by runner");
try {
  assert.ok(ownedState.root !== root && !ownedState.root.startsWith(`${root}${sep}`), "HOME/XDG state must be outside the repository checkout");
  assert.equal(ownedState.home("G1"), join(ownedState.root, "homes", "G1"));
  assert.equal(ownedState.xdg("G1"), join(ownedState.root, "isolated-state", "G1"));
  assert.equal(ownedState.tmp("G1"), join(ownedState.root, "tmp", "G1"), "TMPDIR is per path, inside the runner-owned workspace");
  assert.notEqual(ownedState.tmp("G1"), ownedState.tmp("G2"), "paths never share a TMPDIR");
  ownedState.cleanup();
  assert.equal(existsSync(ownedState.root), false, "cleanup removes the unique state directory created by this runner");
  assert.equal(existsSync(sentinel), true, "cleanup does not remove a neighboring directory it does not own");
} finally {
  rmSync(ownedState.root, { recursive: true, force: true });
  rmSync(neighbor, { recursive: true, force: true });
}

// Operator-path status machine: exhaustive over PATH_STATUS.
assert.deepEqual(Object.keys(PATH_STATUS).sort(), ["BLOCKED", "FAIL", "PASS"], "a new status needs a row in this table");
for (const [name, value] of Object.entries(PATH_STATUS)) assert.equal(name, value, "stored strings equal the state names");
assert.equal(pathStatusFor(false), PATH_STATUS.PASS, "returning normally is the only way to PASS");
assert.equal(pathStatusFor(false, undefined), PATH_STATUS.PASS);
assert.equal(pathStatusFor(true, undefined), PATH_STATUS.FAIL, "`throw undefined` / Promise.reject() must FAIL, not PASS");
assert.equal(pathStatusFor(true, null), PATH_STATUS.FAIL, "`throw null` must FAIL, not PASS");
assert.equal(pathStatusFor(true, new Blocked("no chrome")), PATH_STATUS.BLOCKED);
assert.equal(pathStatusFor(true, new Error("boom")), PATH_STATUS.FAIL);
assert.equal(pathStatusFor(true, "thrown string"), PATH_STATUS.FAIL, "a non-Error throw still fails");
assert.throws(() => pathStatusFor(undefined), /threw must be a boolean/, "the old single-argument call shape is rejected");
assert.throws(() => pathStatusFor(null), /threw must be a boolean/);
assert.throws(() => pathStatusFor(false, new Error("x")), /illegal state/);
assert.equal(failureKindFor(false), null);
assert.equal(failureKindFor(true, new Blocked("x")), null, "BLOCKED is not a failure kind");
assert.equal(failureKindFor(true, undefined), "ERROR");
assert.equal(failureKindFor(true, new ChildTerminated("TIMEOUT", "t")), "TIMEOUT");
assert.equal(failureKindFor(true, new ChildTerminated("SIGNAL", "s")), "SIGNAL");
assert.equal(failureKindFor(true, new RangeError("c"), (error) => error instanceof RangeError), "CHECK");
assert.match(describeThrown(undefined), /non-Error thrown: undefined/);
assert.match(describeThrown(null), /non-Error thrown: null/);
const every = Object.values(PATH_STATUS).map((status) => ({ status }));
assert.deepEqual(countStatuses(every), { passed: 1, failed: 1, blocked: 1 }, "every status is counted exactly once");
assert.deepEqual(Object.keys(countStatuses([])), ["passed", "failed", "blocked"], "summary.json key order is unchanged");
assert.throws(() => countStatuses([{ status: "pass" }]), /unknown operator-path status/);
assert.throws(() => countStatuses([{}]), /unknown operator-path status/);
assert.equal(exitCodeFor({ passed: 3, failed: 0, blocked: 0 }), 0);
assert.equal(exitCodeFor({ passed: 0, failed: 0, blocked: 1 }), 2);
assert.equal(exitCodeFor({ passed: 0, failed: 1, blocked: 1 }), 1, "FAIL outranks BLOCKED");

// Child termination: a runner timeout or a signal is never an exit code (#48).
assert.deepEqual(classifyChildResult({ status: 1, signal: null, timedOut: false }), { outcome: "EXIT", code: 1 });
assert.deepEqual(classifyChildResult({ status: null, signal: "SIGTERM", timedOut: true }), { outcome: "TIMEOUT", signal: "SIGTERM" });
assert.deepEqual(classifyChildResult({ status: null, signal: "SIGKILL", timedOut: false }), { outcome: "SIGNAL", signal: "SIGKILL" });
assert.throws(() => expectExit({ status: null, signal: "SIGTERM", timedOut: true, timeoutMs: 5 }, 1, "G2"),
  (error) => error instanceof ChildTerminated && error.kind === "TIMEOUT" && /G2: TIMEOUT/.test(error.message),
  "a timed-out HOLD audit must not satisfy the expected exit 1");
assert.throws(() => expectExit({ status: null, signal: "SIGKILL", timedOut: false }, 1, "G2"),
  (error) => error instanceof ChildTerminated && error.kind === "SIGNAL");
assert.equal(expectExit({ status: 1, signal: null, timedOut: false }, 1, "G2"), null);
assert.match(expectExit({ status: 2, signal: null, timedOut: false }, 1, "G2"), /expected exit 1, got 2/);

const scratch = mkdtempSync(join(tmpdir(), "tastecheck-qa-runner-test-"));
try {
  if (process.platform !== "win32") {
    // Real process tree: a wrapper that ignores SIGTERM-forwarding plus a grandchild. The
    // timeout must yield TIMEOUT (status null) and the grandchild must be gone too.
    const pidFile = join(scratch, "grandchild.pid");
    const wrapper = [
      "const { spawn } = require('node:child_process');",
      "const fs = require('node:fs');",
      "const g = spawn(process.execPath, ['-e', 'process.on(\"SIGTERM\", () => {}); setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      `fs.writeFileSync(${JSON.stringify(pidFile)}, String(g.pid));`,
      "setInterval(() => {}, 1000);",
    ].join("\n");
    const started = Date.now();
    const result = await runChild(process.execPath, ["-e", wrapper], { cwd: scratch, env: process.env, timeoutMs: 700, graceMs: 300 });
    assert.equal(result.timedOut, true, "the runner timeout fired");
    assert.equal(result.status, null, "a killed child has no exit status, so it can never equal 1");
    assert.equal(classifyChildResult(result).outcome, "TIMEOUT");
    assert.ok(Date.now() - started < 10_000, "the group kill does not wait for the child's own timeout");
    const grandchild = Number(readFileSync(pidFile, "utf8"));
    let alive = true;
    for (let attempt = 0; attempt < 40 && alive; attempt++) {
      try { process.kill(grandchild, 0); await new Promise((done) => setTimeout(done, 50)); } catch { alive = false; }
    }
    assert.equal(alive, false, "the SIGTERM-ignoring grandchild was killed with the process group");

    const normal = await runChild(process.execPath, ["-e", "process.stdout.write('hi'); process.exit(1)"], { cwd: scratch, env: process.env, timeoutMs: 10_000 });
    assert.deepEqual([normal.status, normal.timedOut, normal.stdout], [1, false, "hi"]);
    assert.equal(expectExit(normal, 1, "normal"), null);
  }

  // Static server path policy (#51).
  const site = join(scratch, "site");
  mkdirSync(join(site, ".git"), { recursive: true });
  mkdirSync(join(site, "listing-only"), { recursive: true });
  mkdirSync(join(site, "docs"), { recursive: true });
  writeFileSync(join(site, "index.html"), "home");
  writeFileSync(join(site, ".git", "config"), "[core]");
  writeFileSync(join(site, "listing-only", "a.txt"), "a");
  writeFileSync(join(site, "docs", "index.html"), "docs");
  writeFileSync(join(scratch, "outside.txt"), "outside");
  assert.deepEqual(resolveStaticPath(site, "/"), { status: 200, file: join(site, "index.html") });
  assert.deepEqual(resolveStaticPath(site, "/docs/"), { status: 200, file: join(site, "docs", "index.html") });
  assert.equal(resolveStaticPath(site, "/listing-only/a.txt").status, 200);
  for (const url of ["/.git/config", "/.git/", "/docs/.env", "/%2egit/config", "/docs/%2e%2e/.git/config", "/docs%2F..%2F.git%2Fconfig"]) {
    assert.equal(resolveStaticPath(site, url).status, 403, `dot path ${url} must be refused`);
  }
  assert.equal(resolveStaticPath(site, "/listing-only/").status, 404, "a directory without index.html is not listed");
  assert.equal(resolveStaticPath(site, "/listing-only").status, 404);
  assert.equal(resolveStaticPath(site, "/missing.html").status, 404);
  assert.equal(resolveStaticPath(site, "/bad%E0%A4%A").status, 400);
  if (process.platform !== "win32") {
    symlinkSync(join(scratch, "outside.txt"), join(site, "escape.txt"));
    assert.equal(resolveStaticPath(site, "/escape.txt").status, 403, "a symlink out of the served root is refused");
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

// Chrome sandbox mode selection (#47): pure over platform, uid, env and /proc facts.
const open = { apparmor_restrict_unprivileged_userns: "0", unprivileged_userns_clone: "1", max_user_namespaces: "63000" };
assert.equal(selectSandboxMode({ platform: "linux", uid: 1000, env: {}, facts: open }).mode, SANDBOX_MODE.SANDBOXED, "an open host runs the sandboxed launch");
assert.equal(selectSandboxMode({ platform: "linux", uid: 1000, env: { CI: "true" }, facts: open }).mode, SANDBOX_MODE.SANDBOXED, "the parent's CI variable does not disable the sandbox");
assert.equal(selectSandboxMode({ platform: "linux", uid: 1000, env: {}, facts: {} }).mode, SANDBOX_MODE.SANDBOXED, "missing /proc knobs mean no restriction");
assert.equal(selectSandboxMode({ platform: "linux", uid: 1000, env: {}, facts: { ...open, apparmor_restrict_unprivileged_userns: "1" } }).mode, SANDBOX_MODE.NO_SANDBOX);
assert.equal(selectSandboxMode({ platform: "linux", uid: 1000, env: {}, facts: { ...open, unprivileged_userns_clone: "0" } }).mode, SANDBOX_MODE.NO_SANDBOX);
assert.equal(selectSandboxMode({ platform: "linux", uid: 1000, env: {}, facts: { ...open, max_user_namespaces: "0" } }).mode, SANDBOX_MODE.NO_SANDBOX);
assert.equal(selectSandboxMode({ platform: "linux", uid: 0, env: {}, facts: open }).mode, SANDBOX_MODE.NO_SANDBOX, "root matches cdp-qa's forced no-sandbox");
assert.equal(selectSandboxMode({ platform: "darwin", uid: 501, env: {}, facts: { apparmor_restrict_unprivileged_userns: "1" } }).mode, SANDBOX_MODE.SANDBOXED, "Linux knobs only apply on Linux");
assert.equal(selectSandboxMode({ platform: "linux", uid: 1000, env: { QA_NO_SANDBOX: "1" }, facts: open }).mode, SANDBOX_MODE.NO_SANDBOX);
assert.equal(selectSandboxMode({ platform: "linux", uid: 1000, env: { QA_NO_SANDBOX: "0" }, facts: { ...open, apparmor_restrict_unprivileged_userns: "1" } }).mode, SANDBOX_MODE.SANDBOXED, "QA_NO_SANDBOX=0 forces the sandboxed launch");
assert.throws(() => selectSandboxMode({ platform: "linux", env: { QA_NO_SANDBOX: "yes" } }), /QA_NO_SANDBOX must be 1 or 0/);
assert.match(selectSandboxMode({ platform: "linux", uid: 1000, env: {}, facts: { ...open, apparmor_restrict_unprivileged_userns: "1" } }).reason, /apparmor_restrict_unprivileged_userns=1/);
assert.deepEqual(sandboxEnv(SANDBOX_MODE.SANDBOXED), {}, "the sandboxed mode never sets CI");
assert.deepEqual(sandboxEnv(SANDBOX_MODE.NO_SANDBOX), { CI: "1" }, "cdp-qa's SANDBOX_OFF switch is CI");
assert.throws(() => sandboxEnv("off"), /unknown sandbox mode/);
const fakeProc = { "/proc/sys/kernel/apparmor_restrict_unprivileged_userns": "1\n" };
assert.deepEqual(readSandboxHostFacts((file) => { if (!(file in fakeProc)) throw new Error("ENOENT"); return fakeProc[file]; }),
  { apparmor_restrict_unprivileged_userns: "1", unprivileged_userns_clone: null, max_user_namespaces: null });
const cdpQa = readFileSync(resolve(root, "skills/tastecheck-pass/assets/cdp-qa.mjs"), "utf8");
assert.match(cdpQa, /SANDBOX_OFF = Boolean\(.*process\.env\.CI\)/, "cdp-qa still keys --no-sandbox off CI; update sandboxEnv if that switch changes");

// CLI arguments and binary provenance (#53).
assert.deepEqual(parseRunnerArgs([], {}), { help: false, out: null });
assert.deepEqual(parseRunnerArgs([], { QA_OUT_DIR: "/tmp/x" }), { help: false, out: "/tmp/x" });
assert.deepEqual(parseRunnerArgs(["--out", "/tmp/y"], { QA_OUT_DIR: "/tmp/x" }), { help: false, out: "/tmp/y" });
assert.deepEqual(parseRunnerArgs(["--out=/tmp/z"], {}), { help: false, out: "/tmp/z" });
assert.throws(() => parseRunnerArgs(["--out"], {}), (error) => error instanceof UsageError && /--out requires a directory argument/.test(error.message));
assert.throws(() => parseRunnerArgs(["--out", "--help"], {}), /--out requires a directory argument/);
assert.throws(() => parseRunnerArgs(["--bogus"], {}), /unknown argument --bogus/);
assert.equal(parseRunnerArgs(["-h"], {}).help, true);
const binary = binaryProvenance(root, resolve(root, "bin/tastecheck.mjs"));
assert.deepEqual([binary.binary.path, binary.binary.source], ["bin/tastecheck.mjs", "checkout"]);
assert.match(binary.binary.sha256, /^[0-9a-f]{64}$/);
assert.match(binary.engine_digests["skills/tastecheck-pass/assets/cdp-qa.mjs"], /^[0-9a-f]{64}$/);
assert.ok(Object.hasOwn(binary.engine_digests, "skills/tastecheck-pass/assets/gate-audit.js"), "gate-audit digest is recorded (null when absent)");

console.log("QA runner provenance, isolated-state, status-machine, child-timeout, static-path, sandbox-mode and argument tests passed");
