import assert from "node:assert/strict";
import test from "node:test";
import {
  createNameGuard, createReview, exactOutput, reviewName, sameSession, LAG_BLOCKS, PAUSE_MS, RETRY_MS, WAIT_MS,
} from "./guard.ts";
import authorization from "../../../public/workproof-authorization.cjs";

const wallet = { id: 41, chain_name: "test", fileName: "test-only", uri: "test-server" };
const binding = { priorAddress: "utest1" + "a".repeat(80), priorTxid: "1".repeat(64), priorHeight: 31 };
const request = { name: "ari", chain: "test", amountZat: "18000000", memo: "WP1:" + "3".repeat(32) };
const token = "f".repeat(36);
const handoff = { request, binding, wallet, server: wallet.uri, height: 98, issuedAt: 5000, token };
const base = { wallet, chain: "test", server: wallet.uri, height: 100 };
const outputs = [{ address: binding.priorAddress, amount: 18000000, memo: request.memo }];
const output = JSON.stringify(outputs);
const key = (name) => (error) => error.notice?.key === name;

/** A review on a clock of its own. The registry is behind, unsynced or down until `answer` says otherwise. */
function rig(answer = () => ({}), state = { ...base }) {
  const world = { time: 5000, state, asked: [], told: [], slept: 0 };
  const now = () => world.time;
  const sleep = async (ms) => { world.time += ms; world.slept += ms; };
  const resolve = async (input) => {
    world.asked.push(input);
    const height = Math.max(world.state.height, input.minHeight);
    const reply = await answer(world, input);
    return { ok: true, state: "matched", observedAt: world.time, syncedHeight: height, ...reply };
  };
  const onWait = (notice) => world.told.push(notice?.key);
  return { world, clock: { now, sleep, onWait }, review: createReview(handoff, () => world.state, resolve, { now, sleep, onWait }) };
}
const no = (reason, more) => ({ ok: false, reason, ...more });
async function send(review, fee = 10000, ...reported) {
  const guard = review.authorize(fee);
  await guard.beforeProposal(outputs, wallet);
  await guard.beforeConfirmation(outputs, wallet, reported.length ? reported[0] : fee);
}

test("quote, proposal and broadcast each compare the whole binding, the last one at the known tip", async () => {
  const { world, review } = rig();
  await review.quote(outputs);
  await send(review);
  assert.deepEqual(world.asked.map(({ minHeight, ...input }) => input), Array(3).fill({ chain: "test", name: "ari", ...binding }));
  assert.deepEqual(world.asked.map((input) => input.minHeight), [100 - LAG_BLOCKS, 100, 100]);
  // A broadcast was started, so this request never pays twice.
  assert.throws(() => review.authorize(10000), key("workproof.stop-used"));
  review.reopen();
  await assert.rejects(review.quote(outputs), key("workproof.stop-used"));
});

for (const stage of ["quote", "proposal", "broadcast"]) {
  test(`one block arriving at the ${stage} is waited for and the payment goes on`, async () => {
    let step = 0;
    const at = { quote: 1, proposal: 2, broadcast: 3 }[stage];
    const { world, review } = rig((w) => {
      step += 1;
      if (step === at) { w.state = { ...w.state, height: 101 }; return no("behind", { syncedHeight: 100 }); }
    });
    await review.quote(outputs);
    await send(review);
    assert.equal(world.asked.length, 4);
    assert.equal(world.slept, RETRY_MS);
    assert.deepEqual(world.told.filter(Boolean), ["zns-check.wait-behind"]);
    assert.equal(world.told.at(-1), undefined);
  });
}

test("the final check never accepts an answer below the tip known when it began", async () => {
  const { world, review } = rig((w) => (w.asked.length > 2 ? { syncedHeight: 99 } : {}));
  await review.quote(outputs);
  await assert.rejects(send(review), key("zns-check.stop-unavailable"));
  assert.ok(world.asked.length > 3);
});

test("new blocks during a wait do not move the height that is waited for", async () => {
  const { world, review } = rig((w) => {
    w.state = { ...w.state, height: w.state.height + 1 };
    return w.asked.length < 4 ? no("behind") : { syncedHeight: 98 };
  });
  await review.quote(outputs);
  assert.deepEqual(world.asked.map((input) => input.minHeight), [98, 98, 98, 98]);
});

test("a registry that stays unsynced or silent stops this attempt, and a later one succeeds", async () => {
  for (const reason of ["unsynced", "network", "malformed", "behind"]) {
    let down = false;
    const { world, review } = rig(() => (down ? no(reason) : {}));
    await review.quote(outputs);
    down = true;
    await assert.rejects(send(review), (error) => key("zns-check.stop-unavailable")(error) && !error.final);
    assert.ok(world.slept > 0 && world.slept <= WAIT_MS);
    assert.equal(review.closed(), undefined);
    down = false;
    await review.quote(outputs);
    await send(review);
  }
  const { review } = rig(() => { throw new Error("offline"); });
  await assert.rejects(review.quote(outputs), key("zns-check.stop-unavailable"));
});

test("an answer that is old, from the future, of another kind or without a height is not used", async () => {
  for (const reply of [{ observedAt: 4999 }, { observedAt: 9e9 }, { observedAt: undefined }, { state: "observed" },
    { syncedHeight: undefined }, { syncedHeight: "100" }, { syncedHeight: 97 }]) {
    const { review } = rig(() => reply);
    await assert.rejects(review.quote(outputs), key("zns-check.stop-unavailable"), JSON.stringify(reply));
  }
});

test("a registry that goes back below a height already seen is waited for", async () => {
  const { world, review } = rig((w) => (w.asked.length === 1 ? { syncedHeight: 120 } : {}));
  await review.quote(outputs);
  await send(review);
  assert.deepEqual(world.asked.map((input) => input.minHeight), [98, 120, 120]);
});

test("a real change closes the request at any stage and keeps its reason", async () => {
  const changes = [
    [no("changed", { what: "address" }), "zns-check.stop-address"],
    [no("changed", { what: "registration" }), "workproof.stop-registration"],
    [no("expired"), "zns-check.stop-expired"],
    [no("not-found"), "zns-check.stop-gone"],
    [no("unpayable"), "workproof.stop-unpayable"],
  ];
  for (const [reply, expected] of changes) {
    for (const stage of [1, 2, 3]) {
      const { world, review } = rig((w) => (w.asked.length === stage ? reply : {}));
      const run = async () => { await review.quote(outputs); await send(review); };
      await assert.rejects(run(), (error) => key(expected)(error) && error.final);
      assert.equal(world.asked.length, stage);
      assert.equal(world.slept, 0);
      review.reopen();
      await assert.rejects(review.quote(outputs), key(expected));
      assert.throws(() => review.authorize(10000), key(expected));
    }
  }
});

test("an unclear record, another registry or an oversized list stops the attempt without waiting", async () => {
  for (const [reason, expected] of [["ambiguous", "unclear"], ["registry", "registry"], ["too-large", "too-large"]]) {
    const { world, review } = rig(() => no(reason));
    await assert.rejects(review.quote(outputs), (error) => key("zns-check.stop-" + expected)(error) && !error.final);
    assert.equal(world.slept, 0);
  }
});

test("another wallet, server or network closes the request, also while the registry is being asked", async () => {
  const switches = [{ wallet: null }, { chain: "main" }, { server: "different" }, { server: "" },
    ...[{ id: 3 }, { chain_name: "regtest" }, { uri: "other" }, { fileName: "other" }].map((w) => ({ wallet: { ...wallet, ...w } }))];
  for (const change of switches) {
    assert.equal(sameSession(handoff, { ...base, ...change }), false);
    const { review } = rig((w) => { w.state = { ...base, ...change }; });
    await assert.rejects(review.quote(outputs), (error) => key("workproof.stop-switched")(error) && error.final);
  }
  const { review } = rig();
  await assert.rejects(review.authorize(10).beforeProposal(outputs, { ...wallet, id: 45 }), key("workproof.stop-switched"));
});

test("a different amount, address, memo or number of outputs closes the request before any question", async () => {
  const altered = [[], outputs.concat(outputs), ...[{ amount: 1 }, { amount: 18000000.1 }, { address: "utest1changed" },
    { memo: request.memo + " " }, { foo: true }].map((patch) => [{ ...outputs[0], ...patch }])];
  for (const rows of altered) {
    assert.equal(exactOutput(handoff, rows), false);
    const { world, review } = rig();
    await assert.rejects(review.quote(rows), (error) => key("workproof.stop-altered")(error) && error.final);
    assert.equal(world.asked.length, 0);
  }
});

test("a different network fee returns to the review, and the new fee can be agreed", async () => {
  const { review } = rig();
  await review.quote(outputs);
  for (const fee of [undefined, null, 10001, "10000", 0]) {
    await assert.rejects(send(review, 10000, fee), (error) => key("workproof.stop-fee")(error) && !error.final);
  }
  await send(review, 10001);
  for (const fee of [0, -1, 1.5, NaN]) assert.throws(() => rig().review.authorize(fee), key("workproof.stop-replaced"));
});

test("steps cannot be skipped, repeated or shared between attempts", async () => {
  const { review } = rig();
  const first = review.authorize(10);
  await assert.rejects(first.beforeConfirmation(outputs, wallet, 10), key("workproof.stop-replaced"));
  const second = review.authorize(10);
  assert.throws(() => review.authorize(10), key("workproof.stop-replaced"));
  await assert.rejects(review.quote(outputs), key("workproof.stop-replaced"));
  await assert.rejects(first.beforeProposal(outputs, wallet), key("workproof.stop-replaced"));
  review.reopen();
  await assert.rejects(second.beforeProposal(outputs, wallet), key("workproof.stop-replaced"));
  await send(review, 10);
});

test("a newer quote replaces one that is still waiting", async () => {
  let release;
  const { review } = rig((w) => (w.asked.length === 1 ? new Promise((done) => { release = () => done({}); }) : {}));
  const older = review.quote(outputs);
  await new Promise((done) => setTimeout(done));
  await review.quote(outputs);
  release();
  await assert.rejects(older, key("workproof.stop-replaced"));
  await send(review);
});

test("a wallet that is syncing is waited for, with a limit, before the registry is asked", async () => {
  const pause = { key: "workproof.wait-wallet" };
  const { world, review } = rig(undefined, { ...base, pause });
  await assert.rejects(review.quote(outputs), (error) => key("workproof.stop-paused")(error) && !error.final);
  assert.equal(world.asked.length, 0);
  assert.equal(world.slept, PAUSE_MS);
  world.state = base;
  await review.quote(outputs);
});

test("closing while the registry is being asked discards its answer", async () => {
  let release;
  const { review } = rig(() => new Promise((done) => { release = () => done({}); }));
  const pending = review.quote(outputs);
  await new Promise((done) => setTimeout(done));
  review.close();
  release();
  await assert.rejects(pending, key("workproof.expired"));
});

test("the first look in History waits the same way and reports the same changes", async () => {
  const { clock, world } = rig();
  const replies = [no("unsynced"), no("behind"), { ok: true, observedAt: 5000 + 2 * RETRY_MS, syncedHeight: 98 }];
  assert.equal((await reviewName("ari.zcash", 100, async () => replies.shift(), clock)).syncedHeight, 98);
  assert.deepEqual(world.told, ["zns-check.wait-unsynced", "zns-check.wait-behind", undefined]);
  await assert.rejects(reviewName("ari.zcash", 100, async () => no("changed", { what: "address" }), clock),
    (error) => error.final && error.notice.params.name === "ari.zcash");
});

// Ordinary Send
const pin = { alias: "alice.zcash", name: "alice", address: "u1alice" };
const pay = [{ address: "u1alice", amount: 5 }, { address: "u1plain", amount: 6 }];
function nameRig(answer, pins = [pin]) {
  const { world, clock } = rig();
  world.calls = [];
  const ask = async (names, minHeight) => {
    world.calls.push({ names, minHeight });
    const reply = await answer(world);
    return reply.ok === false ? reply : { ok: true, observedAt: world.time, syncedHeight: minHeight, names: reply };
  };
  return { world, guard: createNameGuard(pins, { height: 100, ask, ...clock }) };
}
const alice = { alice: { ok: true, address: "u1alice" } };

test("a name that still leads to the address shown lets the payment through after one question", async () => {
  const { world, guard } = nameRig(() => alice, [pin, { ...pin, alias: "alice.zec" }]);
  await guard.beforeConfirmation(pay, null);
  assert.deepEqual(world.calls, [{ names: ["alice"], minHeight: 100 - LAG_BLOCKS }]);
  assert.equal(guard.token, undefined);
  assert.equal(guard.beforeProposal, undefined);
});

test("a moved, released, expired or unclear name stops an ordinary payment, checked before or not", async () => {
  const cases = [[{ ok: true, address: "u1other" }, "address"], [no("not-found"), "gone"], [no("expired"), "expired"],
    [no("ambiguous"), "unclear"]];
  for (const unchecked of [false, true]) {
    for (const [found, expected] of cases) {
      const { guard } = nameRig(() => ({ alice: found }), [{ ...pin, unchecked }]);
      await assert.rejects(guard.beforeConfirmation(pay, null), (error) =>
        key("zns-check.stop-" + expected)(error) && error.notice.params.name === "alice.zcash");
    }
  }
  const { world, guard } = nameRig(() => alice);
  await assert.rejects(guard.beforeConfirmation([{ address: "u1other", amount: 5 }], null), key("zns-check.stop-address"));
  assert.equal(world.calls.length, 0);
});

test("a late registry is waited for, and a silent one stops a name that was confirmed", async () => {
  const late = nameRig((w) => (w.calls.length < 3 ? no("behind") : alice));
  await late.guard.beforeConfirmation(pay, null);
  assert.equal(late.world.slept, 2 * RETRY_MS);
  const silent = nameRig(() => no("network"));
  await assert.rejects(silent.guard.beforeConfirmation(pay, null), key("zns-check.stop-unavailable"));
  assert.ok(silent.world.slept <= WAIT_MS);
});

test("a name the person agreed to pay unchecked is asked about once and never waited for", async () => {
  for (const reason of ["network", "behind", "registry", "too-large"]) {
    const { world, guard } = nameRig(() => no(reason), [{ ...pin, unchecked: true }]);
    await guard.beforeConfirmation(pay, null);
    assert.equal(world.calls.length, 1);
    assert.equal(world.slept, 0);
  }
  const bob = { alias: "bob.zec", name: "bob", address: "u1plain", unchecked: true };
  const { guard } = nameRig(() => no("network"), [pin, bob]);
  await assert.rejects(guard.beforeConfirmation(pay, null), (error) => error.notice.params.name === "alice.zcash");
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
