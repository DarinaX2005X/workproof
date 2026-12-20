import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createServer } from '../server/main.mjs';
import { PAID_STATEMENT, WORK_STATEMENT, present, signStatus, verifyPresentation } from '../proof/core.mjs';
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
    const rename = name => api('me',{alias:name,role:'Artist',skills:['Print'],avatar:'noa',visible,showName:false,zns:'',bio:''},200,'PUT');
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
  async function contact(freelancer,client) {
    const holder = await createHolder({issuer:client.id});
    return {holder,body:{publicKey:holder.contact().publicKey,vault:await holder.seal(passphrase)}};
  }
  // What the browser does for a client, with a hook to misbehave.
  async function sign(client,path,freelancer,{vault,title = 'Poster series',change = x => x,reissue,version} = {}) {
    const {room:r,job} = await client(path);
    const current = (await client('signing')).signing;
    vault ??= current ? await unlockVault(current.vault,passphrase) : await createIssuer({issuer:client.id,label:client.alias});
    if (current) await vault.follow(current.client.status);
    const record = await vault.issue({statement:WORK_STATEMENT,title,work:'Print design',period:'December 2026',reissue,
      contact:{kind:'workproof.holder.v1',chain:'test',issuer:client.id,publicKey:r.confirmation.contact},
      accepted:{kind:'workproof.acceptance.v1',chain:'test',accepted:true,title:job.title,amountZat:'14000000',memo:'WP1:' + r.locator}});
    const [status] = await vault.snapshot();
    const [{label,publicKey,statusKey}] = vault.pins();
    return change({record,status,vault:await vault.seal(passphrase),version:version ?? current?.version ?? 0,client:{label,publicKey,statusKey}},vault);
  }
  return {visitor,account,room,contact,sign};
}
const check = ({confirmations,clients}) => present(confirmations.map(c => c.record)).then(packet =>
  verifyPresentation(packet,{pins:clients.map(c => c.pin),statuses:clients.map(c => c.status)}));

test('only the client confirms, only the freelancer accepts and shows, and outsiders get nothing',async t => {
  const w = await start(t);
  const client = await w.account('client','Fennel Press'), artist = await w.account('artist','Mika');
  const other = await w.account('other','Nosy'), visitor = w.visitor();
  const path = await w.room(client,artist,'Unannounced launch'), url = path + '/confirmation';
  const {body:key} = await w.contact(artist,client);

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

  const known = await visitor('clients/' + client.id);
  assert.equal(known.client.pin.label,'Fennel Press');
  assert.doesNotMatch(JSON.stringify(known),/ciphertext|Poster series|Mika/);
  await visitor('clients/' + artist.id,undefined,404);
});

test('two jobs from one client are repeat work and a comparing client sees only what is shown',async t => {
  const w = await start(t);
  const client = await w.account('client','Fennel Press'), artist = await w.account('artist','Mika',false);
  const buyer = await w.account('buyer','Juniper Row'), rival = await w.account('rival','Tai');
  const first = await w.room(client,artist,'One'), second = await w.room(client,artist,'Two');
  await artist(first + '/contact',(await w.contact(artist,client)).body);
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
  await artist(path + '/contact',(await w.contact(artist,client)).body);
  const offer = await w.sign(client,path,artist,{title:'Wimdow display'});
  await client(url,offer);
  await artist(url + '/accept',{slot:offer.record.payload.slot,shown:true});

  const {signing} = await client('signing');
  const vault = await unlockVault(signing.vault,passphrase);
  const key = vault.statusKey();
  const renew = (revision,entries) => signStatus({issuer:client.id,keyVersion:1,list:offer.status.payload.list,revision,entries},key);
  const {slot} = offer.record.payload;
  await client('signing/status',{status:await renew(2,[{slot,status:'active'}])});
  await client('signing/status',{status:await renew(2,[{slot,status:'active'}])},409);
  await client('signing/status',{status:await renew(3,[{slot,status:'revoked'}])},409);
  await client('signing/status',{status:await renew(3,[])},409);
  await artist('signing/status',{status:await renew(3,[{slot,status:'active'}])},404);

  await vault.follow((await client('signing')).signing.client.status);
  const [status] = await vault.revoke(offer.record.payload.issuance,true);
  const body = {status,version:signing.version,vault:await vault.seal(passphrase)};
  await artist(url + '/withdraw',body,403);
  await client(url + '/withdraw',{...body,version:9},409);
  await client(url + '/withdraw',body);
  await client(url + '/withdraw',body,409);
  assert.equal((await artist(path)).room.confirmation.state,'withdrawn');
  const seen = await check(await client('people/' + artist.id + '/confirmations'));
  assert.equal(seen.findings[0].status,'revoked');
  await client('signing/status',{status:await renew(status.payload.revision + 1,[{slot,status:'active'}])},409);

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
  await artist(early + '/contact',(await w.contact(artist,client)).body);
  await client(early + '/confirmation',{},409);
  const path = await w.room(client,artist,'Done');
  const good = await w.sign(client,path,artist);
  const vault = await createIssuer({issuer:client.id,label:client.alias});
  const {room} = await client(path);
  const record = await vault.issue({paid:true,title:'Poster',work:'Print',period:'2026',
    contact:{kind:'workproof.holder.v1',chain:'test',issuer:client.id,publicKey:room.confirmation.contact},
    accepted:{kind:'workproof.acceptance.v1',chain:'test',accepted:true,title:'x',amountZat:'5',memo:'WP1:' + room.locator}});
  assert.equal(record.payload.statement,PAID_STATEMENT);
  await client(path + '/confirmation',{...good,record},400);
  await client(path + '/confirmation',good);
  await client.rename('Renamed Press');
  const copycat = await w.account('copycat','Fennel Press');
  const theirs = await w.room(copycat,artist,'Fake');
  await artist(theirs + '/contact',(await w.contact(artist,copycat)).body);
  await copycat(theirs + '/confirmation',await w.sign(copycat,theirs,artist),409);
});
