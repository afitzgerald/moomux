import assert from "node:assert/strict";
import test from "node:test";
import { parsePairingLink, phoneConnectionHint } from "../ui/pairing.js";

const endpoint = "moomux://connect";

test("transport wording variants produce the same phone connection hint", () => {
  const unreachable = "Can't reach Workshop. Check that Tailscale is on, on this phone and on Workshop, and that it's awake.";
  for (const error of ["deadline has elapsed", "failed to lookup address information: nodename nor servname provided, or not known"]) {
    assert.equal(phoneConnectionHint(error, "Workshop", false), unreachable);
  }
  const reset = "Connection reset by peer (os error 54)";
  assert.equal(phoneConnectionHint(reset, "Workshop", false),
    "Workshop refused this phone. Sign in to Tailscale here with the same account as Workshop.");
  assert.equal(phoneConnectionHint(reset, "Workshop", true), undefined);
});
function link(host, query = "") {
  return `${endpoint}?host=${encodeURIComponent(host)}${query}`;
}

test("pairing accepts core QR codes and Preview URLs with the same validation", () => {
  const host = "studio.example.ts.net";
  assert.deepEqual(parsePairingLink(`MOOMUX://CONNECT?host=${host}`), {
    host, port: 45876, name: host,
  });
  assert.deepEqual(parsePairingLink(`moomux://connect?host=${host}&port=4567&name=Lab`), {
    host, port: 4567, name: "Lab",
  });
  for (const raw of ["", host, `https://connect?host=${host}`, `moomux://other?host=${host}`,
    "moomux://other?host=localhost", "moomux://connect?host=example.com",
    "moomux:connect?host=localhost", endpoint, link("")]) {
    assert.throws(() => parsePairingLink(raw), Error, raw);
  }
});

test("names decode percent escapes, preserve plus and remove control characters", () => {
  assert.equal(parsePairingLink(link("localhost", "&name=%20Lab%0A+%E2%80%8BMac%20")).name, "Lab+Mac");
  assert.equal(parsePairingLink(link("localhost", "&name=%20%00")).name, "localhost");
  const grapheme = "e\u0301";
  const prefix = grapheme.repeat(64);
  assert.equal(parsePairingLink(link("localhost", `&name=${encodeURIComponent(prefix + "!")}`)).name, prefix);
});

for (const host of [
  "100.64.0.0", "100.127.255.255", "127.0.0.1", "127.255.255.255",
  "fd7a:115c:a1e0::1", "FD7A:115C:A1E0:FFFF:FFFF:FFFF:FFFF:FFFF",
  "::1", "0:0:0:0:0:0:0:1", "localhost", "Studio.Team.TS.NET.",
]) {
  test(`accepts permitted host ${host}`, () => {
    assert.deepEqual(parsePairingLink(link(host)), { host, port: 45876, name: host });
  });
}

for (const host of [
  "100.63.255.255", "100.128.0.0", "100.64.256.0", "100.64.0", "100.064.0.1",
  "128.0.0.0", "192.168.1.1", "::", "::2", "fd7a:115c:a1e1::1", "fd7a:115c:a1e0:::1",
  "ts.net", ".ts.net", "studio..ts.net", "-studio.ts.net", "notts.net",
  "studio.ts.net.example.org", "localhost.example.org",
  "outside.example@studio.ts.net", "outside.example/studio.ts.net", "outside.example:80",
  "outside.example\\studio.ts.net", "outside.example\u3002ts.net",
]) {
  test(`rejects host ${JSON.stringify(host)}`, () => {
    assert.throws(() => parsePairingLink(link(host)), Error);
  });
}

for (const authority of ["user@connect", "user:password@connect", "connect:444", "connect@elsewhere"]) {
  test(`rejects invalid pairing authority ${authority}`, () => {
    assert.throws(() => parsePairingLink(`moomux://${authority}?host=localhost`), Error);
  });
}

test("explicit ports must be decimal integers in the TCP port range", () => {
  for (const [raw, expected] of [["1", 1], ["+45876", 45876], ["65535", 65535]]) {
    assert.equal(parsePairingLink(link("localhost", `&port=${raw}`)).port, expected);
  }
  for (const raw of ["", "0", "-1", "65536", "1.5", "0x50", "1e3", "%2080", "80abc"]) {
    assert.throws(() => parsePairingLink(link("localhost", `&port=${raw}`)), Error, raw);
  }
});
