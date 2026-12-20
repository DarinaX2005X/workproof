"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { recheck, observe, lookup, createResolver, NETWORKS, MAX_BYTES } = require("../public/workproof-zns.cjs");

const address = "utest1" + "q".repeat(50);
const input = { chain: "test", name: "fictional", priorAddress: address, priorTxid: "a".repeat(64), priorHeight: 40 };
const status = { synced: true, viewing_key: NETWORKS.test.viewingKey, synced_height: 50 };
const row = { name: input.name, address, txid: input.priorTxid, height: 40, expires_at: "none", last_action: "CLAIM" };
const other = { ...row, name: "neighbour", txid: "c".repeat(64) };
const now = () => 1000000;

function fixture(rows = [other, row], first = status, last = status, network = NETWORKS.test) {
  const calls = [];
  const fetcher = async (url, options) => {
    assert.equal(url, network.endpoint);
    assert.equal(options.redirect, "error");
    const body = JSON.parse(options.body);
    calls.push(body);
    assert.deepEqual(body.params, {});
    const result = body.method === "resolve" ? rows : calls.filter((c) => c.method === "status").length % 2 ? first : last;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  };
  return { fetcher, calls, now };
}
const methods = (f) => f.calls.map((c) => c.method);

test("an exact record matches, and no request carries the name or the address", async () => {
  const f = fixture();
  assert.deepEqual(await recheck(input, f), { ok: true, state: "matched", observedAt: now(), syncedHeight: 50 });
  assert.deepEqual(methods(f), ["status", "resolve", "status"]);
  assert.ok(!JSON.stringify(f.calls).includes(input.name));
  assert.ok(!JSON.stringify(f.calls).includes(address));
});

test("a first look returns values to confirm and nothing that reads as permission", async () => {
  assert.deepEqual(await observe({ chain: "test", name: input.name }, fixture()), {
    ok: true, state: "observed", priorAddress: address, priorTxid: input.priorTxid, priorHeight: 40,
    observedAt: now(), syncedHeight: 50,
  });
  assert.equal((await observe({ chain: "test", name: "Invalid.zcash" }, fixture())).reason, "invalid-input");
});

test("another network or an incomplete earlier record is refused before any request", async () => {
  const f = fixture();
  for (const chain of ["main", "regtest", undefined, "toString"]) {
    assert.equal((await recheck({ ...input, chain }, f)).reason, "unsupported-chain");
    assert.equal((await observe({ ...input, chain }, f)).reason, "unsupported-chain");
  }
  for (const patch of [{ priorTxid: "" }, { priorAddress: "u1" + "q".repeat(50) }, { priorHeight: 0 }, { name: "A" }]) {
    assert.equal((await recheck({ ...input, ...patch }, f)).reason, "invalid-input");
  }
  assert.equal((await lookup({ chain: "regtest", names: ["ari"] }, f)).reason, "unsupported-chain");
  for (const names of [[], ["ari.zcash"], "ari", Array(101).fill("ari")]) {
    assert.equal((await lookup({ chain: "test", names }, f)).reason, "invalid-input");
  }
  assert.equal(f.calls.length, 0);
});

test("a changed, transferred, expired or released name says which it is", async () => {
  const cases = [
    [[{ ...row, address: "utest1" + "p".repeat(50) }], { reason: "changed", what: "address" }],
    [[{ ...row, txid: "b".repeat(64) }], { reason: "changed", what: "registration" }],
    [[{ ...row, height: 41 }], { reason: "changed", what: "registration" }],
    [[{ ...row, expires_at: "1000" }], { reason: "expired" }],
    [[other], { reason: "not-found" }],
    [[], { reason: "not-found" }],
  ];
  for (const [rows, expected] of cases) {
    assert.deepEqual(await recheck(input, fixture(rows)), { ok: false, ...expected });
  }
  assert.equal((await recheck(input, fixture([{ ...row, expires_at: "1001" }]))).ok, true);
});

test("an unusual record of another name changes nothing", async () => {
  const strange = [
    { ...other, name: "with-hyphen" }, { ...other, name: "UPPER" }, { ...other, name: "x".repeat(63) },
    { ...other, address: "t1transparent" }, { ...other, address: null }, { ...other, expires_at: null },
    { ...other, expires_at: 12 }, { ...other, txid: "" }, { ...other, height: 99999 }, other, other,
    { name: "bare" }, null, 7, "text", {}, { ...other, name: null },
  ];
  assert.equal((await recheck(input, fixture([...strange, row]))).state, "matched");
  assert.equal((await recheck(input, fixture([row, ...strange]))).state, "matched");
});

test("anything unclear about the requested name is refused", async () => {
  const twice = [[row, row], [row, { ...row, address: "utest1" + "p".repeat(50) }]];
  const disguised = ["Fictional", " fictional", "fictional.zcash", "fictional.zec", "fic\u200btional", "\uff46ictional"]
    .flatMap((name) => [[row, { ...row, name }], [{ ...row, name }]]);
  const broken = [{ address: "t1abc" }, { address: undefined }, { address: "u1" + "q".repeat(50) }, { txid: "A".repeat(64) },
    { height: "40" }, { height: 51 }, { expires_at: null }, { expires_at: "soon" }].map((patch) => [{ ...row, ...patch }]);
  for (const rows of [...twice, ...disguised, ...broken]) {
    assert.equal((await recheck(input, fixture(rows))).reason, "ambiguous", JSON.stringify(rows));
    assert.equal((await observe(input, fixture(rows))).reason, "ambiguous");
  }
  // With records it cannot read, the wallet does not claim that a name is gone.
  assert.equal((await recheck(input, fixture([{ address }]))).reason, "ambiguous");
});

test("a registry that is behind or still reading says so with one request", async () => {
  const unsynced = fixture(undefined, { ...status, synced: false });
  assert.deepEqual(await recheck(input, unsynced), { ok: false, reason: "unsynced", syncedHeight: 50 });
  assert.deepEqual(methods(unsynced), ["status"]);
  const behind = fixture();
  assert.deepEqual(await recheck({ ...input, minHeight: 51 }, behind), { ok: false, reason: "behind", syncedHeight: 50 });
  assert.deepEqual(methods(behind), ["status"]);
  assert.equal((await observe({ ...input, minHeight: 51 }, fixture())).reason, "behind");
  assert.equal((await recheck({ ...input, priorHeight: 51 }, fixture())).reason, "behind");
  assert.equal((await recheck(input, fixture([row], { ...status, synced_height: 0 }))).reason, "unsynced");
});

test("a block arriving during the download is fine, a registry going backwards is not", async () => {
  const grown = { ...status, synced_height: 51, synced: false };
  // The answer claims only the height known before the list was sent.
  assert.equal((await recheck(input, fixture([row], status, grown))).syncedHeight, 50);
  assert.equal((await recheck(input, fixture([{ ...row, height: 51 }], status, grown))).reason, "changed");
  assert.equal((await recheck(input, fixture([row], status, { ...status, synced_height: 49 }))).reason, "unsynced");
});

test("a registry with another viewing key is refused before and after the list", async () => {
  const wrong = { ...status, viewing_key: NETWORKS.main.viewingKey };
  assert.equal((await recheck(input, fixture([row], wrong))).reason, "registry");
  assert.equal((await recheck(input, fixture([row], status, wrong))).reason, "registry");
});

test("an outage, a timeout and a malformed answer never read as success", async () => {
  const reply = (body, init) => ({ fetcher: async () => new Response(body, init) });
  assert.equal((await recheck(input, { fetcher: () => new Promise(() => {}), timeoutMs: 5 })).reason, "network");
  assert.equal((await recheck(input, { fetcher: () => { throw Error("offline"); } })).reason, "network");
  assert.equal((await recheck(input, reply("down", { status: 503 }))).reason, "network");
  for (const body of ["<html>", "", "null", "[]", "\xff", JSON.stringify({ jsonrpc: "2.0", id: 2, result: status }),
    JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32603 } })]) {
    assert.equal((await recheck(input, reply(body))).reason, "malformed", body);
  }
  for (const rows of [null, {}, { items: [row] }, "list"]) {
    assert.equal((await recheck(input, fixture(rows))).reason, "malformed");
  }
});

// About 320 bytes each, as the live lists measured on December 20, 2026.
const many = (count) => Array.from({ length: count }, (_, i) => ({
  ...row, name: "name" + String(i).padStart(16, "0"), address: "u1" + "q".repeat(104), txid: i.toString(16).padStart(64, "0"),
}));

test("forty times today's mainnet registry is still read, and the name is found at its end", async () => {
  const rows = [...many(17560), { ...row, name: "zzz", address: "u1" + "p".repeat(104) }];
  const main = { ...status, viewing_key: NETWORKS.main.viewingKey };
  const bytes = JSON.stringify(rows).length;
  assert.ok(bytes > 4 * 1024 * 1024 && bytes < MAX_BYTES, `${bytes} bytes is past what the resolver serves today`);
  const found = await lookup({ chain: "main", names: ["zzz", "nobody"] }, fixture(rows, main, main, NETWORKS.main));
  assert.deepEqual(found.names, {
    zzz: { ok: true, address: "u1" + "p".repeat(104) }, nobody: { ok: false, reason: "not-found" },
  });
});

test("a list past the limit, the wallet's or the resolver's own, is named as too large", async () => {
  assert.equal((await recheck(input, { fetcher: async () => new Response("x".repeat(MAX_BYTES + 1)) })).reason, "too-large");
  const refused = JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32008, message: "Response is too big" } });
  assert.equal((await recheck(input, { fetcher: async () => new Response(refused) })).reason, "too-large");
});

test("the check before a broadcast reads several names from one list", async () => {
  const f = fixture([row, { ...other, expires_at: "1" }], { ...status, synced: false });
  assert.deepEqual(await lookup({ chain: "test", names: [input.name, "neighbour", "gone"], minHeight: 50 }, f), {
    ok: true, observedAt: now(), syncedHeight: 50,
    names: {
      [input.name]: { ok: true, address }, neighbour: { ok: false, reason: "expired" }, gone: { ok: false, reason: "not-found" },
    },
  });
  assert.equal(f.calls.length, 3);
  assert.equal((await lookup({ chain: "test", names: ["gone"], minHeight: 51 }, fixture())).reason, "behind");
});

test("typing shares one list for a minute, and a fresh lookup downloads another", async () => {
  const f = fixture();
  let time = 1000000;
  const resolve = createResolver({ fetcher: f.fetcher, now: () => time });
  assert.deepEqual(await Promise.all([resolve("fictional", "test"), resolve("nobody", "test")]), [
    { ok: true, address, syncedHeight: 50 }, { ok: false, reason: "not-found" },
  ]);
  time += 59000;
  await resolve("neighbour", "test");
  assert.equal(f.calls.length, 3);
  await Promise.all([resolve("fictional", "test", true), resolve("neighbour", "test", true)]);
  assert.equal(f.calls.length, 6);
  time += 60000;
  await resolve("fictional", "test");
  assert.equal(f.calls.length, 9);
  assert.equal((await resolve("Not.a.name", "test")).reason, "invalid-name");
  assert.equal((await resolve("fictional", "regtest")).reason, "unsupported-chain");
  assert.equal(f.calls.length, 9);
});

test("a failed list is not kept", async () => {
  const f = fixture();
  let down = true;
  const resolve = createResolver({ now, fetcher: (...args) => { if (down) throw Error("offline"); return f.fetcher(...args); } });
  assert.deepEqual(await resolve("fictional", "test"), { ok: false, reason: "network" });
  down = false;
  assert.equal((await resolve("fictional", "test")).ok, true);
});
