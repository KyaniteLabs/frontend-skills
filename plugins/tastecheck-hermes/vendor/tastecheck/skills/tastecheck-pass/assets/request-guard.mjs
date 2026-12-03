/* request-guard.mjs — decides which network requests the audited page may make.
   Used by cdp-qa.mjs through CDP Fetch: a page under audit is untrusted, so it must
   not reach loopback, link-local or private-network services (cloud metadata, routers,
   dev databases) except the single origin being served.
   Name-based: it judges the URL's host as written. A public hostname that DNS-resolves
   to a private address is caught by the egress proxy and guardedLinkCheck (egress-proxy.mjs),
   which re-run this check on every resolved address. Blocks every RFC 6890 non-global IPv4
   and IPv6 range, multicast, reserved space, and IPv6 forms that embed IPv4 (mapped,
   translated, compatible, NAT64, 6to4). Zero dependencies. */

const NETWORK_SCHEMES = new Set(["http:", "https:", "ws:", "wss:", "ftp:"]);
const INTERNAL_SUFFIXES = [".localhost", ".local", ".localdomain", ".internal", ".lan", ".home.arpa"];

/* Every IPv4 block RFC 6890 (and successors) marks as not globally reachable, plus multicast
   and the reserved/broadcast space: none of these is a legitimate public destination for an
   audited page. Takes the four octets. */
function v4Internal(a, b, c = 0) {
  return a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||        // 100.64.0.0/10 shared address space (CGN)
    (a === 169 && b === 254) ||                   // link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||          // 192.0.0.0/24 IETF protocol assignments
    (a === 192 && b === 0 && c === 2) ||          // 192.0.2.0/24 TEST-NET-1
    (a === 192 && b === 88 && c === 99) ||        // 192.88.99.0/24 deprecated 6to4 relay anycast
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||      // 198.18.0.0/15 benchmarking
    (a === 198 && b === 51 && c === 100) ||       // 198.51.100.0/24 TEST-NET-2
    (a === 203 && b === 0 && c === 113) ||        // 203.0.113.0/24 TEST-NET-3
    a >= 224;                                      // 224.0.0.0/4 multicast, 240.0.0.0/4 reserved, 255.255.255.255
}

/* Expand a URL-normalised IPv6 literal (no brackets) into eight 16-bit groups, or null. */
function v6Groups(s) {
  let head = s, tail = "";
  if (s.includes("::")) [head, tail] = s.split("::");
  const part = (x) => (x === "" ? [] : x.split(":"));
  const h = part(head), t = part(tail);
  const dotted = (g) => g.flatMap((x) => {
    const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(x);
    return m ? [((+m[1] << 8) | +m[2]).toString(16), ((+m[3] << 8) | +m[4]).toString(16)] : [x];
  });
  const hh = dotted(h), tt = dotted(t);
  const fill = s.includes("::") ? 8 - hh.length - tt.length : 0;
  if (fill < 0 || (!s.includes("::") && hh.length !== 8)) return null;
  const all = [...hh, ...Array(fill).fill("0"), ...tt].map((x) => parseInt(x, 16));
  return all.length === 8 && all.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? all : null;
}

function v6Internal(s) {
  const g = v6Groups(s);
  if (!g) return true; // cannot parse: fail closed
  const v4 = (hi, lo) => v4Internal((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff);
  if (g.every((n) => n === 0) || (g.slice(0, 7).every((n) => n === 0) && g[7] === 1)) return true; // :: and ::1
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true; // fc00::/7 ULA, fe80::/10 link-local, fec0::/10 site-local
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32 documentation
  if (g[0] === 0x2001 && g[1] < 0x0200) return true;   // 2001::/23 IETF protocol assignments (Teredo, ORCHID, benchmarking ...)
  if (g[0] === 0x0100 && g.slice(1, 4).every((n) => n === 0)) return true; // 100::/64 discard-only
  if (g[0] === 0x3fff && g[1] < 0x1000) return true;   // 3fff::/20 documentation (RFC 9637)
  if (g[0] === 0x5f00) return true;                     // 5f00::/16 SRv6 SIDs
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return v4(g[6], g[7]); // ::ffff:a.b.c.d mapped
  if (g.slice(0, 4).every((n) => n === 0) && g[4] === 0xffff && g[5] === 0) return v4(g[6], g[7]); // ::ffff:0:a.b.c.d translated (RFC 2765)
  if (g.slice(0, 6).every((n) => n === 0)) return v4(g[6], g[7]); // ::a.b.c.d IPv4-compatible (deprecated)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0)) return v4(g[6], g[7]); // 64:ff9b::/96 NAT64
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 0x0001) return true; // 64:ff9b:1::/48 local-use NAT64 (RFC 8215)
  if (g[0] === 0x2002) return true; // 2002::/16 6to4: embeds an arbitrary (often private) IPv4; deprecated, never needed
  return false;
}

function hostInternal(hostname) {
  let h = hostname.toLowerCase().replace(/\.$/, "");
  if (h.startsWith("[") && h.endsWith("]")) return v6Internal(h.slice(1, -1));
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h); // the URL parser has already normalised decimal/hex/short forms
  if (m) return v4Internal(+m[1], +m[2], +m[3]);
  if (h === "localhost" || !h.includes(".")) return true; // localhost and single-label intranet names
  return INTERNAL_SUFFIXES.some((x) => h.endsWith(x));
}

/** true = fail this request. allowedOrigin: the served http(s) origin, or null (file target). */
export function isBlockedRequest(rawUrl, allowedOrigin = null) {
  let u;
  try { u = new URL(rawUrl); } catch { return /^(https?|wss?|ftp):/i.test(String(rawUrl)); }
  if (!NETWORK_SCHEMES.has(u.protocol)) return false; // data:, blob:, about:, file: never leave the machine
  if (allowedOrigin) {
    const a = new URL(allowedOrigin);
    const sameHost = u.host === a.host && (u.protocol === a.protocol || (u.protocol === "ws:" && a.protocol === "http:") || (u.protocol === "wss:" && a.protocol === "https:"));
    if (sameHost) return false;
  }
  return hostInternal(u.hostname);
}

/** The Chrome --proxy-bypass-list entry for the served origin: host AND effective port.
    URL.host drops a default port, and a bare host in the bypass list skips the proxy for
    every port on that host, so the port is always spelled out (80 for http, 443 for https). */
export function proxyBypassEntry(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return `${u.hostname}:${u.port || (u.protocol === "https:" ? 443 : 80)}`;
}
