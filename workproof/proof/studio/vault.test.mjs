import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHolder,createIssuer,parseFile,presentTogether,unlockVault} from './vault.mjs';
import {createRequest,generateKey,id,issueAcceptance,signStatus,verifyPresentation} from '../core.mjs';

const secret = () => crypto.randomUUID();
const file = obj => new Blob([JSON.stringify(obj)],{type:'application/json'});
const viaFile = (obj,kind) => parseFile(file(obj),kind);
const acceptance = () => ({
  kind:'workproof.acceptance.v1', chain:'test', title:'Unreleased draft', accepted:true,
  amountZat:'18000000', memo:'WP1:' + crypto.randomUUID().replaceAll('-','')
});

async function pair(issuer='press') {
  const client = await createIssuer({issuer,label:'Publisher ' + issuer});
  const holder = await createHolder({issuer});
  const pins = await viaFile(client.pins(),'pins');
  const contact = await viaFile(holder.contact(),'contact');
  const offer = (extra = {}) => ({
    accepted:acceptance(),contact,confirmed:true,paid:true,title:'Reading controls',
    work:'Web development',period:'December 2026',...extra
  });
  const issue = async extra => viaFile(await client.issue(offer(extra)),'record');
  const snapshot = async () => viaFile(await client.snapshot(),'statuses');
  return {client,holder,pins,contact,offer,issue,snapshot};
}

async function restore(vault) {
  const password = secret();
  const encrypted = await viaFile(await vault.seal(password),'vault');
  vault.lock();
  return unlockVault(encrypted,password);
}

test('local files round-trip through independent issuer and holder vaults and a fresh buyer reader',async () => {
  const x = await pair();
  const first = await x.issue();
  const second = await x.issue({title:'Audio navigation'});
  const omitted = await x.issue({title:'Unselected survey'});
  const statuses = await x.snapshot();
  const {pins} = x;
  const holder = await restore(x.holder);
  assert.deepEqual(holder.contact(),x.contact);
  for (const record of [first,second,omitted]) {
    assert.equal(await holder.collect({record,pins,statuses,confirmed:true}),'added');
  }
  assert.equal(await holder.collect({record:first,pins,statuses,confirmed:true}),'duplicate');
  const restored = await restore(holder);
  assert.equal(restored.label,'Publisher press');
  const request = await viaFile(createRequest('Buyer desk'),'request');
  const issuances = [second,first].map(r => r.payload.issuance);
  const packet = await restored.present({issuances,request,audience:request.audience,confirmed:true});
  assert.deepEqual(packet.records,[second,first]);
  assert.equal(packet.responses.length,1);
  assert.doesNotMatch(JSON.stringify(packet),/Unreleased draft|Unselected survey|WP1:|18000000|pins|statuses|privateKey|ciphertext|locator|wrapper/);
  const result = await verifyPresentation(packet,{request,pins,statuses});
  assert.ok(result.control);
  assert.deepEqual(result.repeats,[{issuer:'press',label:'Publisher press',engagements:2}]);
  assert.equal((await verifyPresentation(packet,{request,pins,statuses,state:result.state})).reason,'replay');
  assert.equal((await verifyPresentation(packet,{request,statuses})).valid,0);
});

test('encrypted backups are randomized, authenticated and bounded, with no plaintext project or key',async () => {
  const x = await pair();
  const record = await x.issue();
  const password = secret();
  const first = await x.client.seal(password);
  const next = await x.client.seal(password);
  assert.notEqual(first.salt,next.salt);
  assert.notEqual(first.iv,next.iv);
  assert.notEqual(first.ciphertext,next.ciphertext);
  const encoded = JSON.stringify(first);
  assert.doesNotMatch(encoded,/Publisher|Unreleased draft|18000000|Reading controls|WP1:|issuer|privateKey/);
  assert.ok(!encoded.includes(password) && !encoded.includes(x.pins[0].publicKey));
  await assert.rejects(x.client.seal('too short'));
  await assert.rejects(x.client.seal('a'.repeat(513)));
  await assert.rejects(unlockVault(first,secret()),/Unable to unlock/);
  await assert.rejects(unlockVault({...first,iterations:1},password));
  await assert.rejects(unlockVault({...first,chain:'main'},password));
  await assert.rejects(unlockVault({...first,ciphertext:next.ciphertext},password),/Unable to unlock/);
  await assert.rejects(unlockVault({...first,iv:next.iv},password),/Unable to unlock/);
  const opened = await unlockVault(first,password);
  assert.deepEqual(opened.pins(),x.pins);
  assert.deepEqual(opened.records[0].record,record);
  assert.deepEqual(Object.keys(opened),[]);
  opened.lock();
  assert.throws(()=>opened.pins());
  await assert.rejects(opened.seal(password));
  await assert.rejects(opened.issue(x.offer()));
});

test('testnet approval requires the wallet shape, explicit consent and a separate relationship contact',async () => {
  const x = await pair();
  for (const patch of [{accepted:false},{memo:'WP1:short'},{chain:'main'},{title:''},{kind:'workproof.request.v1'},
    {amountZat:'01'},{amountZat:100},{amountZat:'2100000000000001'},{extra:true}]) {
    const accepted = {...acceptance(),...patch};
    await assert.rejects(viaFile(accepted,'accepted'));
    await assert.rejects(x.client.issue(x.offer({accepted})));
  }
  await assert.rejects(x.issue({confirmed:false}));
  await assert.rejects(x.issue({paid:undefined}));
  await assert.rejects(x.issue({contact:{...x.contact,issuer:'other'}}));
  await assert.rejects(x.issue({contact:{...x.contact,publicKey:x.pins[0].statusKey}}));
  await assert.rejects(x.issue({title:'Contains 18000000'}));
  await assert.rejects(x.issue({work:acceptance().memo}));
  await assert.rejects(viaFile({...x.contact,extra:'private'},'contact'));
  await assert.rejects(parseFile(new Blob(['{"kind":1,"kind":2}']),'record'));
  await assert.rejects(parseFile({size:2**22,arrayBuffer:()=>assert.fail()},'vault'));
  assert.equal(x.client.records.length,0);
  assert.throws(()=>x.client.contact());
  assert.throws(()=>x.holder.pins());
  await assert.rejects(x.holder.snapshot());
});

test('one opaque locator cannot create two claims and two milestones on a job cannot prove repeat work',async () => {
  const x = await pair();
  const original = x.offer();
  const first = await x.client.issue(original);
  const restored = await restore(x.client);
  assert.deepEqual(await restored.issue(original),first);
  await assert.rejects(restored.issue({...original,period:'January 2027'}));
  const sameAs = first.payload.issuance;
  const second = await restored.issue(x.offer({title:'Revised controls',sameAs}));
  assert.equal(second.payload.engagement,first.payload.engagement);
  assert.notEqual(second.payload.milestone,first.payload.milestone);
  const other = await createHolder({issuer:'press'});
  await assert.rejects(restored.issue(x.offer({sameAs,contact:other.contact()})));
  const statuses = await restored.snapshot(), pins = restored.pins();
  for (const record of [first,second]) await x.holder.collect({record,pins,statuses,confirmed:true});
  const request = createRequest('Buyer');
  const packet = await x.holder.present({request,audience:'Buyer',confirmed:true,
    issuances:[first.payload.issuance,second.payload.issuance]});
  const result = await verifyPresentation(packet,{request,pins,statuses});
  assert.equal(result.valid,2);
  assert.equal(result.repeats.length,0);
});

test('record edits, missing independent trust, untrusted status and wrong holder are rejected',async () => {
  const x = await pair();
  const record = await x.issue();
  const statuses = await x.snapshot();
  const args = {record,pins:x.pins,statuses,confirmed:true};
  const edited = structuredClone(record);
  edited.payload.title = 'Different work';
  const forged = structuredClone(statuses);
  forged[0].payload.revision += 1;
  for (const patch of [{record:edited},{confirmed:false},{pins:[]},{statuses:[]},{statuses:forged},
    {pins:[{...x.pins[0],publicKey:(await generateKey()).publicKey}]}]) {
    await assert.rejects(x.holder.collect({...args,...patch}));
  }
  const wrong = await createHolder({issuer:'press'});
  await assert.rejects(wrong.collect(args));
  assert.equal(x.holder.records.length,0);
  await x.holder.collect(args);
  const replacement = [{...x.pins[0],statusKey:(await generateKey()).publicKey}];
  await assert.rejects(x.holder.refresh({...args,pins:replacement}));
  const copy = x.holder.records;
  copy[0].record.payload.title = 'Modified externally';
  assert.equal(x.holder.records[0].record.payload.title,record.payload.title);
});

test('authentication of later status, including withdrawals, survives refresh and encrypted restore',async () => {
  const x = await pair();
  const record = await x.issue(), pins = x.pins, statuses = await x.snapshot();
  const issuance = record.payload.issuance;
  await x.holder.collect({record,pins,statuses,confirmed:true});
  const client = await restore(x.client);
  assert.equal(client.revision,1);
  await assert.rejects(client.revoke(issuance,false));
  const withdrawn = await client.revoke(issuance,true);
  assert.equal(client.revision,2);
  await assert.rejects(x.holder.collect({record,pins,statuses:withdrawn,confirmed:true}),/revoked/);
  const holder = await restore(x.holder);
  assert.equal(holder.records[0].status,'revoked');
  const after = await holder.refresh({pins,statuses,confirmed:true});
  assert.equal(after[0].status,'revoked');
  const savedClient = await restore(client);
  assert.equal((await savedClient.snapshot())[0].payload.entries[0].status,'revoked');
  await assert.rejects(holder.present({issuances:[issuance],request:createRequest('Buyer'),audience:'Buyer',confirmed:true}));
});

test('direct core files work, an older list still counts with its date and never replaces a newer one',async () => {
  const holder = await createHolder({issuer:'press'});
  const [a,b] = await Promise.all([generateKey(),generateKey()]);
  const issuer = 'press', label = 'Alpine', keyVersion = 1, list = id();
  const pins = await viaFile({issuer,label,keyVersion,publicKey:a.publicKey,statusKey:b.publicKey,source:'Fixture'},'pins');
  const now = Date.now();
  const record = await issueAcceptance({issuer,label,keyVersion,list,holder:holder.contact().publicKey,issuedAt:now-10000,
    engagement:id(),milestone:id(),title:'Controls',work:'TypeScript',period:'March'},a);
  const snapshot = (revision,issuedAt,nextUpdate) => signStatus({issuer,keyVersion,list,revision,issuedAt,nextUpdate,
    entries:[{slot:record.payload.slot,status:'active'}]},b);
  const older = await viaFile(await snapshot(1,now-5000,now-1000),'statuses');
  await holder.collect({record,pins,statuses:older,confirmed:true});
  assert.deepEqual([holder.records[0].status,holder.records[0].asOf],['active',now-5000]);
  const statuses = [await snapshot(2,now,now+600000)];
  await holder.collect({record,pins,statuses,confirmed:true});
  assert.equal((await holder.refresh({pins,statuses:older,confirmed:true}))[0].status,'rollback');
  assert.equal((await holder.refresh({pins,statuses,confirmed:true}))[0].status,'active');
});

test('independent holder vaults sign the exact same reviewed selection in order',async () => {
  const [x,y] = await Promise.all([pair('press'),pair('radio')]);
  const selections = [], pins = [], statuses = [];
  for (const vault of [x,y]) {
    const record = await vault.issue();
    const snapshot = await vault.snapshot();
    await vault.holder.collect({record,statuses:snapshot,pins:vault.pins,confirmed:true});
    selections.push({vault:vault.holder,issuances:[record.payload.issuance]});
    pins.push(...vault.pins);
    statuses.push(...snapshot);
  }
  const request = createRequest('Buyer');
  const args = {selections,request,audience:'Buyer',confirmed:true};
  for (const patch of [{confirmed:false},{audience:'Other'},{request:createRequest('Buyer',Date.now()-900001)},
    {selections:[]},{selections:[selections[0],selections[0]]}]) {
    await assert.rejects(presentTogether({...args,...patch}));
  }
  const packet = await presentTogether(args);
  assert.deepEqual(packet.records.map(a=>a.payload.issuer),['press','radio']);
  assert.equal(packet.responses.length,2);
  const result = await verifyPresentation(packet,{pins,statuses,request});
  assert.equal(result.control,true);
  assert.equal(result.valid,2);
  assert.deepEqual(result.repeats,[]);
  packet.records.reverse();
  assert.equal((await verifyPresentation(packet,{pins,statuses,request})).control,false);
});

test('concurrent updates are refused and locking in flight prevents returning data',async () => {
  const x = await pair();
  const pending = x.client.snapshot();
  await assert.rejects(x.client.snapshot(),/finish/);
  await pending;
  const backup = x.holder.seal(secret());
  x.holder.lock();
  await assert.rejects(backup,/locked/);
});
