import assert from "node:assert/strict";
import { createServer } from "node:http2";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import test from "node:test";
import { check, main, readEvidence, EXIT } from "../docs/workproof/check-payments.mjs";

const published = JSON.parse(readFileSync(new URL("../docs/workproof/testnet-payments.json", import.meta.url), "utf8"));
const first = { label: "First", txid: "0123456789abcdef".repeat(4), height: 300 };
const second = { label: "Second", txid: "fedcba9876543210".repeat(4), height: 4764450 };
const evidence = { network: "Zcash public testnet", payments: [first, second] };

const varint = (n) => {
  const out = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
  return Buffer.from([...out, n]);
};
const number = (id, n) => Buffer.concat([varint(id * 8), varint(n)]);
const bytes = (id, b) => Buffer.concat([varint(id * 8 + 2), varint(b.length), Buffer.from(b)]);
const reversed = (txid) => Buffer.from(txid, "hex").reverse();

/** A local stand-in for a lightwallet service, speaking real gRPC framing over HTTP/2. */
async function service(t, { chain = "test", tip = 4800000, blocks, silent = false, status = "0", cut = 0 } = {}) {
  const asked = [];
  const chainBlocks = blocks ?? { [first.height]: [first.txid], [second.height]: ["aa".repeat(32), second.txid] };
  const server = createServer();
  const sessions = new Set();
  server.on("session", (session) => sessions.add(session));
  server.on("stream", (stream, headers) => {
    const chunks = [];
    stream.on("error", () => {});
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("end", () => {
      const request = Buffer.concat(chunks).subarray(5);
      asked.push({ path: headers[":path"], request });
      if (silent) return;
      let reply;
      if (headers[":path"].endsWith("GetLightdInfo")) {
        reply = Buffer.concat([bytes(1, Buffer.from("0.4")), bytes(4, Buffer.from(chain)), number(7, tip)]);
      } else {
        let height = 0;
        request.subarray(1).forEach((byte, i) => (height += (byte & 127) * 128 ** i));
        const txs = (chainBlocks[height] ?? []).map((id, i) => bytes(7, Buffer.concat([number(1, i), bytes(2, reversed(id))])));
        reply = Buffer.concat([number(2, height), number(5, 1700000000), ...txs]);
      }
      const prefix = Buffer.alloc(5);
      prefix.writeUInt32BE(reply.length, 1);
      stream.respond({ ":status": 200, "content-type": "application/grpc" }, { waitForTrailers: true });
      stream.on("wantTrailers", () => stream.sendTrailers({ "grpc-status": status }));
      const whole = Buffer.concat([prefix, reply]);
      stream.end(whole.subarray(0, whole.length - cut));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    sessions.forEach((session) => session.destroy());
    server.close();
  });
  return { url: `http://127.0.0.1:${server.address().port}`, asked };
}

test("the published evidence is complete and claims no amount as a public fact", () => {
  const { records, error } = readEvidence(published);
  assert.equal(error, undefined);
  assert.equal(records.length, 3);
  for (const row of published.payments) assert.deepEqual(Object.keys(row), ["label", "txid", "height"]);
  assert.doesNotMatch(JSON.stringify(published), /utest1|uview|WP1:|\.zcash/);
});

test("every ID in its block is verified, and the service never receives an ID", async (t) => {
  const { url, asked } = await service(t);
  const result = await check(evidence, { services: [url] });
  assert.equal(result.outcome, "verified", result.lines.join("\n"));
  assert.equal(asked.length, 3);
  for (const { request } of asked) assert.ok(request.length < 10);
});

test("a wrong height is a mismatch that names the payment", async (t) => {
  const { url } = await service(t);
  const result = await check({ ...evidence, payments: [first, { ...second, height: second.height + 1 }] }, { services: [url] });
  assert.equal(result.outcome, "mismatch");
  assert.match(result.lines.join("\n"), /PASS {2}First[\s\S]*FAIL {2}Second: block 4764451 does not contain/);
});

test("a wrong ID, and an ID written in the wrong byte order, are mismatches", async (t) => {
  const { url } = await service(t);
  for (const txid of ["b".repeat(64), reversed(second.txid).toString("hex")]) {
    const result = await check({ ...evidence, payments: [first, { ...second, txid }] }, { services: [url] });
    assert.equal(result.outcome, "mismatch");
  }
});

test("an unreachable, silent, failing, cut off or lagging service never counts as success", async (t) => {
  const bad = [
    "http://127.0.0.1:1",
    (await service(t, { silent: true })).url,
    (await service(t, { status: "14" })).url,
    (await service(t, { cut: 3 })).url,
    (await service(t, { tip: 4764449 })).url,
  ];
  for (const url of bad) {
    const result = await check(evidence, { services: [url], timeoutMs: 400 });
    assert.equal(result.outcome, "unavailable", `${url}: ${result.lines.join("\n")}`);
    assert.match(result.lines[0], /^N\/A/);
  }
  const good = await service(t);
  assert.equal((await check(evidence, { services: [bad[0], good.url], timeoutMs: 400 })).outcome, "verified");
});

test("a service on another network is refused before any block is requested", async (t) => {
  const { url, asked } = await service(t, { chain: "main" });
  assert.equal((await check(evidence, { services: [url] })).outcome, "mismatch");
  assert.equal(asked.length, 1);
});

test("unusable evidence asks nothing", async (t) => {
  const { url, asked } = await service(t);
  for (const broken of [undefined, {}, { ...evidence, network: "Zcash" }, { ...evidence, payments: [] },
    { ...evidence, payments: [{ ...first, txid: null }] }, { ...evidence, payments: [{ ...first, height: 0 }] },
    { ...evidence, payments: [first, first] }]) {
    assert.equal((await check(broken, { services: [url] })).outcome, "invalid");
  }
  assert.equal(asked.length, 0);
});

test("the command reports each outcome with its own exit code", async (t) => {
  const printed = [];
  const run = (options, file) => main(file ? [file] : [], (line) => printed.push(line), options);
  const blocks = Object.fromEntries(published.payments.map((row) => [row.height, [row.txid]]));
  const { url } = await service(t, { blocks });
  assert.equal(await run({ services: [url] }), EXIT.verified);
  assert.match(printed[0], /VERIFIED[\s\S]*does not show an amount, a recipient or a memo/);
  assert.equal(await run({ services: [(await service(t)).url] }), EXIT.mismatch);
  assert.equal(await run({ services: ["http://127.0.0.1:1"], timeoutMs: 400 }), EXIT.unavailable);
  assert.equal(await run({ services: [url] }, "no-such-file.json"), EXIT.invalid);
});
