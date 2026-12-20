import assert from "node:assert/strict";
import test from "node:test";
import { createReview, live, exactOutput, lifetimeMs } from "./guard.ts";
import authorization from "../../../public/workproof-authorization.cjs";

const wallet = { id: 41, chain_name: "test", fileName: "test-only", uri: "test-server" };
const binding = { priorAddress: "utest1" + "a".repeat(80), priorTxid: "1".repeat(64), priorHeight: 31 };
const request = { name: "ari", chain: "test", amountZat: "18000000", memo: "WP1:" + "3".repeat(32) };
const token = "f".repeat(36);
const handoff = { request, binding, wallet, server: wallet.uri, height: 100, issuedAt: 5000, token };
const state = { wallet, chain: "test", server: wallet.uri, height: 100, ready: true };
const outputs = [{ address: binding.priorAddress, amount: 18000000, memo: request.memo }];
const output = JSON.stringify(outputs);
const ok = { ok: true, observedAt: 5001, syncedHeight: 100, state: "matched" };
const review = (observe = async () => ok, current = () => state) =>
  createReview(handoff, current, observe, () => 5001);

test("fee quote, actual proposal and confirmation each require a fresh complete binding match", async () => {
  const seen = [];
  const flow = review(async (input) => { seen.push(input); return ok; });
  await flow.quote(outputs);
  const guard = flow.authorize(10000);
  await guard.beforeProposal(outputs, wallet);
  await guard.beforeConfirmation(outputs, wallet, 10000);
  assert.deepEqual(seen, Array(3).fill({chain:"test",name:"ari",...binding}));
  await assert.rejects(guard.beforeConfirmation(outputs, wallet, 10000));
  assert.throws(() => flow.authorize(10000));
});

test("no stale session or altered transaction shape survives", async () => {
  for (const change of [{ chain:"main" }, {ready:false}, {height:1}, {wallet:null}, {server:"different"},
    ...[{ id:3 }, {chain_name:"regtest"}, {uri:"other"}, {fileName:"other"}].map(w=>({wallet:{...wallet,...w}}))]) {
    assert.equal(live(handoff, {...state,...change}, 5001),false);
  }
  for (const now of [4999,5000+lifetimeMs]) assert.equal(live(handoff,state,now),false);
  for (const patch of [{amount:1},{amount:18000000.1},{address:"utest1changed"},{memo:request.memo+" "},{foo:true}]) {
    assert.equal(exactOutput(handoff,[{...outputs[0],...patch}]),false);
  }
  assert.equal(exactOutput(handoff,outputs.concat(outputs)),false);
  await assert.rejects(review().authorize(10).beforeProposal(outputs,{...wallet,id:45}));
  await assert.rejects(review().authorize(10).beforeConfirmation(outputs,wallet,10));
});

test("fee drift, unknown fee, changed registry and lookup failures block subsequent steps", async () => {
  for (const fee of [undefined, null, 10001, "10000", 0]) {
    const guard = review().authorize(10000);
    await guard.beforeProposal(outputs,wallet);
    await assert.rejects(guard.beforeConfirmation(outputs,wallet,fee));
    await assert.rejects(guard.beforeConfirmation(outputs,wallet,10000));
  }
  for (const response of [{ok:false,reason:"changed"},{...ok,state:"observed"},{...ok,syncedHeight:99},
    {...ok,observedAt:5000},{...ok,observedAt:5002},undefined]) {
    const flow = review(async()=>response);
    await assert.rejects(flow.quote(outputs));
    assert.throws(()=>flow.authorize(10));
    const guard = review(async()=>response).authorize(10);
    await assert.rejects(guard.beforeProposal(outputs,wallet));
    let first = true;
    const second = review(async()=>{ if(first){first=false;return ok;} return response; }).authorize(10);
    await second.beforeProposal(outputs,wallet);
    await assert.rejects(second.beforeConfirmation(outputs,wallet,10));
  }
  await assert.rejects(review(async()=>{throw new Error("offline");}).quote(outputs));
});

test("wallet switch during asynchronous recheck invalidates pending authorization", async () => {
  let current = state;
  const flow = review(async()=>{current={...state,wallet:null};return ok;},()=>current);
  await assert.rejects(flow.authorize(1).beforeProposal(outputs,wallet));
  current=state;
  assert.throws(()=>flow.authorize(1));
});

test("authorization remains isolated by proposal, sender, token, session and time", async () => {
  let now = 1000;
  const auth=authorization(120000,()=>now);
  const permit=()=>auth.authorize(4,token,output,auth.session());
  const inert=async()=>{};
  assert.equal(auth.take(4,undefined),false);
  assert.ok(permit());
  await assert.rejects(auth.propose(4,token,"[]",inert));
  await assert.rejects(auth.propose(5,token,output,inert));
  await auth.propose(4,token,output,inert);
  assert.throws(()=>auth.take(4,undefined));
  assert.throws(()=>auth.take(5,token));
  assert.equal(auth.take(4,token),true);
  assert.throws(()=>auth.take(4,token));
  assert.ok(permit());
  await auth.propose(4,token,output,inert);
  now+=120000;
  assert.throws(()=>auth.take(4,token));
  assert.equal(auth.clear(4,token),true);
  const session=auth.session();
  auth.reset();
  assert.equal(auth.authorize(4,token,output,session),false);
  assert.ok(permit());
  await auth.propose(4,token,output,inert);
  await auth.propose(4,undefined,"ordinary",inert);
  assert.throws(()=>auth.take(4,token));
  assert.equal(auth.clear(4,token),false);
  assert.equal(auth.take(4,undefined),false);
});

test("changed amount or a competing proposal cannot replace the authorized output", async () => {
  const auth = authorization(120000,()=>1000);
  assert.equal(auth.authorize(4,token,JSON.stringify([{...outputs[0],address:"u1wrong"}]),auth.session()),false);
  assert.ok(auth.authorize(4,token,output,auth.session()));
  await assert.rejects(auth.propose(4,token,JSON.stringify([{...outputs[0],amount:1}]),async()=>{}));
  let finish;
  const pending=auth.propose(4,token,output,()=>new Promise(resolve=>{finish=resolve;}));
  await assert.rejects(auth.propose(4,undefined,"other",async()=>{}));
  assert.throws(()=>auth.take(4,token));
  finish();
  await pending;
  auth.reset();
  assert.throws(()=>auth.take(4,token));
});

test("review is closed if canceled or the observed registry height rolls back", async () => {
  let finish;
  const flow=review(()=>new Promise(resolve=>{finish=resolve;}));
  const pending=flow.quote(outputs);
  flow.close();
  finish(ok);
  await assert.rejects(pending);
  let height=102;
  const receipt=review(async()=>({...ok,syncedHeight:height--})).authorize(10000);
  await receipt.beforeProposal(outputs,wallet);
  await assert.rejects(receipt.beforeConfirmation(outputs,wallet,10000));
});
