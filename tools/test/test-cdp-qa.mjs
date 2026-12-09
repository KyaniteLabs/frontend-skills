// cdp-qa.mjs integration test: clean fixture ships, bad fixture holds with the right
// probes failing, and the repo's own index.html runs end to end with every probe present.
// Skips (exit 0) only when no browser can be found or Node lacks a global WebSocket.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const script = join(root, "skills/tastecheck-pass/assets/cdp-qa.mjs");
const fx = (n) => join(root, "tools/test/fixtures/cdp-qa", n);
const PROBE_KEYS = ["coldLoad", "consoleCold", "keyboard", "reflow320", "zoom400", "tapTargets", "contrast", "contrastModes",
  "reducedMotion", "themeVariants", "resources", "leaks", "templateSlop", "shadowIframes",
  "textCollision", "modalEscape", "popoverOverlap", "axisTicks"];
const STATUSES = new Set(["pass", "fail", "warn", "not_run", "n/a"]);

if (typeof WebSocket === "undefined") { console.log("skipped: no browser (Node 22+ global WebSocket required)"); process.exit(0); }

function run(target) {
  const out = mkdtempSync(join(tmpdir(), "cdp-qa-test-"));
  const r = spawnSync(process.execPath, [script, target, out, "--no-profile"], { encoding: "utf8", timeout: 120_000 });
  const evPath = join(out, "evidence.json");
  const ev = existsSync(evPath) ? JSON.parse(readFileSync(evPath, "utf8")) : null;
  return { r, ev, out };
}

function runFixture(html, { atRoot = false } = {}) {
  const fixtureDir = mkdtempSync(join(root, ".cdp-qa-contrast-test-"));
  const target = atRoot ? join(root, `${basename(fixtureDir)}.html`) : join(fixtureDir, "fixture.html");
  writeFileSync(target, html);
  return { ...run(target), fixtureDir, target };
}

let failed = 0;
const check = (ok, msg) => { if (!ok) { failed++; console.error(`FAIL ${msg}`); } else console.log(`ok   ${msg}`); };
const outs = [];

const clean = run(fx("clean.html"));
outs.push(clean.out);
if (clean.r.status === 2 && /no Chrome\/Chromium\/Edge found/.test(clean.r.stderr)) {
  console.log("skipped: no browser");
  process.exit(0);
}
check(clean.r.status === 0 && /^SHIP\n/.test(clean.r.stdout), `clean fixture SHIPs (exit ${clean.r.status}) ${clean.r.stderr.slice(0, 200)}`);
check(clean.ev && PROBE_KEYS.every((k) => clean.ev.probes[k]), "clean: every probe key present");
check(clean.ev && Object.values(clean.ev.probes).every((p) => STATUSES.has(p.status) && p.evidence !== undefined && String(p.evidence).length > 0), "clean: every probe has a valid status and evidence");
check(clean.ev && !Object.values(clean.ev.probes).some((p) => p.status === "fail"), "clean: no failing probe");
check(clean.ev && ["shot-light.png", "shot-dark.png", "shot-narrow-390.png", "report.html"].every((f) => existsSync(join(clean.out, f))), "clean: three screenshots and report.html written");
check(clean.ev && clean.ev.incomplete === false && clean.ev.navigation && clean.ev.navigation.main_frame_load_observed === true, "clean: capture complete and bound to the main-frame loader");
check(clean.ev && clean.ev.probes.themeVariants.status === "pass", "clean: themed fixture exercises dark variant");
if (clean.ev && clean.r.status !== 0) console.error(clean.r.stdout);

const bad = run(fx("bad.html"));
outs.push(bad.out);
check(bad.r.status === 1 && /^HOLD\n/.test(bad.r.stdout), `bad fixture HOLDs with exit 1 (exit ${bad.r.status}) ${bad.r.stderr.slice(0, 200)}`);
if (bad.ev) {
  const p = bad.ev.probes;
  for (const k of ["consoleCold", "resources", "reflow320", "zoom400", "contrast", "leaks", "keyboard"]) {
    check(p[k].status === "fail", `bad: ${k} fails — ${String(p[k].evidence).slice(0, 110)}`);
  }
  check(/missing-hero/.test(p.resources.evidence), "bad: resources evidence names the 404 image");
  check(/\/Users\/someone/.test(p.leaks.evidence), "bad: leaks evidence names the machine path");
} else check(false, "bad: evidence.json written");

const highStroke = runFixture(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>High contrast stroke</title><style>
  body { margin: 0; background: #000; color: #fff; }
  .stroke-high { margin: 40px; font: 800 60px/1 sans-serif; color: transparent; -webkit-text-fill-color: transparent; -webkit-text-stroke: 2px #fff; }
</style></head><body><p class="stroke-high" aria-hidden="true">ROLL</p></body></html>`);
outs.push(highStroke.out, highStroke.fixtureDir);
check(highStroke.ev && highStroke.ev.probes.contrast.status === "pass", `high-contrast text stroke passes even with transparent fill and aria-hidden (exit ${highStroke.r.status})`);
check(highStroke.ev && /p\.stroke-high/.test(highStroke.ev.probes.contrast.evidence), "high-contrast aria-hidden stroke is included in measured contrast evidence");

const lowPaint = runFixture(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Low contrast paint controls</title><style>
  body { margin: 0; background: #fff; color: #111; font: 18px/1.5 sans-serif; }
  .stroke-wrap { margin: 20px; padding: 8px; background: #222; }
  .stroke-low { margin: 0; font: 800 60px/1 sans-serif; color: transparent; -webkit-text-fill-color: transparent; -webkit-text-stroke: 2px #333; }
  .ordinary-low { margin: 20px; color: #ccc; }
</style></head><body><div class="stroke-wrap"><p class="stroke-low" aria-hidden="true">ROLL</p></div><p class="ordinary-low" aria-hidden="true">Ordinary faint text</p></body></html>`);
outs.push(lowPaint.out, lowPaint.fixtureDir);
check(lowPaint.ev && lowPaint.ev.probes.contrast.status === "fail", `low-contrast stroke and ordinary text remain failures when aria-hidden (exit ${lowPaint.r.status})`);
check(lowPaint.ev && /p\.stroke-low/.test(lowPaint.ev.probes.contrast.evidence), "low-contrast aria-hidden stroke remains in failure evidence");
check(lowPaint.ev && /p\.ordinary-low/.test(lowPaint.ev.probes.contrast.evidence), "ordinary low-contrast aria-hidden text remains in failure evidence");

const lightGrey = run(fx("light-grey-on-white.html"));
outs.push(lightGrey.out);
check(lightGrey.r.status === 1 && lightGrey.ev && lightGrey.ev.verdict === "HOLD", `light-grey-on-white HOLDs (exit ${lightGrey.r.status})`);
check(lightGrey.ev && lightGrey.ev.probes.contrast.status === "fail", `#e8e8ea on white fails measured contrast (exit ${lightGrey.r.status}) ${lightGrey.ev ? lightGrey.ev.probes.contrast.evidence : lightGrey.r.stderr.slice(0, 160)}`);
check(lightGrey.ev && /p\.copy 1\.22:1 \(needs 4\.5\)/.test(lightGrey.ev.probes.contrast.evidence), "light-grey fixture reports the computed 1.22:1 ratio against the white background");

const darkOnWhite = run(fx("dark-on-white.html"));
outs.push(darkOnWhite.out);
check(darkOnWhite.ev && darkOnWhite.ev.probes.contrast.status === "pass", `dark on white passes measured contrast (exit ${darkOnWhite.r.status}) ${darkOnWhite.ev ? darkOnWhite.ev.probes.contrast.evidence : darkOnWhite.r.stderr.slice(0, 160)}`);

const sourcePage = readFileSync(join(root, "tasteroll.html"), "utf8");
const sourceMarker = "</body>";
check(sourcePage.includes(sourceMarker), "source page has a closing body marker for a derived deterministic probe fixture");
const displayWord = runFixture(sourcePage.replace(sourceMarker, '<script>document.documentElement.dataset.sig = "display-word";</script></body>'), { atRoot: true });
outs.push(displayWord.out, displayWord.fixtureDir, displayWord.target);
check(displayWord.ev && displayWord.ev.probes.contrast.status === "pass", `real tasteroll display-word state passes measured contrast (exit ${displayWord.r.status})`);
check(displayWord.ev && /1 transparent-fill text stroke\(s\) measured/.test(displayWord.ev.probes.contrast.evidence), "real tasteroll aria-hidden display-word is counted as measured stroke paint");
check(displayWord.ev && displayWord.ev.probes.resources.status === "pass", "real tasteroll display-word fixture preserves checkout-relative resources");

const idx = run(join(root, "index.html"));
outs.push(idx.out);
check(idx.ev && (idx.r.status === 0 || idx.r.status === 1), `index.html runs to a verdict (exit ${idx.r.status})`);
check(idx.ev && PROBE_KEYS.every((k) => idx.ev.probes[k] && STATUSES.has(idx.ev.probes[k].status)), "index.html: every probe key present with valid status");
if (idx.ev) console.log(`index.html: ${idx.ev.verdict}\n` + PROBE_KEYS.map((k) => `  ${idx.ev.probes[k].status.padEnd(7)} ${k} — ${String(idx.ev.probes[k].evidence).slice(0, 140)}`).join("\n"));

const json = spawnSync(process.execPath, [script, fx("clean.html"), clean.out, "--json"], { encoding: "utf8", timeout: 120_000 });
let parsed = null; try { parsed = JSON.parse(json.stdout); } catch { /* checked below */ }
check(parsed && parsed.probes && parsed.verdict, "--json prints evidence JSON to stdout");

const missing = spawnSync(process.execPath, [script, join(root, "no-such-file.html")], { encoding: "utf8" });
check(missing.status === 2, "missing target is a tool error (exit 2)");

// F29: the audited page is untrusted. A page served from one loopback origin must not
// be able to reach a second loopback service (here a "secret" server on another port),
// while its own origin keeps working.
{
  const { createServer } = await import("node:http");
  const { spawn } = await import("node:child_process");
  const secretHits = [];
  const secret = createServer((req, res) => { secretHits.push(req.url); res.writeHead(200, { "access-control-allow-origin": "*" }); res.end("secret"); });
  await new Promise((r) => secret.listen(0, "127.0.0.1", r));
  const secretPort = secret.address().port;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ssrf</title></head><body><main><h1>Hello</h1>
<script>fetch("http://127.0.0.1:${secretPort}/steal").catch(()=>{}); new Image().src="http://localhost:${secretPort}/img.png";
fetch("/own").then(r=>r.text()).then(t=>{document.body.dataset.own=t});</script></main></body></html>`;
  const ownHits = [];
  const site = createServer((req, res) => {
    ownHits.push(req.url);
    if (req.url === "/own") { res.writeHead(200, { "content-type": "text/plain" }); res.end("own-ok"); return; }
    res.writeHead(200, { "content-type": "text/html" }); res.end(html);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const out = mkdtempSync(join(tmpdir(), "cdp-qa-ssrf-"));
  outs.push(out);
  const child = spawn(process.execPath, [script, `http://127.0.0.1:${site.address().port}/`, out, "--no-profile", "--no-link-fetch"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = ""; child.stderr.on("data", (d) => { stderr += d; });
  const code = await new Promise((r) => child.on("close", r));
  site.close(); secret.close();
  const evPath = join(out, "evidence.json");
  const ev = existsSync(evPath) ? JSON.parse(readFileSync(evPath, "utf8")) : null;
  check(ev !== null, `loopback-ssrf fixture ran to evidence (exit ${code}) ${stderr.slice(0, 160)}`);
  check(secretHits.length === 0, `page cannot reach another loopback service (secret server saw ${JSON.stringify(secretHits)})`);
  check(ownHits.includes("/own"), "the served origin itself still works");
  check(ev && ev.probes.resources.status === "fail" && /ERR_ACCESS_DENIED/.test(ev.probes.resources.evidence), `blocked request is reported (${ev && String(ev.probes.resources.evidence).slice(0, 120)})`);
}

// F29 follow-up: CDP Fetch does not pause WebSocket handshakes, so a ws:// connection from
// the audited page to a second loopback port is stopped some other way. Every route a page
// can take is tried: direct, via host name, via prototype.constructor, from an iframe,
// from a dynamically created iframe, and from a Web Worker. The second server must log
// ZERO upgrades, and the audit must still HOLD.
{
  const { createServer } = await import("node:http");
  const { spawn } = await import("node:child_process");
  const upgrades = [];
  const secret = createServer((req, res) => { res.end("secret"); });
  secret.on("upgrade", (req, socket) => { upgrades.push(req.url); socket.destroy(); });
  await new Promise((r) => secret.listen(0, "127.0.0.1", r));
  const P = secret.address().port;
  const target = (n) => `ws://127.0.0.1:${P}/${n}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ws</title></head><body><main><h1>Hello</h1>
<iframe id="f" srcdoc="&lt;script&gt;try{new WebSocket('${target("iframe")}')}catch(e){}&lt;/script&gt;"></iframe>
<script>
try { new WebSocket("${target("direct")}"); } catch (e) {}
try { new WebSocket("ws://localhost:${P}/hostname"); } catch (e) {}
try { new (WebSocket.prototype.constructor)("${target("proto")}"); } catch (e) {}
try { const f = document.createElement("iframe"); document.body.appendChild(f); new f.contentWindow.WebSocket("${target("fresh-iframe")}"); } catch (e) {}
try { const w = new Worker(URL.createObjectURL(new Blob(['try{new WebSocket("${target("worker")}")}catch(e){}'], { type: "text/javascript" }))); } catch (e) {}
</script></main></body></html>`;
  const site = createServer((req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const out = mkdtempSync(join(tmpdir(), "cdp-qa-ws-"));
  outs.push(out);
  const child = spawn(process.execPath, [script, `http://127.0.0.1:${site.address().port}/`, out, "--no-profile", "--no-link-fetch"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = ""; child.stderr.on("data", (d) => { stderr += d; });
  const code = await new Promise((r) => child.on("close", r));
  await new Promise((r) => setTimeout(r, 500));
  site.close(); secret.close();
  const evPath = join(out, "evidence.json");
  const ev = existsSync(evPath) ? JSON.parse(readFileSync(evPath, "utf8")) : null;
  check(ev !== null, `ws fixture ran to evidence (exit ${code}) ${stderr.slice(0, 160)}`);
  check(upgrades.length === 0, `ws handshake to another loopback port never reaches it: upgrades == 0 (server saw ${JSON.stringify(upgrades)})`);
  check(ev && ev.verdict === "HOLD", `ws attempt still HOLDs (${ev && ev.verdict}: ${ev && String(ev.probes.resources.evidence).slice(0, 140)})`);
}

// Egress proxy: public traffic keeps working through it, and a public NAME that resolves to
// loopback (localtest.me -> 127.0.0.1) is refused by address. Online checks are skipped when
// this machine cannot resolve the public names.
{
  const { createServer } = await import("node:http");
  const { spawn } = await import("node:child_process");
  const { lookup } = await import("node:dns/promises");
  const online = await lookup("example.com").then(() => true, () => false);
  const hits = [];
  const secret = createServer((req, res) => { hits.push(req.url); res.end("secret"); });
  await new Promise((r) => secret.listen(0, "127.0.0.1", r));
  const P = secret.address().port;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>egress</title></head><body><main><h1>Hello</h1>
<img alt="" src="https://example.com/favicon.ico"><img alt="" src="http://example.com/favicon.ico">
<script>fetch("http://localtest.me:${P}/rebind", { mode: "no-cors" }).catch(() => {});</script></main></body></html>`;
  const site = createServer((req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const out = mkdtempSync(join(tmpdir(), "cdp-qa-egress-"));
  outs.push(out);
  const child = spawn(process.execPath, [script, `http://127.0.0.1:${site.address().port}/`, out, "--no-profile", "--no-link-fetch"], { stdio: ["ignore", "pipe", "pipe"] });
  await new Promise((r) => child.on("close", r));
  await new Promise((r) => setTimeout(r, 500));
  site.close(); secret.close();
  const evPath = join(out, "evidence.json");
  const ev = existsSync(evPath) ? JSON.parse(readFileSync(evPath, "utf8")) : null;
  const evidence = ev ? String(ev.probes.resources.evidence) : "";
  check(hits.length === 0, `a public name resolving to loopback never reaches the loopback server (saw ${JSON.stringify(hits)})`);
  if (online) check(ev !== null && !/(ERR_PROXY|ERR_TUNNEL|ERR_ACCESS_DENIED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|\b403\b)[^;]*example\.com/.test(evidence), `public https/http subresources still reach example.com through the egress proxy (an ORB block is Chrome judging a real response) (${evidence.slice(0, 160)})`);
  else console.log("skip public-subresource check: example.com does not resolve here");
}

for (const o of outs) rmSync(o, { recursive: true, force: true });
if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log("cdp-qa tests passed");
