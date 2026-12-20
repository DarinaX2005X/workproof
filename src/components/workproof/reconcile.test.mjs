import assert from "node:assert/strict";
import test from "node:test";
import { parseImport, parseStatement, reconcile, taz } from "./reconcile.ts";

const memo = "WP1:" + "17ab".repeat(8);
const terms = { chain: "test", title: "Search UI", amountZat: "18000000", memo };
const acceptance = { ...terms, kind: "workproof.acceptance.v1", accepted: true };
const request = { ...terms, kind: "workproof.request.v1", name: "ari" };
const binding = { priorAddress: "utest1" + "a".repeat(90), priorTxid: "b".repeat(64), priorHeight: 4 };
const receipt = {
  txid: "a".repeat(64), memos: [memo], amount: 0.18, status: "confirmed", type: "received",
  confirmations: 3, blockheight: 98, poolsReceived: ["orchard"],
};
const parse = (value) => parseImport(JSON.stringify(value));
function check(delta = {}, others = [], claim = {}) {
  const row = { ...receipt, ...delta };
  return reconcile("test", row, [row, ...others], parse({ ...acceptance, ...claim }), 100, 100);
}

test("flat request with all prior fields or none and separate acceptance format", () => {
  assert.deepEqual(parse(request), request);
  assert.deepEqual(parse({ ...request, ...binding }), { ...request, binding });
  assert.deepEqual(parse(acceptance), acceptance);
  for (const patch of [{ priorAddress: binding.priorAddress }, { priorHeight: 1 }, { ...binding, priorHeight: 0 },
    { ...binding, priorAddress: "u1abc" }, { ...binding, priorTxid: "tx" }, { name: "ari.zcash" },
    { name: "Ari" }, { chain: "main" }, { chain: "regtest" }, { accepted: true }]) {
    assert.equal(parse({ ...request, ...patch }), undefined);
  }
});

test("reject malformed or misleading files, duplicate keys, extra fields and near-miss locators", () => {
  const suffix = JSON.stringify(acceptance).slice(1);
  assert.equal(parseImport('{"chain":"main",' + suffix), undefined);
  assert.equal(parseImport('{"cha\\u0069n":"main",' + suffix), undefined);
  assert.equal(parseImport(" ".repeat(8192) + JSON.stringify(acceptance)), undefined);
  assert.equal(parseImport("{"), undefined);
  for (const patch of [{ accepted: "true" }, { accepted: false }, { title: "a\u202Eb" }, { extra: {} },
    { amountZat: 18000000 }, { amountZat: "0" }, { amountZat: "01" }, { amountZat: "0.18" },
    { amountZat: "2100000000000001" }, { amountZat: "1e5" }]) {
    assert.equal(parse({ ...acceptance, ...patch }), undefined);
  }
  for (const value of [memo.toUpperCase(), memo.slice(1), memo.slice(0, -1), memo + "\n", memo + "0", " " + memo, [memo]]) {
    assert.equal(parse({ ...acceptance, memo: value }), undefined);
    assert.notEqual(check({ memos: [value] }), "matched");
  }
});

test("positive result compares only exact incoming shielded value at synchronized tip", () => {
  assert.equal(check(), "matched");
  assert.equal(check({ poolsReceived: ["sapling"] }), "matched");
  assert.equal(check({ amount: 0.18000001 }), "amount");
  assert.equal(check({ amount: 0.179999999 }), "amount");
  assert.equal(check({}, [], { amountZat: "18000001" }), "amount"); // One zatoshi is enough.
  assert.equal(taz("18000001"), "0.18000001 TAZ");
  assert.equal(taz("18000000"), "0.18 TAZ");
  assert.equal(taz("100000000"), "1 TAZ");
  assert.equal(taz("1"), "0.00000001 TAZ");
});

test("wrong chain, direction, unconfirmed or failed transfer and stale history fail closed", () => {
  for (const chain of ["main", "regtest", undefined]) {
    assert.equal(reconcile(chain, receipt, [receipt], acceptance, 100, 100), "invalid");
  }
  for (const type of ["sent", "send-to-self", "shield", "swap", "unknown"]) assert.equal(check({ type }), "direction");
  for (const status of ["calculated", "transmitted", "mempool", "unknown"]) assert.equal(check({ status }), "pending");
  assert.equal(check({ status: "failed" }), "failed");
  assert.equal(check({ confirmations: 2 }), "pending");
  assert.equal(check({ blockheight: 99 }), "unsynced");
  assert.equal(reconcile("test", receipt, [receipt], acceptance, 100, 101), "unsynced");
  assert.equal(reconcile("test", receipt, [], acceptance, 100, 100), "ambiguous");
  assert.equal(check({ poolsReceived: ["transparent"] }), "pool");
  assert.equal(check({ poolsReceived: undefined }), "pool");
});

test("reject missing or ambiguous memo including competing rows outside the visible page", () => {
  assert.equal(check({ memos: undefined }), "missing");
  assert.equal(check({ memos: [memo, "note"] }), "ambiguous");
  assert.equal(check({}, [{ ...receipt, txid: "c".repeat(64), status: "mempool" }]), "ambiguous");
  assert.equal(check({}, [{ ...receipt, memos: [] }]), "ambiguous");
  assert.equal(reconcile("test", receipt, [receipt, receipt], acceptance, 100, 100), "ambiguous");
});

test("a freelancer's name file is read strictly and never as a request or an acceptance", () => {
  const statement = { kind: "workproof.binding.v1", chain: "test", name: "ari", ...binding };
  const read = (value) => parseStatement(typeof value === "string" ? value : JSON.stringify(value));
  assert.deepEqual(read(statement), statement);
  assert.deepEqual(read(JSON.stringify(statement, null, 2) + "\n"), statement);
  assert.equal(parse(statement), undefined);
  for (const value of [request, { ...request, ...binding }, acceptance]) assert.equal(read(value), undefined);
  for (const patch of [{ chain: "main" }, { name: "Ari" }, { name: "ari.zcash" }, { priorHeight: 0 }, { priorTxid: "x" },
    { priorAddress: "u1" + "a".repeat(90) }, { note: "extra" }, { kind: "workproof.request.v1" }]) {
    assert.equal(read({ ...statement, ...patch }), undefined);
  }
  assert.equal(read('{"name":"mika",' + JSON.stringify(statement).slice(1)), undefined);
  // The same three fields complete a request, so the marketplace can carry them.
  assert.deepEqual(parse({ ...request, ...binding }).binding, binding);
});
