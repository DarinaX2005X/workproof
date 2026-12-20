import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify as verifyWithNode } from 'node:crypto';
import {
  generateKey, id, createRequest, issueAcceptance, signStatus, present, verifyPresentation,
  parseJSON, validatePacket, validateStatuses, validatePins, validateRequest
} from './core.mjs';

const DAY = 86_400_000;
// A deterministic clock, fresh independent application keys on every run.
const now = Date.UTC(2026,11,20,12);
const transfer = obj => parseJSON(new TextEncoder().encode(JSON.stringify(obj,null,2)));

async function fixture() {
  const [issuer,status,holder] = await Promise.all([generateKey(),generateKey(),generateKey()]);
  const identity = {issuer:'sample-press',keyVersion:1};
  const pin = {...identity,label:'Sample Press',source:'Independent publisher channel',
    publicKey:issuer.publicKey,statusKey:status.publicKey};
  const pins = [pin], list = id();
  const issue = (override = {}, pair = issuer) => issueAcceptance({
    ...identity,label:pin.label,name:'sample.zcash',holder:holder.publicKey,
    engagement:id(),milestone:id(),title:'Reading progress',work:'Web development',
    period:'December 2026',issuedAt:now - 2 * DAY,list,...override
  },pair);
  const [first,second] = await Promise.all([issue(),issue({title:'Playback controls'})]);
  const records = [first,second];
  const snapshot = (items = records, override = {}, signer = status) => signStatus({
    ...identity,list,revision:1,issuedAt:now-1000,
    entries:items.map(a => ({slot:a.payload.slot,status:'active'})),...override
  },signer);
  const request = createRequest('Buyer Desk',now);
  const packet = await present(records,request,[holder]);
  const options = {now,pins,statuses:[await snapshot()],request};
  const review = (extra = {}, input = packet) => verifyPresentation(input,{...options,...extra});
  return {issuer,status,holder,pin,issue,snapshot,records,request,packet,options,review};
}

test('three private roles exchange only the selected public data as UTF-8 JSON',async () => {
  const x = await fixture();
  const other = await x.issue({title:'Unannounced client'});
  // Trust file, status file and verifier request arrive independently.
  const packet = await present(transfer(x.records),transfer(x.request),[x.holder]);
  const result = await verifyPresentation(transfer(packet),{
    pins:transfer([x.pin]),statuses:transfer(x.options.statuses),request:x.request,now
  });
  assert.equal(result.valid,2);
  assert.equal(result.control,true);
  assert.deepEqual(result.repeats,[{issuer:x.pin.issuer,label:x.pin.label,engagements:2}]);
  assert.equal(result.findings[0].asOf,now-1000);
  assert.equal(result.findings[0].record.statement,'Work accepted');
  const serialized = JSON.stringify(packet);
  assert.doesNotMatch(serialized,/privateKey|spend|viewingKey|invoice|amount|address|txid|memo|Unannounced|statuses|pins|paymentObserved/);
  assert.ok(!serialized.includes(other.payload.slot));
  assert.doesNotMatch(JSON.stringify(result.state),/Buyer Desk|Reading progress|Playback controls|sample.zcash/);
  for (const pair of [x.issuer,x.status,x.holder]) {
    assert.equal(pair.privateKey.extractable,false);
    await assert.rejects(crypto.subtle.exportKey('pkcs8',pair.privateKey));
  }
});

test('a second standard verifier accepts the exact signature across JSON field reordering',async () => {
  const {packet,pin,review} = await fixture();
  const [item] = packet.records;
  const key = createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:pin.publicKey},format:'jwk'});
  const bytes = Buffer.from(JSON.stringify(item.payload,Object.keys(item.payload).sort()));
  assert.ok(verifyWithNode(null,bytes,key,Buffer.from(item.signature,'base64url')));
  item.payload = Object.fromEntries(Object.entries(item.payload).reverse());
  assert.equal((await review()).control,true);
});

test('no trust, forged issuer, changed label, wrong purpose or key window cannot authorize a claim',async () => {
  const x = await fixture();
  const stranger = await generateKey();
  for (const [pins,status] of [
    [[], 'unknown-issuer'],
    [[{...x.pin,publicKey:stranger.publicKey}],'invalid-signature'],
    [[{...x.pin,keyVersion:2}],'unknown-issuer'],
    [[{...x.pin,label:'Other Press'}],'issuer-mismatch'],
    [[{...x.pin,validFrom:now - DAY}],'issuer-mismatch'],
    [[{...x.pin,statusKey:stranger.publicKey}],'unknown-status']
  ]) {
    const result = await x.review({pins});
    assert.equal(result.valid,0);
    assert.equal(result.findings[0].status,status);
    assert.deepEqual(result.repeats,[]);
  }
  assert.throws(()=>validatePins([x.pin,x.pin]));
  assert.throws(()=>validatePins([{...x.pin,statusKey:x.pin.publicKey}]));
  await assert.rejects(x.issue({holder:x.issuer.publicKey}));
  await assert.rejects(x.issue({spendingKey:'forbidden'}));
  await assert.rejects(x.issue({memo:'forbidden'}));
});

test('a newly pinned issuer version can continue an authority, a reused name cannot',async () => {
  const x = await fixture();
  const successor = await generateKey();
  const rotated = await x.issue({keyVersion:2,name:'updated.zcash'},successor);
  const records = [x.records[0],rotated];
  const packet = await present(records,x.request,[x.holder]);
  const statuses = [await x.snapshot(records)];
  const pin = {...x.pin,keyVersion:2,publicKey:successor.publicKey};
  const unknown = await x.review({statuses},packet);
  assert.equal(unknown.valid,1);
  assert.equal(unknown.repeats.length,0);
  const result = await x.review({pins:[x.pin,pin],statuses},packet);
  assert.equal(result.repeats[0].engagements,2);
  const newOwner = await x.issue({issuer:'new-owner',name:'sample.zcash'},successor);
  const another = await present([x.records[0],newOwner],x.request,[x.holder]);
  const freshList = await x.snapshot([newOwner],{issuer:'new-owner'});
  const separate = await x.review({pins:[x.pin,{...pin,keyVersion:1,issuer:'new-owner'}],
    statuses:[...x.options.statuses,freshList]},another);
  assert.equal(separate.valid,2);
  assert.deepEqual(separate.repeats,[]);
});

test('duplicates, reissues and several milestones never create extra engagements',async () => {
  const x = await fixture();
  const [first] = x.records;
  const milestone = await x.issue({engagement:first.payload.engagement});
  const replacement = await x.issue({engagement:first.payload.engagement,milestone:first.payload.milestone});
  const statuses = [await x.snapshot([first,milestone,replacement])];
  const multiple = await x.review({statuses},await present([first,first,milestone],x.request,[x.holder]));
  assert.equal(multiple.valid,2);
  assert.equal(multiple.findings[1].status,'duplicate');
  assert.deepEqual(multiple.repeats,[]);
  const conflict = await x.review({statuses},await present([first,replacement],x.request,[x.holder]));
  assert.equal(conflict.valid,0);
  assert.deepEqual(conflict.findings.map(f=>f.status),['conflict','conflict']);
  const entries = [{slot:first.payload.slot,status:'superseded'},{slot:replacement.payload.slot,status:'active'}];
  const refreshed = await x.review({statuses:[await x.snapshot([],{entries,revision:2})]},await present([first,replacement]));
  assert.equal(refreshed.valid,1);
  assert.equal(refreshed.findings[0].status,'superseded');
});

test('all holder responses bind one fresh buyer request and the entire ordered selection',async () => {
  const x = await fixture();
  const pair = await generateKey();
  const other = await x.issue({holder:pair.publicKey});
  const items = [x.records[0],other];
  const statuses = [await x.snapshot(items)];
  await assert.rejects(present(items,x.request,[x.holder]));
  const packet = await present(items,x.request,[x.holder,pair]);
  const reviewed = await x.review({statuses},packet);
  assert.equal(reviewed.valid,2);
  assert.equal(reviewed.control,true);
  assert.equal(reviewed.repeats.length,0);
  for (const edit of [
    p=>p.records.reverse(),
    p=>p.records.pop(),
    p=>p.responses.pop(),
    p=>{p.responses[0] = p.responses[1];},
    p=>{p.records[1].payload.title = 'Changed';}
  ]) {
    const copy = transfer(packet);
    edit(copy);
    const result = await x.review({statuses},copy);
    assert.equal(result.reason,'invalid-response');
    assert.deepEqual(result.state.used,[]);
  }
  const altered = transfer(x.packet);
  altered.records[0].payload.title = 'An unrelated job';
  const result = await x.review({},altered);
  assert.equal(result.control,false);
  assert.equal(result.valid,1);
  assert.equal(result.findings[0].status,'invalid-signature');
});

test('reader controls audience, challenge, consumption and local clock',async () => {
  const x = await fixture();
  const {state} = await x.review();
  assert.equal((await x.review({state:transfer(state)})).reason,'replay');
  assert.equal((await x.review({request:null})).reason,'not-requested');
  assert.equal((await x.review({request:createRequest('Buyer Desk',now)})).reason,'wrong-request');
  assert.equal((await x.review({request:{...x.request,audience:'Another buyer'}})).reason,'wrong-request');
  assert.equal((await x.review({now:now-1})).reason,'expired');
  assert.equal((await x.review({now:now+15*60_000})).reason,'expired');
  assert.equal((await x.review({},await present(x.records))).valid,2);
  assert.throws(()=>validateRequest({...x.request,expiresAt:now+DAY}));
});

test('coverage, signature, status age and claim time are independent',async () => {
  const x = await fixture();
  const [first] = x.records;
  const changed = transfer(x.options.statuses[0]);
  changed.payload.revision++;
  for (const [status,expected] of [
    [changed,'unknown-status'],
    [await x.snapshot([]),'unknown-status'],
    [await x.snapshot([first],{issuedAt:now+3*60_000}),'unknown-status'],
    [await x.snapshot([first],{issuedAt:now-3*DAY}),'unknown-status'],
    [await x.snapshot([first],{issuedAt:now+60_000}),'active'],
    [await x.snapshot([first],{nextUpdate:now}),'stale']
  ]) {
    const result = await x.review({statuses:[status]});
    assert.equal(result.findings[0].status,expected);
    assert.equal(result.findings[1].status,'unknown-status');
  }
  const records = [await x.issue({issuedAt:now+3*60_000}),await x.issue({expiresAt:now})];
  const result = await x.review({},await present(records));
  assert.deepEqual(result.findings.map(f=>f.status),['future','expired']);
});

test('a list counts for the time its client signed, at most thirty days, and a newer list always wins',async () => {
  const x = await fixture();
  const old = x.options.statuses[0].payload;
  assert.equal(old.nextUpdate - old.issuedAt,30 * DAY);
  await assert.rejects(x.snapshot(x.records,{nextUpdate:old.issuedAt + 30 * DAY + 1}),/too long/);
  const forever = structuredClone(x.options.statuses[0]);
  forever.payload.nextUpdate += DAY;
  assert.throws(() => validateStatuses([forever]),/too long/);
  assert.equal((await x.review({now:old.nextUpdate - 1,request:null})).valid,2);
  const month = await x.review({now:old.nextUpdate,request:null});
  assert.equal(month.valid,0);
  assert.ok(month.findings.every(f => f.status === 'stale' && f.asOf === old.issuedAt));
  const shorter = await x.review({request:null,now:now + 2 * DAY,statuses:[await x.snapshot(x.records,{nextUpdate:now + DAY})]});
  assert.ok(shorter.findings.every(f => f.status === 'stale'));
  const later = now + 10 * DAY;
  const entries = transfer(x.options.statuses[0].payload.entries);
  entries[0].status = 'revoked';
  const newer = await x.snapshot([],{entries,revision:2,issuedAt:later - 1000});
  for (const statuses of [[newer],[x.options.statuses[0],newer],[newer,x.options.statuses[0]]]) {
    const result = await x.review({now:later,request:null,statuses});
    assert.deepEqual(result.findings.map(f => f.status),['revoked','active']);
  }
});

test('each statement verifies, including the first wording, and nothing else does',async () => {
  const x = await fixture();
  const records = await Promise.all(['Work accepted','Work accepted and paid in TAZ on the Zcash testnet','Work accepted and paid in ZEC']
    .map(statement => x.issue({statement})));
  const result = await x.review({statuses:[await x.snapshot(records)]},await present(records));
  assert.equal(result.valid,3);
  await assert.rejects(x.issue({statement:'Work accepted and paid in USD'}));
});

test('signed high-water marks and withdrawals survive offline checks and renewed presentations',async () => {
  const x = await fixture();
  const entries = transfer(x.options.statuses[0].payload.entries);
  entries[0].status = 'revoked';
  const withdrawal = await x.snapshot([],{entries,revision:2});
  const revoked = await x.review({statuses:[withdrawal]});
  assert.equal(revoked.findings[0].status,'revoked');
  const state = transfer(revoked.state);
  for (const [statuses,other] of [
    [[], 'unknown-status'],
    [x.options.statuses,'rollback'],
    [[await x.snapshot(x.records,{revision:3})],'active']
  ]) {
    const request = createRequest('New buyer',now);
    const result = await x.review({state,statuses,request},await present(x.records,request,[x.holder]));
    assert.ok(result.control);
    assert.equal(result.findings[0].status,'revoked');
    assert.equal(result.findings[1].status,other);
    assert.deepEqual(result.repeats,[]);
  }
  const conflict = await x.review({state,statuses:[await x.snapshot(x.records,{revision:2})]});
  assert.equal(conflict.findings[1].status,'conflict');
  assert.equal((await x.review({state:conflict.state,statuses:[withdrawal]})).findings[1].status,'conflict');
});

test('bounded JSON, scheme, network, pin and status schemas fail closed',async () => {
  const x = await fixture();
  for (const data of [
    '{"a":1,"a":2}', '{"n":{"nested":true,"n\\u0065sted":false}}',
    '[[[[[[[[[[[[[0]]]]]]]]]]]]]', '1e4', '1.0', '9007199254740992', new Uint8Array([255])
  ]) assert.throws(()=>parseJSON(data));
  assert.deepEqual(parseJSON('{"a":"colon : and \\"quotes\\""}'),{a:'colon : and "quotes"'});
  assert.throws(()=>parseJSON('"👍"',5));
  for (const edit of [
    p=>{p.v=2;}, p=>{p.network='mainnet';}, p=>{p.records[0].payload.network='mainnet';},
    p=>{p.records[0].payload.title = 'Hidden\u202eorder';}, p=>{p.records[0].payload.type='status';},
    p=>{p.records[0].publicKey=x.pin.publicKey;}, p=>{p.records[0].payload.txid='local';},
    p=>{p.pins=[x.pin];}, p=>{p.records = Array(33).fill(p.records[0]);}
  ]) {
    const packet = transfer(x.packet);
    edit(packet);
    assert.throws(()=>validatePacket(packet));
  }
  assert.throws(()=>validateStatuses(x.packet.records));
  await assert.rejects(x.snapshot([x.records[0],x.records[0]]));
});

test('two different snapshots at the same revision fail closed in either order',async () => {
  const x = await fixture();
  const earlier = await x.snapshot(x.records,{issuedAt:now-2000});
  const [later] = x.options.statuses;
  for (const statuses of [[earlier,later],[later,earlier]]) {
    const result = await x.review({statuses});
    assert.equal(result.valid,0);
    assert.equal(result.findings[0].status,'conflict');
    const next = await x.snapshot(x.records,{revision:2});
    const resolved = await x.review({statuses:[next],state:result.state});
    assert.equal(resolved.valid,2);
    assert.equal(resolved.reason,'replay');
  }
});
