import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequest, WORK_STATEMENT, PAID_STATEMENT } from './core.mjs';
import { createIssuer, createHolder, presentRecords, unlockVault } from './studio/vault.mjs';
import { checkAll, clientCode, explain, groupWork, moneyIn, makeShare, plainCode, readRequest, readShare, requestText, reviewShare } from './share.mjs';

const accepted = () => ({kind:'workproof.acceptance.v1',chain:'test',accepted:true,title:'Secret launch',
  amountZat:'18000000',memo:'WP1:' + randomBytes(16).toString('hex')});
async function world(label = 'Fennel Press', issuer = 'fennel') {
  const client = await createIssuer({issuer,label});
  const holder = await createHolder({issuer});
  const sign = (title,terms = accepted(),extra = {}) => client.issue({accepted:terms,contact:holder.contact(),
    confirmed:true,paid:false,title,work:'Illustration',period:'December 2026',...extra});
  return {client,holder,sign,records:[await sign('Seed packet drawings'),await sign('Market poster')]};
}
const trust = pins => pins.map(pin => ({...pin,source:'Compared by phone'}));

test('a confirmation says nothing about payment unless the client adds it',async () => {
  const {client,holder,records} = await world();
  assert.equal(records[0].payload.statement,WORK_STATEMENT);
  assert.doesNotMatch(JSON.stringify(records),/Secret launch|18000000|WP1:/);
  const terms = {accepted:accepted(),contact:holder.contact(),title:'Booklet',work:'Layout',period:'2026'};
  await assert.rejects(client.issue({...terms,confirmed:true}),/mention the payment/);
  await assert.rejects(client.issue({...terms,paid:false}),/Confirm/);
  const paid = await client.issue({...terms,confirmed:true,paid:true});
  assert.equal(paid.payload.statement,PAID_STATEMENT);
  assert.match(PAID_STATEMENT,/TAZ.*testnet/);
  for (const title of ['Paid 0.18 ZEC job','Job for 0,18','WP1:' + 'a'.repeat(32)]) {
    await assert.rejects(client.issue({...terms,accepted:accepted(),confirmed:true,paid:false,title}),/Leave the fee/);
  }
  await client.issue({...terms,accepted:accepted(),confirmed:true,paid:false,title:'18 posters, 0.5 m wide'});
});

test('one file is readable without trusting the keys inside it',async () => {
  const {client,holder,records} = await world();
  const statuses = await client.snapshot();
  const request = readRequest(requestText(createRequest('Juniper Row')));
  const packet = await presentRecords({vaults:[holder],records,request,audience:'Juniper Row',confirmed:true});
  const share = readShare(new TextEncoder().encode(JSON.stringify(makeShare(packet,statuses,client.pins()))));

  const stranger = await reviewShare(share,{request});
  assert.equal(stranger.clients.length,1);
  assert.equal(stranger.clients[0].trust,'unchecked');
  assert.ok(stranger.findings.every(f => !f.valid));
  assert.equal(explain(stranger).tone,'unsure');
  assert.match(explain(stranger).lines[0],/using the name Fennel Press.*not checked/);

  const known = await reviewShare(share,{request,trusted:trust(client.pins())});
  assert.equal(known.clients[0].jobs,2);
  assert.equal(known.reason,'verified');
  assert.equal(explain(known).headline,'2 jobs confirmed by Fennel Press');
  assert.match(explain(known).lines.join(' '),/repeat work for one client.*payment stay private between the client and the freelancer/s);
  const again = await reviewShare(share,{request,trusted:trust(client.pins()),state:known.state});
  assert.equal(again.reason,'replay');

  const copy = structuredClone(share);
  copy.presentation.records[0].payload.title = 'Full rebrand';
  for (const options of [{},{trusted:trust(client.pins())}]) {
    const altered = await reviewShare(copy,options);
    assert.equal(explain(altered).tone,'bad');
    assert.equal(altered.findings[0].status,'invalid-signature');
  }
});

test('an impostor with the same name and ID is caught by the known key',async () => {
  const real = await world(), fake = await world();
  const share = makeShare(await presentRecords({vaults:[fake.holder],records:fake.records,
    request:createRequest('Me'),audience:'Me',confirmed:true}),await fake.client.snapshot(),fake.client.pins());
  const review = await reviewShare(share,{trusted:trust(real.client.pins())});
  assert.equal(review.findings[0].status,'other-key');
  assert.match(explain(review).headline,/Do not rely/);
  const [a,b] = await Promise.all([real,fake].map(x => clientCode(x.client.pins()[0])));
  assert.match(a,/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.notEqual(a,b);
  // Another client with a familiar name is announced, not just left unchecked.
  const other = await world('FENNEL  Press','someone-else');
  const namesake = makeShare({v:1,type:'presentation',network:'testnet',records:other.records,request:null,responses:[]},
    await other.client.snapshot(),other.client.pins());
  assert.match(explain(await reviewShare(namesake,{trusted:trust(real.client.pins())})).lines[0],/already checked a client called.*different one/);
  const listed = explain(await reviewShare(namesake,{listed:other.client.pins()}));
  assert.match(listed.lines[0],/^Nobody checked who is behind/);
  assert.equal(plainCode(a.toLowerCase().replaceAll('-',' ')),a.replaceAll('-',''));
});

test('a withdrawal known outside the file wins and a correction stays one job',async () => {
  const {client,holder,sign} = await world();
  const terms = accepted();
  const typo = await sign('Wimdow display',terms);
  const before = await client.snapshot();
  const share = makeShare({v:1,type:'presentation',network:'testnet',records:[typo],request:null,responses:[]},before,client.pins());
  const after = await client.revoke(typo.payload.issuance,true);
  const review = await reviewShare(share,{listed:client.pins(),statuses:after});
  assert.equal(review.findings[0].status,'revoked');
  assert.equal(explain(review).headline,'Withdrawn by the client');
  await assert.rejects(sign('Window display',terms),/withdrawn/);
  const fixed = await sign('Window display',terms,{reissue:true});
  assert.equal(fixed.payload.engagement,typo.payload.engagement);
  assert.notEqual(fixed.payload.slot,typo.payload.slot);
  const reopened = await unlockVault(await client.seal('a long enough passphrase'),'a long enough passphrase');
  assert.equal(reopened.records.filter(r => r.status === 'active').length,3);
  await assert.rejects(sign('Again',terms,{reissue:true}),/already issued/);
  await assert.rejects(presentRecords({vaults:[await createHolder({issuer:'fennel'})],records:[fixed],
    request:createRequest('Me'),audience:'Me',confirmed:true}),/another key/);
  assert.ok(holder);
});

test('an old file cannot hide a withdrawal past its window, and a newer list wins within it',async () => {
  const {client,holder,records} = await world();
  const before = await client.snapshot();
  const share = makeShare({v:1,type:'presentation',network:'testnet',records,request:null,responses:[]},before,client.pins());
  const after = await client.revoke(records[0].payload.issuance,true);
  const trusted = trust(client.pins()), day = 86_400_000, now = Date.now();
  for (const options of [{trusted},{}]) {
    const late = await reviewShare(share,{...options,now:now + 31 * day});
    assert.deepEqual(late.findings.map(f => [f.status,f.valid]),[['stale',false],['stale',false]]);
    assert.equal(late.clients[0].jobs,0);
    const answer = explain(late);
    assert.equal(answer.headline,'Signed, but out of date');
    assert.doesNotMatch(answer.lines.join(' '),/confirmed \d|repeat work|separate job/);
    assert.match(answer.lines.join(' '),/ask the freelancer for a new file/);
  }
  const within = await reviewShare(share,{trusted,now:now + 29 * day});
  assert.equal(within.clients[0].jobs,2);
  assert.match(explain(within).lines.join(' '),/Last word from the client: \d{4}-\d\d-\d\d/);
  const fetched = await reviewShare(share,{listed:client.pins(),statuses:after,now:now + 29 * day});
  assert.deepEqual(fetched.findings.map(f => f.status),['revoked','active']);
  assert.equal(explain(fetched).headline,'1 job confirmed by Fennel Press');
  // Later, the same old file on its own is recognised as older than that.
  const rolled = await reviewShare(share,{trusted,state:fetched.state,now:now + 29 * day});
  assert.deepEqual(rolled.findings.map(f => f.status),['revoked','rollback']);
  assert.equal(rolled.clients[0].jobs,0);
  assert.match(explain(rolled).lines.join(' '),/older than something you already checked/);
  assert.ok(holder);
});

test('a vault only continues from its own matching status list',async () => {
  const {client} = await world(), other = await world();
  const [first] = await client.snapshot();
  const [second] = await client.snapshot();
  await assert.rejects(client.follow(first),/does not match/);
  await assert.rejects(client.follow((await other.client.snapshot())[0]),/another client/);
  await client.follow(second);
  assert.equal(client.revision,2);
});

test('a list longer than one presentation is checked to the end and stores only what it needs',async () => {
  const {client,holder} = await world();
  const records = [];
  for (let i = 0; i < 70; i++) records.push(await client.issue({accepted:accepted(),contact:holder.contact(),confirmed:true,paid:false,
    title:'Job ' + i,work:'Illustration',period:'2026'}));
  await client.revoke(records[69].payload.issuance,true);
  const [status] = await client.revoke(records[0].payload.issuance,true);
  const clients = [{pin:client.pins()[0],status}];
  const {findings,state} = await checkAll(records.slice(1).map(record => ({record})),clients);
  assert.equal(findings.length,69);
  assert.equal(findings.at(-1).status,'revoked');
  assert.equal(groupWork(findings)[0].jobs,68);
  assert.deepEqual(state.terminal.map(t => t.slot),[records[69].payload.slot]); // Job 0 was never shown.
});

test('words about money are noticed in what the client wrote',async () => {
  const says = title => moneyIn({title,work:'Illustration',period:'2026'});
  for (const title of ['Juniper drawing, paid in full on 12 December','Invoice settled','Job for $300','Плакат, оплачено','0.3 ZEC poster','Prepaid labels'])
    assert.ok(says(title),title);
  for (const title of ['Coffee labels','Repair manual','Spain travel poster','Feedback cards','Zecharia portrait','Playing cards'])
    assert.equal(says(title),'',title);
  const {client,holder} = await world();
  const record = await client.issue({accepted:accepted(),contact:holder.contact(),confirmed:true,paid:false,title:'Poster, paid in full',work:'Print',period:'2026'});
  const share = makeShare({v:1,type:'presentation',network:'testnet',records:[record],request:null,responses:[]},await client.snapshot(),client.pins());
  assert.match(explain(await reviewShare(share,{listed:client.pins()})).lines.join(' '),/mentions payment in their own words.*not evidence/);
});

test('damaged input gets a useful answer',() => {
  assert.throws(() => readRequest('WPR1.abc'),/incomplete/);
  assert.throws(() => readShare('{"kind":'),/damaged/);
  assert.throws(() => readShare('{"kind":"workproof.share.v1"}'),/not a complete/);
});

test('an unverified record never names, creates or joins a client',async () => {
  const {client,holder,records:[genuine]} = await world();
  const statuses = await client.snapshot(), pins = client.pins();
  const forged = structuredClone(genuine);
  Object.assign(forged.payload,{label:'Big Name',keyVersion:2,title:'Global campaign'});
  const open = records => ({v:1,type:'presentation',network:'testnet',records,request:null,responses:[]});
  const ways = [{trusted:trust(pins)},{listed:pins},{}];
  for (const [records,jobs] of [[[forged,genuine],1],[[genuine,forged],1],[[forged],0]]) {
    for (const options of ways) {
      const review = await reviewShare(makeShare(open(records),statuses,pins),options);
      const text = JSON.stringify(explain(review));
      assert.doesNotMatch(text,/Big Name/);
      assert.equal(explain(review).headline,'Do not rely on this file');
      assert.deepEqual(review.clients.map(c => [c.label,c.jobs]),jobs ? [['Fennel Press',1]] : []);
      assert.equal(review.unverified.length,1);
      assert.equal(review.unverified[0].record.title,'Global campaign');
    }
  }
  // The same trick with a key the file brings along for its own extra version.
  const fake = await world('Big Name');
  const second = {...fake.client.pins()[0],keyVersion:2};
  const review = await reviewShare(makeShare(open([forged,genuine]),statuses,[...pins,second]),{trusted:trust(pins)});
  assert.equal(explain(review).headline,'Do not rely on this file');
  assert.doesNotMatch(JSON.stringify(explain(review)),/Big Name/);
  assert.ok(holder);
});

test('one client who used two freelancer keys is still one client',async () => {
  const {client,holder,records:[mine]} = await world();
  const someone = await createHolder({issuer:'fennel'});
  const theirs = await client.issue({accepted:accepted(),contact:someone.contact(),confirmed:true,paid:false,
    title:'Crate labels',work:'Illustration',period:'2026'});
  const packet = {v:1,type:'presentation',network:'testnet',records:[mine,theirs],request:null,responses:[]};
  const answer = explain(await reviewShare(makeShare(packet,await client.snapshot(),client.pins()),{trusted:trust(client.pins())}));
  assert.equal(answer.headline,'2 jobs confirmed by Fennel Press');
  assert.match(answer.lines.join(' '),/may belong to different people/);
  assert.doesNotMatch(answer.lines.join(' '),/repeat work/);
  assert.ok(holder);
});
