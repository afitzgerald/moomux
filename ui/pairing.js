export const notALink ="This isn't a moomux pairing link.";
const outsideTailnet = "This link points outside your tailnet. Enter the address manually if you meant it.";

// Watch rejects with the Rust transport's display string. A refused TCP
// connection never reached a listener; an unread EOF/reset did reach one.
export function phoneConnectionHint(error, name, answered, device = "phone") {
  const message = String(error);
  if (!answered && (message === "status stream ended" || /^connection reset by peer\b/i.test(message))) {
    return `${name} refused this ${device}. Sign in to Tailscale here with the same account as ${name}.`;
  }
  if (/^Tailscale is not connected on this device/.test(message)) {
    return `Tailscale is off on this phone. Turn it on, then try ${name} again.`;
  }
  if (/^(?:connection refused|(?:operation |connection )?timed out|deadline has elapsed|failed to lookup address information|network is (?:unreachable|down)|no route to host|host is down)\b/i.test(message)) {
    return `Can't reach ${name}. Check that Tailscale is on, on this ${device} and on ${name}, and that it's awake.`;
  }
}

function isTailnet(host) {
  if (/[^a-zA-Z0-9.:-]/.test(host)) return false;
  if (host.includes(":")) {
    try {
      const address = new URL(`http://[${host}]/`).hostname;
      return address === "[::1]" || address.startsWith("[fd7a:115c:a1e0:");
    } catch { return false; }
  }
  const dns = host.toLowerCase().replace(/\.$/, "");
  if (dns === "localhost") return true;
  if (dns.endsWith(".ts.net")) {
    return dns.length <= 253 && dns.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  }
  // Require dotted decimal. Resolver-dependent octal and abbreviated IPv4
  // spellings must not turn an allowed address into a different destination.
  const octets = host.split(".");
  if (octets.length !== 4 || !octets.every(o => /^(0|[1-9]\d{0,2})$/.test(o) && Number(o) <= 255)) return false;
  return octets[0] === "127" || (octets[0] === "100" && Number(octets[1]) >= 64 && Number(octets[1]) <= 127);
}

export function parsePairingLink(raw) {
  // Core QR codes use moomux; the same scheme launches the app.
  if (typeof raw !== "string" || !/^moomux:\/\/connect\?/i.test(raw)) throw Error(notALink);
  let url;
  try { url = new URL(raw); } catch { throw Error(notALink); }
  // URLComponents uses URL query semantics: '+' is literal, not a form space.
  const query = new URLSearchParams(url.search.replaceAll("+", "%2B"));
  const host = query.get("host");
  if (!host) throw Error(notALink);
  const rawPort = query.get("port");
  const port = rawPort === null ? 45876 : Number(rawPort);
  if (rawPort !== null && (!/^\+?\d+$/.test(rawPort) || port < 1 || port > 65535)) throw Error(notALink);
  if (!isTailnet(host)) throw Error(outsideTailnet);
  const clean = (query.get("name") || "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  const segments = new Intl.Segmenter().segment(clean);
  let name = "", count = 0;
  for (const {segment} of segments) {
    if (count++ === 64) break;
    name += segment;
  }
  return {host, port, name: name || host};
}
