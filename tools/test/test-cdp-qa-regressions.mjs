// cdp-qa regression pairs (Sol P0-2 / P1-4 / P1-8 and the Gyro Engine deterministic checks).
// Every broken fixture must HOLD with the named probe failing; every fixed counterpart must SHIP.
// Also: pure verdict-policy units (explicit allowlist, unknown status, n/a without evidence,
// incomplete capture), stale-evidence removal, navigation-timeout fail-closed, report.html,
// redaction, and strict CLI parsing. Skips (exit 0) only when no browser/WebSocket exists.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const script = join(root, "skills/tastecheck-pass/assets/cdp-qa.mjs");
const fx = (n) => join(root, "tools/test/fixtures/cdp-qa/regressions", n);
let failed = 0;
const check = (ok, msg) => { if (!ok) { failed++; console.error(`FAIL ${msg}`); } else console.log(`ok   ${msg}`); };
const outs = [];

// ---- pure policy units (no browser)
const { decideVerdict, redactUrl, redactText, renderReport, parseArgs } = await import(script);
const allPass = () => Object.fromEntries(["coldLoad", "consoleCold", "keyboard", "reflow320", "zoom400", "tapTargets", "contrast", "contrastModes", "reducedMotion", "themeVariants", "resources", "leaks", "templateSlop", "shadowIframes", "textCollision", "modalEscape", "popoverOverlap", "axisTicks"].map((k) => [k, { status: "pass", evidence: "ok" }]));
check(decideVerdict(allPass()).verdict === "SHIP", "policy: all pass ships");
{ const p = allPass(); p.contrast.status = "maybe"; const d = decideVerdict(p); check(d.verdict === "HOLD" && /unknown status/.test(d.holdReasons.join()), "policy: an undocumented status HOLDs (allowlist, not denylist)"); }
{ const p = allPass(); p.contrast.status = "n/a"; check(decideVerdict(p).verdict === "HOLD", "policy: contrast n/a is not on its allowlist → HOLD"); }
{ const p = allPass(); p.keyboard = { status: "n/a", evidence: "" }; check(decideVerdict(p).verdict === "HOLD", "policy: n/a without evidence of absence HOLDs"); }
{ const p = allPass(); p.reducedMotion.status = "not_run"; check(decideVerdict(p).verdict === "SHIP", "policy: optional probe not_run does not HOLD"); }
{ const p = allPass(); p.reducedMotion.status = "warn"; check(decideVerdict(p).verdict === "HOLD", "policy: reducedMotion warn is not an allowed passing status"); }
{ const p = allPass(); delete p.leaks; check(decideVerdict(p).verdict === "HOLD", "policy: a missing probe HOLDs"); }
check(decideVerdict(allPass(), { incomplete: ["incomplete capture: shot-dark.png failed"] }).verdict === "HOLD", "policy: an incomplete capture HOLDs even when every probe passed");
check(redactUrl("https://user:pw@example.com/a?token=abc&q=1") === "https://example.com/a?token=%5Bredacted%5D&q=1", `redaction: userinfo stripped and secret query redacted (${redactUrl("https://user:pw@example.com/a?token=abc&q=1")})`);
check(!redactText(`see ${process.env.HOME}/x and ftp://u:p@h/x`).includes(process.env.HOME) && !/u:p@/.test(redactText("ftp://u:p@h/x")), "redaction: home path and embedded userinfo removed");
check(!/[\u0000-\u0008]/.test(redactText("a\u0000b\u0007c")), "redaction: control characters stripped");
const html = renderReport({ verdict: "HOLD", holdReasons: ["leaks failed"], url: "file:///x", run_id: "r1", generatedAt: "t", browser: { product: "c" }, probes: { leaks: { status: "fail", evidence: "<script>alert(1)</script>" } } }, {});
check(/<title>TasteCheck HOLD report<\/title>/.test(html) && !/<script>alert/.test(html) && /&lt;script&gt;/.test(html) && /Content-Security-Policy/.test(html), "report.html escapes evidence and ships a no-script CSP");
for (const bad of [["x.html", "--jsonn"], ["x.html", "a", "b"], ["x.html", "--profile", "p", "--no-profile"]]) {
  let threw = false; try { parseArgs(bad); } catch { threw = true; }
  check(threw, `CLI parser rejects ${bad.join(" ")}`);
}
check(parseArgs(["--", "-dash.html"]).target === "-dash.html", "CLI parser: -- allows dash-prefixed paths");
{
  const r = spawnSync(process.execPath, [script, "x.html", "--bogus"], { encoding: "utf8" });
  check(r.status === 2 && /unknown option --bogus/.test(r.stderr), "cdp-qa exits 2 on an unknown flag");
}

if (typeof WebSocket === "undefined") { console.log("skipped browser checks: no global WebSocket"); process.exit(failed ? 1 : 0); }

function run(target, extra = [], env = {}) {
  const out = mkdtempSync(join(tmpdir(), "cdp-qa-reg-"));
  outs.push(out);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, target, out, "--no-profile", ...extra], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    const t = setTimeout(() => child.kill("SIGKILL"), 180_000);
    child.on("close", (code) => {
      clearTimeout(t);
      const evPath = join(out, "evidence.json");
      resolve({ code, stdout, stderr, out, ev: existsSync(evPath) ? JSON.parse(readFileSync(evPath, "utf8")) : null });
    });
  });
}

const probe = await run(fx("text-collision-fixed.html"));
if (probe.code === 2 && /no Chrome\/Chromium\/Edge found/.test(probe.stderr)) { console.log("skipped browser checks: no browser"); process.exit(failed ? 1 : 0); }

const PAIRS = [
  // [broken fixture, probes that must fail, fixed fixture]
  ["dark-component-broken.html", ["themeVariants"], "dark-opacity-fixed.html"],
  ["opacity-panel-broken.html", ["contrast"], "dark-opacity-fixed.html"],
  ["text-collision-broken.html", ["textCollision"], "text-collision-fixed.html"],
  ["modal-escape-broken.html", ["modalEscape"], "modal-escape-fixed.html"],
  ["popover-broken.html", ["popoverOverlap"], "popover-fixed.html"],
  ["axis-ticks-broken.html", ["axisTicks"], "axis-ticks-fixed.html"],
  ["axis-ticks-uneven-broken.html", ["axisTicks"], "axis-ticks-fixed.html"],
  ["leaks-broken.html", ["leaks"], "leaks-fixed.html"],
];
const names = [...new Set(PAIRS.flatMap(([b, , f]) => [b, f]))];
const results = {};
for (let i = 0; i < names.length; i += 4) {
  const batch = names.slice(i, i + 4);
  const rs = await Promise.all(batch.map((n) => (n === "text-collision-fixed.html" ? probe : run(fx(n)))));
  batch.forEach((n, k) => { results[n] = rs[k]; });
}
for (const [broken, probes, fixed] of PAIRS) {
  const b = results[broken], f = results[fixed];
  check(b.ev && b.code === 1 && b.ev.verdict === "HOLD", `${broken} HOLDs (exit ${b.code}) ${b.stderr.slice(0, 160)}`);
  for (const p of probes) check(b.ev && b.ev.probes[p] && b.ev.probes[p].status === "fail", `${broken}: ${p} fails — ${b.ev && b.ev.probes[p] ? String(b.ev.probes[p].evidence).slice(0, 140) : "missing"}`);
  check(f.ev && f.code === 0 && f.ev.verdict === "SHIP", `${fixed} SHIPs (exit ${f.code}; ${f.ev ? f.ev.holdReasons.join(", ") : f.stderr.slice(0, 160)})`);
}
// specific evidence
const ev = (n, p) => String(results[n].ev && results[n].ev.probes[p] && results[n].ev.probes[p].evidence);
check(/94 placed right of 96/.test(ev("axis-ticks-broken.html", "axisTicks")), "axis evidence names the misplaced 94 vs 96");
check(/USABLE/.test(ev("text-collision-broken.html", "textCollision")) && /96 GB/.test(ev("text-collision-broken.html", "textCollision")), "collision evidence names both runs");
check(/off-screen/.test(ev("modal-escape-broken.html", "modalEscape")) && /CLOSE/.test(ev("modal-escape-broken.html", "modalEscape")), "modal evidence names the off-screen close control");
check(/INTERNAL/.test(ev("leaks-broken.html", "leaks")) && /\/workspace\/gyro/.test(ev("leaks-broken.html", "leaks")) && /TODO/.test(ev("leaks-broken.html", "leaks")) && /NaN/.test(ev("leaks-broken.html", "leaks")) && /object Object/.test(ev("leaks-broken.html", "leaks")) && /pending decision/.test(ev("leaks-broken.html", "leaks")), "leak evidence names INTERNAL, container path, TODO, NaN, [object Object], pending-decision");
check(/1\.0\d:1|1:1/.test(ev("opacity-panel-broken.html", "contrast")), "4%-opacity ancestor compounds over the opaque panel (ratio ≈ 1:1)");
check(/component-level/.test(ev("dark-component-broken.html", "themeVariants")), "dark failure is found even though body colors never change");

// artifacts: report.html + digests + run id
{
  const r = results["dark-opacity-fixed.html"];
  check(r.ev && /^[0-9]{14}-[0-9a-f]{12}$/.test(r.ev.run_id), "evidence carries a run id");
  check(r.ev && ["shot-light.png", "shot-dark.png", "shot-narrow-390.png", "report.html"].every((n) => r.ev.artifacts[n] && /^[0-9a-f]{64}$/.test(r.ev.artifacts[n].sha256) && existsSync(join(r.out, n))), "every artifact is published with sha256 + size");
  const rep = existsSync(join(r.out, "report.html")) ? readFileSync(join(r.out, "report.html"), "utf8") : "";
  check(/data:image\/png;base64,/.test(rep) && /SHIP/.test(rep) && /themeVariants/.test(rep), "report.html is self-contained (inline screenshots) with verdict and probe table");
  check(r.ev && !JSON.stringify(r.ev).includes(process.env.HOME), "evidence.json contains no home-directory path");
}

// P1-8: a stale SHIP evidence.json is removed before a run that then fails as a tool error
{
  const out = mkdtempSync(join(tmpdir(), "cdp-qa-stale-"));
  outs.push(out);
  writeFileSync(join(out, "evidence.json"), JSON.stringify({ verdict: "SHIP", stale: true }));
  const r = spawnSync(process.execPath, [script, "http://127.0.0.1:1/", out, "--no-profile", "--no-link-fetch"], { encoding: "utf8", timeout: 120_000 });
  check(r.status === 2 && !existsSync(join(out, "evidence.json")), `stale SHIP evidence is removed when the next run fails (exit ${r.status}, evidence present: ${existsSync(join(out, "evidence.json"))})`);
}

// P0-2: a navigation whose main-frame load never completes HOLDs as incomplete (never SHIP)
{
  const sockets = new Set();
  const server = createServer((req, res) => {
    sockets.add(res.socket);
    res.writeHead(200, { "content-type": "text/html" });
    res.write('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Slow</title></head><body><main><h1>Partial</h1><p>Some text already rendered.</p>');
    // never end the response
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const r = await run(`http://127.0.0.1:${server.address().port}/`, ["--no-link-fetch"], { TASTECHECK_NAV_TIMEOUT_MS: "3000" });
  for (const s of sockets) s.destroy();
  server.close();
  check(r.ev && r.ev.verdict === "HOLD" && r.ev.incomplete === true && r.ev.navigation.main_frame_load_observed === false, `unfinished navigation HOLDs as incomplete (exit ${r.code}; ${r.ev ? r.ev.holdReasons.slice(0, 3).join(", ") : r.stderr.slice(0, 160)})`);
  check(r.ev && r.ev.probes.coldLoad.status === "not_run", "cold load is not_run (not pass) when the loader never settled");
}

  // closed <details> + overflow-y:auto clipped <pre> must never false-positive textCollision
  {
    const clipped = await run(fx("text-collision-clipped-ok.html"));
    check(clipped.ev && clipped.code === 0 && clipped.ev.verdict === "SHIP" && clipped.ev.probes.textCollision.status === "pass", `text-collision-clipped-ok.html SHIPs (exit ${clipped.code}; ${clipped.ev ? clipped.ev.holdReasons.join(", ") : clipped.stderr.slice(0, 160)})`);
  }

  // aside.dial-panel vertical model-size list must not false-positive axisTicks
  {
    const panel = await run(fx("axis-ticks-panel-ok.html"));
    check(panel.ev && panel.code === 0 && panel.ev.verdict === "SHIP" && panel.ev.probes.axisTicks.status === "n/a", `axis-ticks-panel-ok.html SHIPs with axisTicks n/a (exit ${panel.code}; ${panel.ev ? panel.ev.probes.axisTicks.status + ": " + panel.ev.probes.axisTicks.evidence : panel.stderr.slice(0, 160)})`);
  }

  // keyboard vs native controls: Tab stops inside a <video controls> shadow tree are walked and counted, not read as one repeated stop
  {
    const player = await run(fx("native-player-ok.html"));
    const k = player.ev && player.ev.probes.keyboard;
    check(player.ev && player.code === 0 && player.ev.verdict === "SHIP", `native-player-ok.html SHIPs (exit ${player.code}; ${player.ev ? player.ev.holdReasons.join(", ") : player.stderr.slice(0, 160)})`);
    check(k && k.status === "pass", `native-player-ok.html: keyboard passes, not a trap — ${k ? String(k.evidence).slice(0, 200) : "missing"}`);
    check(k && /4\/4 focusables reached in 9 Tab presses \(4 of them inside main > video/.test(String(k.evidence)), `native-player-ok.html: evidence counts the 4 stops inside the player — ${k ? String(k.evidence).slice(0, 200) : "missing"}`);
  }
  for (const [name, re] of [
    ["keyboard-trap-broken.html", /keyboard trap: focus stuck\/cycling in 3 of 7 focusables/],
    ["keyboard-trap-native-broken.html", /keyboard trap: focus stuck\/cycling in 1 of 4 focusables .*inside main > video/],
    ["keyboard-closed-shadow-noring-broken.html", /no visible focus indicator on 1: main > rating-picker \(its inner stops draw no ring\) \(4\/4 focusables reached \(\+1 element/],
    // small pages: the size gate is gone, budget spent without focus leaving the page is a trap at any size
    ["keyboard-trap-closed-shadow-small-broken.html", /keyboard trap: focus stuck\/cycling in \d of 2 focusables \(.*\d of them inside main > rating-picker/],
    ["keyboard-trap-caged-video-small-broken.html", /keyboard trap: focus stuck\/cycling in \d of 2 focusables \(.*\d of them inside main > video/],
    ["keyboard-trap-focusin-small-broken.html", /keyboard trap: focus stuck\/cycling in 1 of 2 focusables \(.*inside a#first/],
  ]) {
    const r = await run(fx(name));
    const k = r.ev && r.ev.probes.keyboard;
    check(r.ev && r.code === 1 && r.ev.verdict === "HOLD" && r.ev.holdReasons.join() === "keyboard failed", `${name} HOLDs on the keyboard probe alone (exit ${r.code}; ${r.ev ? r.ev.holdReasons.join(", ") : r.stderr.slice(0, 160)})`);
    check(k && k.status === "fail" && re.test(String(k.evidence)), `${name}: keyboard fails as expected — ${k ? String(k.evidence).slice(0, 220) : "missing"}`);
  }
  {
    const single = await run(fx("keyboard-single-focusable-ok.html"));
    check(single.ev && single.code === 0 && single.ev.verdict === "SHIP", `keyboard-single-focusable-ok.html SHIPs: one page focusable is not a trap (exit ${single.code}; ${single.ev ? single.ev.holdReasons.join(", ") : single.stderr.slice(0, 160)})`);
  }

  for (const o of outs) rmSync(o, { recursive: true, force: true });
if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log("cdp-qa regression pairs passed");
