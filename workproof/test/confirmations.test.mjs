import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../server/main.mjs';
import { PAID_STATEMENT, present, verifyPresentation } from '../proof/core.mjs';
import { createHolder, createIssuer, unlockVault } from '../proof/studio/vault.mjs';
import { groupWork } from '../proof/share.mjs';

const passphrase = 'fictional passphrase for tests';

async function start(t) {
  const dir = await mkdtemp(join(tmpdir(),'wp-confirm-'));
  const server = await createServer({dir});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir,{recursive:true,force:true});
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const visitor = () => {
    let cookie;
    return async (path,body,status = 200,method = body ? 'POST' : 'GET') => {
      const headers = {Origin:origin,'X-Workproof':'1','Content-Type':'application/json'};
      if (cookie) headers.Cookie = cookie;
      const res = await fetch(origin + '/api/' + path,{headers,method,body:body ? JSON.stringify(body) : undefined});
      const data = await res.json();
      assert.equal(res.status,status,path + ': ' + JSON.stringify(data.error));
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      return data;
    };
  };
  async function account(handle,alias,visible = true) {
    const api = visitor();
    const {id} = await api('register',{handle,password:randomUUID()},201);
    const rename = (name,listed = visible) => api('me',{alias:name,role:'Artist',skills:['Print'],avatar:'noa',visible:listed,showName:false,zns:'',bio:''},200,'PUT');
    await rename(alias);
    return Object.assign(api,{id,alias,rename});
  }
  async function room(client,freelancer,title,accept = true) {
    const {job} = await client('jobs',{title,skill:'Print',brief:'Secret brief',amount:'0.12',due:'2027-01-10'},201);
    const path = 'jobs/' + job.id;
    await freelancer(path + '/apply',{message:'Hello',amount:'0.14'});
    const {applications:[a]} = await client(path);
    await client(path + '/hire',{applicationId:a.id});
    const act = async (api,action,extra = {}) => api(path + '/room',{action,revision:(await api(path)).room.revision,...extra});
    await act(client,'agree');
    await act(freelancer,'agree');
    await act(freelancer,'submit',{text:'Private delivery'});
    if (accept) await act(client,'accept');
    return path;
  }
  async function contact(freelancer,path) {
    const holder = await createHolder({issuer:(await freelancer(path)).room.confirmation.issuer});
    return {holder,body:{publicKey:holder.contact().publicKey,vault:await holder.seal(passphrase)}};
  }
  // What the browser does for a client, with a hook to misbehave.
  async function sign(client,path,freelancer,{vault,title = 'Poster series',change = x => x,reissue,version,newKey} = {}) {
    const {room:r,job} = await client(path);
    const current = (await client('signing')).signing;
    if (newKey) vault = await createIssuer({issuer:r.confirmation.issuer,label:current.client.pin.label,keyVersion:current.client.pin.keyVersion + 1});
    vault ??= current ? await unlockVault(current.vault,passphrase) : await createIssuer({issuer:r.confirmation.issuer,label:job.client});
    if (current && !newKey) await vault.follow(current.client.status);
    const record = await vault.issue({confirmed:true,paid:false,title,work:'Print design',period:'December 2026',reissue,
      contact:{kind:'workproof.holder.v1',chain:'test',issuer:r.confirmation.issuer,publicKey:r.confirmation.contact},
      accepted:{kind:'workproof.acceptance.v1',chain:'test',accepted:true,title:job.title,amountZat:'14000000',memo:'WP1:' + r.locator}});
    const [status] = await vault.snapshot();
    const [{label,publicKey,statusKey}] = vault.pins();
    return change({record,status,vault:await vault.seal(passphrase),version:version ?? current?.version ?? 0,client:{label,publicKey,statusKey},...(newKey ? {newKey} : {})},vault);
  }
  const sql = (query,...values) => {
    const db = new DatabaseSync(join(dir,'workproof.sqlite'));
    try { db.prepare(query).run(...values); } finally { db.close(); }
  };
  return {sql,visitor,account,room,contact,sign};
}
const check = ({confirmations,clients},now = Date.now()) => present(confirmations.map(c => c.record)).then(packet =>
  verifyPresentation(packet,{pins:clients.map(c => c.pin),statuses:clients.map(c => c.status),now}));

test('only the client confirms, only the freelancer accepts and shows, and outsiders get nothing',async t => {
  const w = await start(t);
  const client = await w.account('client','Fennel Press'), artist = await w.account('artist','Mika');
  const other = await w.account('other','Nosy'), visitor = w.visitor();
  const path = await w.room(client,artist,'Unannounced launch'), url = path + '/confirmation';
  const {body:key} = await w.contact(artist,path);
  const {room:{confirmation:{issuer}}} = await client(path);

  await client(path + '/contact',key,403);
  await other(path + '/contact',key,404);
  await visitor(path + '/contact',key,401);
  await artist(path + '/contact',{...key,vault:{wrapper:'plain key'}},400);
  await client(url,{},409);
  await artist(path + '/contact',key);
  await artist(path + '/contact',key,409);

  const offer = await w.sign(client,path,artist);
  for (const [who,code] of [[artist,403],[other,404],[visitor,401]]) await who(url,offer,code);
  await client(url,{...offer,vault:{...offer.vault,privateKey:'x'}},400);
  await client(url,{...offer,record:{...offer.record,payload:{...offer.record.payload,title:'Edited'}}},400);
  await client(url,{...offer,client:{...offer.client,label:'Famous Studio'}},400);
  await client(url,offer);
  await client(url,offer,409);

  const {slot} = offer.record.payload;
  await client(url + '/accept',{slot,shown:true},403);
  await other(url + '/accept',{slot,shown:true},404);
  await visitor(url + '/accept',{slot,shown:true},401);
  await artist(url + '/show',{shown:true},409);
  assert.deepEqual((await other('people/' + artist.id + '/confirmations')).confirmations,[]);
  await artist(url + '/accept',{slot:'stale',shown:true},409);
  await artist(url + '/accept',{slot,shown:false});
  assert.deepEqual((await other('people/' + artist.id + '/confirmations')).confirmations,[]);
  for (const [who,code] of [[client,403],[other,404],[visitor,401]]) await who(url + '/show',{shown:true},code);
  await artist(url + '/show',{shown:'yes'},400);
  await artist(url + '/show',{shown:true});

  const seen = await other('people/' + artist.id + '/confirmations');
  assert.equal((await check(seen)).valid,1);
  assert.doesNotMatch(JSON.stringify(seen),/Unannounced|Secret brief|Private delivery|0\.14|14000000|WP1|ciphertext|vault/);
  assert.equal((await other(path,undefined,404)).room,undefined);
  assert.equal((await other('signing')).signing,null);
  assert.deepEqual((await other('confirmations')).keys,[]);
  for (const route of ['signing','confirmations','people/' + artist.id + '/confirmations']) await visitor(route,undefined,401);

  const known = await visitor('clients/' + issuer);
  assert.equal(known.client.pin.label,'Fennel Press');
  assert.doesNotMatch(JSON.stringify(known),/ciphertext|Poster series|Mika/);
  await visitor('clients/' + artist.id,undefined,404);
});

test('two jobs from one client are repeat work and a comparing client sees only what is shown',async t => {
  const w = await start(t);
  const client = await w.account('client','Fennel Press'), artist = await w.account('artist','Mika',false);
  const buyer = await w.account('buyer','Juniper Row'), rival = await w.account('rival','Tai');
  const first = await w.room(client,artist,'One'), second = await w.room(client,artist,'Two');
  await artist(first + '/contact',(await w.contact(artist,first)).body);
  for (const [path,title] of [[first,'Seed packets'],[second,'Market poster']]) {
    const offer = await w.sign(client,path,artist,{title});
    await client(path + '/confirmation',offer);
    await artist(path + '/confirmation/accept',{slot:offer.record.payload.slot,shown:true});
  }
  const {job} = await buyer('jobs',{title:'Labels',skill:'Print',brief:'Labels',amount:'0.2',due:'2027-02-01'},201);
  await artist('jobs/' + job.id + '/apply',{message:'Hi',amount:'0.2'});
  await rival('jobs/' + job.id + '/apply',{message:'Hi',amount:'0.1'});
  const {applications} = await buyer('jobs/' + job.id);
  const {findings} = await check(applications[0].confirmed);
  const groups = groupWork(findings);
  assert.equal(groups.length,1);
  assert.equal(groups[0].jobs,2);
  assert.deepEqual(applications[1].confirmed.confirmations,[]);
  // Past the client's window neither the profile nor the comparison counts them.
  const later = Date.now() + 31 * 86_400_000;
  for (const list of [applications[0].confirmed,await artist('people/' + artist.id + '/confirmations')]) {
    const late = await check(list,later);
    assert.deepEqual(late.findings.map(f => f.status),['stale','stale']);
    assert.equal(groupWork(late.findings)[0].jobs,0);
  }
  // The client extends them without confirming anything again.
  const {signing} = await buyer('signing');
  assert.equal(signing,null);
  const own = (await client('signing')).signing;
  const vault = await unlockVault(own.vault,passphrase);
  await vault.follow(own.client.status);
  const [status] = await vault.snapshot();
  const renewal = {status,version:own.version,vault:await vault.seal(passphrase)};
  await buyer('signing/renew',renewal,404);
  await w.visitor()('signing/renew',renewal,401);
  await client('signing/renew',{...renewal,status:own.client.status},409);
  await client('signing/renew',renewal);
  await client('signing/renew',renewal,409);
  assert.equal((await client('signing')).signing.client.status.payload.revision,status.payload.revision);
  // A private profile stays private to everyone it did not apply to.
  await rival('people/' + artist.id + '/confirmations',undefined,404);
  assert.equal((await rival('jobs/' + job.id)).applications.length,1);
  await artist(first + '/confirmation/show',{shown:false});
  assert.equal((await buyer('jobs/' + job.id)).applications[0].confirmed.confirmations.length,1);
});

test('withdrawal reaches everyone, cannot be undone by a later list and allows a correction',async t => {
  const w = await start(t);
  const client = await w.account('client','Fennel Press'), artist = await w.account('artist','Mika');
  const path = await w.room(client,artist,'One'), url = path + '/confirmation';
  await artist(path + '/contact',(await w.contact(artist,path)).body);
  const offer = await w.sign(client,path,artist,{title:'Wimdow display'});
  await client(url,offer);
  await artist(url + '/accept',{slot:offer.record.payload.slot,shown:true});

  const {signing} = await client('signing');
  const vault = await unlockVault(signing.vault,passphrase);
  const {slot} = offer.record.payload;
  await vault.follow((await client('signing')).signing.client.status);
  const [status] = await vault.revoke(offer.record.payload.issuance,true);
  const body = {status,version:signing.version,vault:await vault.seal(passphrase)};
  await artist(url + '/withdraw',body,403);
  await client(url + '/withdraw',{...body,version:9},409);
  await client('signing/renew',body,409); // A withdrawal is not a renewal.
  await client(url + '/withdraw',body);
  await client(url + '/withdraw',body,409);
  assert.equal((await artist(path)).room.confirmation.state,'withdrawn');
  const seen = await check(await client('people/' + artist.id + '/confirmations'));
  assert.equal(seen.findings[0].status,'revoked');
  // An old copy of the vault cannot bring it back while confirming another job.
  const next = await w.room(client,artist,'Two');
  await assert.rejects(w.sign(client,next,artist,{vault:await unlockVault(signing.vault,passphrase)}),/does not match/);

  const fixed = await w.sign(client,path,artist,{title:'Window display',reissue:true});
  await client(url,fixed);
  const {room} = await artist(path);
  assert.equal(room.confirmation.state,'offered');
  assert.equal(room.confirmation.shown,false);
  await artist(url + '/accept',{slot,shown:true},409);
  await artist(url + '/accept',{slot:fixed.record.payload.slot,shown:true});
});

test('a confirmation cannot claim a payment, precede acceptance or borrow a name',async t => {
  const w = await start(t);
  const client = await w.account('client','Fennel Press'), artist = await w.account('artist','Mika');
  const early = await w.room(client,artist,'Early',false);
  await artist(early + '/contact',(await w.contact(artist,early)).body);
  await client(early + '/confirmation',{},409);
  const path = await w.room(client,artist,'Done');
  const good = await w.sign(client,path,artist);
  const {room} = await client(path);
  const vault = await createIssuer({issuer:room.confirmation.issuer,label:client.alias});
  const record = await vault.issue({confirmed:true,paid:true,title:'Poster',work:'Print',period:'2026',
    contact:{kind:'workproof.holder.v1',chain:'test',issuer:room.confirmation.issuer,publicKey:room.confirmation.contact},
    accepted:{kind:'workproof.acceptance.v1',chain:'test',accepted:true,title:'x',amountZat:'5',memo:'WP1:' + room.locator}});
  assert.equal(record.payload.statement,PAID_STATEMENT);
  await client(path + '/confirmation',{...good,record},400);
  await client(path + '/confirmation',good);
});

test('one account keeps one public name once it has posted, applied or signed',async t => {
  const w = await start(t);
  const client = await w.account('client','Draft Name'), artist = await w.account('artist','Mika');
  await assert.rejects(client.rename('Ana 👩‍🌾 Farm'),/Leave “👩‍🌾” out of the name/);
  await assert.rejects(client.rename('Alpine\u200b Press'),/Leave the invisible character out/);
  await client.rename('Ana 🌾 Farm'); // A simple sign can be signed.
  await client.rename('Alpine Press'); // Free until the first job.
  for (const taken of ['ALPINE PRESS','alpine  press','Alpine\u00a0Press','Ａlpine Press']) {
    await assert.rejects(artist.rename(taken),/Alias already in use/);
  }
  const path = await w.room(client,artist,'One');
  for (const api of [client,artist]) await assert.rejects(api.rename('Second Name'),/name is fixed/);
  await client.rename('Alpine Press',false); // Everything else can still change.
  assert.equal((await client('me')).profile.nameFixed,true);

  await artist(path + '/contact',(await w.contact(artist,path)).body);
  const offer = await w.sign(client,path,artist);
  await client(path + '/confirmation',{...offer,client:{...offer.client,label:'Second Name'}},400);
  await client(path + '/confirmation',offer);
});

test('after a lost passphrase a client starts a new key that is never passed off as the old one',async t => {
  const w = await start(t);
  const client = await w.account('client','Alpine Press'), artist = await w.account('artist','Mika'), other = await w.account('other','Nosy');
  const first = await w.room(client,artist,'One'), second = await w.room(client,artist,'Two');
  await artist(first + '/contact',(await w.contact(artist,first)).body);
  const old = await w.sign(client,first,artist);
  await client(first + '/confirmation',old);
  await artist(first + '/confirmation/accept',{slot:old.record.payload.slot,shown:true});
  const fresh = await w.sign(client,second,artist,{title:'Second job',newKey:true});
  await artist(second + '/confirmation',fresh,403);
  await client(second + '/confirmation',{...fresh,version:99},409);
  await client(second + '/confirmation',{...fresh,newKey:undefined},400); // Never silently.
  await client(second + '/confirmation',fresh);
  await artist(second + '/confirmation/accept',{slot:fresh.record.payload.slot,shown:true});
  const seen = await other('people/' + artist.id + '/confirmations');
  const {findings} = await check(seen);
  assert.deepEqual(findings.map(f => f.status),['active','active']); // The old one stays valid.
  assert.deepEqual(groupWork(findings).map(g => [g.keyVersion,g.jobs]),[[2,1],[1,1]]);
  const {room} = await client(first);
  assert.deepEqual([room.confirmation.state,room.confirmation.open],['accepted',false]);
  await client(first + '/confirmation/withdraw',fresh,409);
  const lookup = await w.visitor()('clients/' + room.confirmation.issuer);
  assert.deepEqual([lookup.client.pin.keyVersion,lookup.former.map(f => f.pin.keyVersion)],[2,[1]]);
  // The freelancer can replace a lost key too, for future jobs only.
  const key = (await w.contact(artist,second)).body;
  await other(second + '/contact',{...key,newKey:true},404);
  await artist(second + '/contact',key,409);
  await artist(second + '/contact',{...key,newKey:true});
  assert.equal((await artist(second)).room.confirmation.contact,key.publicKey);
  const third = await w.room(client,artist,'Three');
  await client(third + '/confirmation',await w.sign(client,third,artist));
  assert.equal((await check(await other('people/' + artist.id + '/confirmations'))).valid,2);
});

test('a hidden, missing or unknown client looks the same to everyone',async t => {
  const w = await start(t);
  const client = await w.account('client','Alpine Press'), artist = await w.account('artist','Mika');
  const other = await w.account('other','Nosy'), visitor = w.visitor();
  const path = await w.room(client,artist,'One');
  const {room:{confirmation:{issuer}}} = await artist(path);
  for (const api of [visitor,other,artist]) {
    const replies = [];
    for (const id of [issuer,'AAAAAAAAAAAAAAAAAAAAAA',client.id,other.id,'%20','']) replies.push(await api('clients/' + id,undefined,404));
    assert.equal(new Set(replies.map(r => JSON.stringify(r))).size,1);
  }
  await artist(path + '/contact',(await w.contact(artist,path)).body);
  const offer = await w.sign(client,path,artist);
  await client(path + '/confirmation',offer);
  await artist(path + '/confirmation/accept',{slot:offer.record.payload.slot,shown:true});
  const views = async () => JSON.stringify(await Promise.all([artist(path),other('people/' + artist.id + '/confirmations'),visitor('clients/' + issuer)]));
  const listed = await views();
  assert.ok(!listed.includes(client.id));
  await client.rename('Alpine Press',false);
  assert.equal(await views(),listed);
  w.sql('DELETE FROM profiles WHERE uid=?',client.id);
  assert.equal(await views(),listed);
  assert.deepEqual(await other('people/' + client.id + '/confirmations',undefined,404),
    await other('people/' + randomUUID() + '/confirmations',undefined,404));
});
