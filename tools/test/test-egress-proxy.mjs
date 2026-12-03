// egress-proxy self-check: DNS rebinding. The proxy must vet EVERY address a name resolves
// to and connect to the vetted IP, never re-resolving the hostname. Offline, no browser.
import { connect as netConnect } from "node:net";
import { startEgressProxy, guardedLinkCheck } from "../../skills/tastecheck-pass/assets/egress-proxy.mjs";

let failed = 0;
const check = (ok, msg) => { if (!ok) { failed++; console.error(`FAIL ${msg}`); } else console.log(`ok   ${msg}`); };

async function connectVia(proxyPort, target) {
  return new Promise((resolve) => {
    const s = netConnect(proxyPort, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let buf = "";
    s.on("data", (d) => { buf += d; if (buf.includes("\r\n\r\n")) { s.destroy(); resolve(buf.split("\r\n")[0]); } });
    s.on("error", () => resolve("error"));
    s.on("close", () => resolve(buf.split("\r\n")[0] || "closed"));
  });
}

const answers = {
  "mixed.test": ["93.184.216.34", "10.0.0.5"],
  "mixed-v6.test": ["93.184.216.34", "::1"],
  "private.test": ["192.168.1.9"],
  "public.test": ["93.184.216.34", "93.184.216.35"],
};
const dialed = [];
const proxy = await startEgressProxy({
  resolve: async (h) => (answers[h] || []).map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
  connect: (port, ip, cb) => { dialed.push(`${ip}:${port}`); return netConnect({ port: 1, host: "127.0.0.1" }, cb); },
});
try {
  check((await connectVia(proxy.port, "mixed.test:443")).includes("403"), "a name with one public and one private address is refused");
  check((await connectVia(proxy.port, "mixed-v6.test:443")).includes("403"), "a name with a public address and ::1 is refused");
  check((await connectVia(proxy.port, "private.test:443")).includes("403"), "a name resolving only to a private address is refused");
  check(dialed.length === 0, `refused names are never dialled (dialled: ${JSON.stringify(dialed)})`);
  await connectVia(proxy.port, "public.test:443");
  check(dialed.length === 1 && dialed[0] === "93.184.216.34:443", `a vetted name is dialled by its vetted IP, not its hostname (dialled: ${JSON.stringify(dialed)})`);
} finally { await proxy.close(); }
// P1-6: Node link checks follow the same policy as the browser, re-checking every redirect hop.
{
  const SERVED = "http://127.0.0.1:4173";
  const resolveFake = async (h) => (answers[h] || []).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  const fetched = [];
  const routes = {
    "http://127.0.0.1:4173/ok": [200], "http://127.0.0.1:4173/missing": [404],
    "http://127.0.0.1:4173/to-metadata": [302, "http://169.254.169.254/latest/meta-data"],
    "http://127.0.0.1:4173/to-other-port": [301, "http://127.0.0.1:9999/admin"],
    "http://127.0.0.1:4173/to-rebind": [302, "https://private.test/x"],
    "http://127.0.0.1:4173/to-public": [302, "https://public.test/landing"], "https://public.test/landing": [200],
    "http://127.0.0.1:4173/loop": [302, "/loop"],
  };
  const fetchImpl = async (u, opts) => {
    fetched.push(u);
    if (opts.redirect !== "manual") throw new Error("redirects must be manual");
    const [status, loc] = routes[u] || [599];
    return { status, headers: new Headers(loc ? { location: loc } : {}), body: null };
  };
  const lc = (u) => guardedLinkCheck(u, SERVED, { resolve: resolveFake, fetchImpl });
  check((await lc(`${SERVED}/ok`)).ok, "same-origin 200 link passes");
  check((await lc(`${SERVED}/missing`)).reason === "404", "same-origin 404 link fails");
  let r = await lc(`${SERVED}/to-metadata`);
  check(!r.ok && /blocked/.test(r.reason) && !fetched.includes("http://169.254.169.254/latest/meta-data"), `redirect to cloud metadata is refused before fetch (${r.reason})`);
  r = await lc(`${SERVED}/to-other-port`);
  check(!r.ok && !fetched.includes("http://127.0.0.1:9999/admin"), `redirect to another loopback port is refused (${r.reason})`);
  r = await lc(`${SERVED}/to-rebind`);
  check(!r.ok && /resolves to a blocked address/.test(r.reason) && !fetched.includes("https://private.test/x"), `redirect to a public name resolving private is refused (${r.reason})`);
  r = await lc(`${SERVED}/to-public`);
  check(r.ok && r.hops.join(",") === "302,200", `redirect to a vetted public host is followed (${r.hops})`);
  r = await lc(`${SERVED}/loop`);
  check(!r.ok && /redirects/.test(r.reason), `redirect loop is bounded (${r.reason})`);
  check((await lc("http://10.0.0.1/x")).ok === false, "a private first hop is refused");
}
if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log("egress-proxy: all checks passed");
