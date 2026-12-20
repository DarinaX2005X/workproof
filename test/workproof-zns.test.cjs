"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { recheck, observe, ENDPOINT, VIEWING_KEY } = require("../public/workproof-zns.cjs");
const input = { chain: "test", name: "fictional", priorAddress: "utest1" + "q".repeat(50), priorTxid: "a".repeat(64), priorHeight: 40 };
const status = { synced: true, viewing_key: VIEWING_KEY, synced_height: 50 };
const row = { name: input.name, address: input.priorAddress, txid: input.priorTxid, height: 40, expires_at: "none" };
const now = () => 1000000;
function fixture(rows = [row], first = status, last = status) {
  const calls = [];
  const replies = [first, rows, last];
  const fetcher = async (url, options) => {
    assert.equal(url, ENDPOINT);
    assert.equal(options.redirect, "error");
    const body = JSON.parse(options.body);
    calls.push(body);
    assert.deepEqual(body.params, {});
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: replies.shift() }));
  };
  return { fetcher, calls, now };
}
test("exact binding and anonymous request shape", async () => {
  const f = fixture();
  assert.deepEqual(await recheck(input, f), { ok: true, state: "matched", observedAt: now(), syncedHeight: 50 });
  assert.deepEqual(f.calls.map((c) => c.method), ["status", "resolve", "status"]);
  assert.ok(!JSON.stringify(f.calls).includes(input.name));
  assert.ok(!JSON.stringify(f.calls).includes(input.priorAddress));
});
test("initial observation returns independently confirmable values without suggesting authority", async () => {
  const f = fixture();
  assert.deepEqual(await observe({ chain: "test", name: input.name }, f), {
    ok: true, state: "observed", priorAddress: input.priorAddress, priorTxid: input.priorTxid,
    priorHeight: input.priorHeight, observedAt: now(), syncedHeight: 50
  });
  assert.deepEqual(f.calls.map((c) => c.method), ["status", "resolve", "status"]);
  assert.ok(!JSON.stringify(f.calls).includes(input.name));
  assert.equal((await observe({ chain: "test", name: input.name }, fixture([]))).reason, "not-found");
  assert.equal((await observe({ chain: "test", name: "Invalid.zcash" }, fixture())).reason, "invalid-input");
  assert.equal((await observe({ chain: "main", name: input.name }, fixture())).reason, "unsupported-chain");
});
test("reject mainnet and invalid prior identity without network", async () => {
  const f = fixture();
  assert.equal((await recheck({ ...input, chain: "main" }, f)).reason, "unsupported-chain");
  assert.equal((await recheck({ ...input, priorTxid: "" }, f)).reason, "invalid-input");
  assert.equal(f.calls.length, 0);
});
test("expiry, disappearance, same-address reclaim and conflicting registration fail closed", async () => {
  for (const [rows, reason] of [[[], "not-found"], [[{ ...row, expires_at: "1" }], "expired"], [[{ ...row, txid: "b".repeat(64) }], "changed"], [[row, row], "registry"]]) {
    assert.equal((await recheck(input, fixture(rows))).reason, reason);
  }
});
test("verify registry/sync before and after and refuse changing tip", async () => {
  const badKey = { ...status, viewing_key: "invalid" };
  assert.equal((await recheck(input, fixture([row], badKey))).reason, "registry");
  assert.equal((await recheck(input, fixture([row], status, { ...status, synced: false }))).reason, "unsynced");
  assert.equal((await recheck(input, fixture([row], status, { ...status, synced_height: 51 }))).reason, "unknown-history");
});
test("timeout, network failure and capped response never return success", async () => {
  assert.equal((await recheck(input, { fetcher: () => new Promise(() => {}), timeoutMs: 5 })).reason, "network");
  assert.equal((await recheck(input, { fetcher: () => { throw Error("offline"); } })).reason, "network");
  assert.equal((await recheck(input, { fetcher: () => new Response("x".repeat(2 * 1024 * 1024 + 1)) })).reason, "network");
});
