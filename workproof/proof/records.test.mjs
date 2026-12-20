import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createRequest,parseJSON,verifyPresentation} from './core.mjs';

const cli = fileURLToPath(new URL('./records.mjs',import.meta.url));
const passphrase = () => randomBytes(32).toString('base64url');
function session(t) {
  const cwd = mkdtempSync(join(tmpdir(),'workproof-offline-'));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  const load = name => readFileSync(join(cwd,name),'utf8');
  const read = name => parseJSON(load(name));
  const save = (name,value) => writeFileSync(join(cwd,name),JSON.stringify(value));
  const run = (password,args,expected = 0) => {
    const result = spawnSync(process.execPath,[cli,...args],{
      cwd,input:password + '\n',encoding:'utf8',windowsHide:true,timeout:20_000
    });
    const log = result.stdout + result.stderr;
    for (const secret of password.split('\n')) assert.ok(!log.includes(secret));
    assert.doesNotMatch(log,/PRIVATE KEY|WP1:|Private draft|18000000/);
    assert.equal(result.status,expected,log);
    return log;
  };
  return {cwd,load,read,save,run};
}

function acceptance() {
  return {kind:'workproof.acceptance.v1',chain:'test',accepted:true,
    memo:'WP1:' + randomBytes(16).toString('hex'),title:'Private draft',amountZat:'18000000'};
}

function actors(io,issuer) {
  const a = passphrase(), b = passphrase();
  const client = 'issuer-' + issuer, holder = 'holder-' + issuer;
  const pins = client + '.json', contact = holder + '.json', statuses = 'status-' + issuer + '.json';
  io.run(a,['issuer','--vault',client,'--issuer',issuer,'--label','Press ' + issuer,'--out',pins]);
  io.run(b,['holder','--vault',holder,'--issuer',issuer,'--out',contact]);
  const issue = (file,title,out) => ['issue','--vault',client,'--accepted',file,'--holder',contact,
    '--title',title,'--work','Web development','--period','December 2026','--out',out,
    title.startsWith('Paid') ? '--confirm-paid' : '--confirm-work'];
  const status = ['status','--vault',client,'--out',statuses];
  const selection = ['--vault',holder,'--pins',pins,'--status',statuses];
  return {a,b,client,holder,pins,contact,statuses,issue,status,selection};
}

const disclosure = ['present','--audience','Buyer Desk','--request','request.json','--confirm-share'];

test('encrypted client and pairwise holder vaults exchange real files with an independent buyer',async t => {
  const io = session(t);
  const x = actors(io,'alpine');
  for (const dir of [x.client,x.holder]) {
    for (const file of readdirSync(join(io.cwd,dir)).filter(name => name.endsWith('.pem'))) {
      const pem = io.load(join(dir,file));
      assert.match(pem,/^-----BEGIN ENCRYPTED PRIVATE KEY-----/);
      assert.ok(!pem.includes(x.a) && !pem.includes(x.b));
    }
  }
  const first = acceptance(), second = acceptance();
  io.save('one.json',first);
  io.save('two.json',second);
  io.run(x.a,x.issue('one.json','Navigation','a.json'));
  io.run(x.a,x.issue('two.json','Audio controls','b.json'));
  io.run(x.a,x.issue('one.json','Navigation','copy.json'));
  assert.deepEqual(io.read('a.json'),io.read('copy.json'));
  io.run(x.a,x.issue('one.json','Different job','extra.json'),1);
  io.run(x.a,x.status);
  assert.equal(io.read(x.statuses)[0].payload.entries.length,2);
  const request = createRequest('Buyer Desk');
  io.save('request.json',request);
  const selected = [...disclosure,...x.selection,'--record','b.json','--record','a.json','--out','response.json'];
  io.run(x.b,selected);
  const packet = io.read('response.json');
  assert.deepEqual(packet.records.map(r=>r.payload.title),['Audio controls','Navigation']);
  for (const name of ['response.json','a.json','b.json',x.pins,x.contact,x.statuses,join(x.client,'registry.json')]) {
    assert.doesNotMatch(io.load(name),/Private draft|WP1:|18000000|privateKey|BEGIN ENCRYPTED|txid/);
  }
  const pins = io.read(x.pins);
  const statuses = io.read(x.statuses);
  assert.equal((await verifyPresentation(packet,{statuses,request})).valid,0);
  const verified = await verifyPresentation(packet,{pins,statuses,request});
  assert.equal(verified.control,true);
  assert.equal(verified.repeats[0].engagements,2);
  const cancel = ['status','--vault',x.client,'--revoke','a.json','--out','withdrawn.json'];
  io.run(x.a,cancel,1);
  io.run(x.a,[...cancel,'--confirm-withdraw']);
  const withdrawals = io.read('withdrawn.json');
  const after = await verifyPresentation(packet,{pins,statuses:withdrawals,request,state:verified.state});
  assert.equal(after.reason,'replay');
  assert.equal(after.findings[1].status,'revoked');
  io.run(x.a,['status','--vault',x.client,'--out','refresh.json']);
  const refreshed = io.read('refresh.json')[0].payload;
  assert.equal(refreshed.revision,3);
  assert.equal(refreshed.entries[0].status,'revoked');
  io.run(x.a,x.issue('one.json','Navigation','again.json'),1);
  io.run(x.b,[...disclosure,'--vault',x.holder,'--pins',x.pins,'--status','refresh.json',
    '--record','a.json','--out','withdrawn-reply.json'],1);
});

test('a second milestone and a different client cannot establish a second commission',async t => {
  const io = session(t);
  const x = actors(io,'alpine'), y = actors(io,'radio');
  for (const name of ['one','two','three','four']) io.save(name,acceptance());
  io.run(x.a,x.issue('one','Navigation','a'));
  io.run(x.a,[...x.issue('two','Keyboard adaptation','b'),'--same-as','a']);
  io.run(y.a,y.issue('three','Interview captions','c'));
  io.run(y.a,y.issue('four','Other private work','d'));
  io.run(x.a,x.status);
  io.run(y.a,y.status);
  const request = createRequest('Buyer Desk');
  io.save('request.json',request);
  io.run(x.b+'\n'+y.b,[...disclosure,...x.selection,...y.selection,
    '--record','a','--record','b','--record','c','--out','selected']);
  const packet = io.read('selected');
  assert.equal(packet.responses.length,2);
  assert.doesNotMatch(io.load('selected'),/Other private work/);
  const review = await verifyPresentation(packet,{request,pins:[...io.read(x.pins),...io.read(y.pins)],
    statuses:[...io.read(x.statuses),...io.read(y.statuses)]});
  assert.ok(review.control);
  assert.equal(review.valid,3);
  assert.deepEqual(review.repeats,[]);
});

test('refuse malformed acceptances, missing consent, incorrect vault secrets and mismatched audience',t => {
  const io = session(t);
  const x = actors(io,'alpine');
  const issue = x.issue('claim','UX review','record');
  const ok = acceptance();
  for (const patch of [{kind:'workproof.request.v1'},{chain:'main'},{amountZat:12},
    {amountZat:'00'},{accepted:false},{unsigned:'extra'},{memo:'WP1:short'}]) {
    io.save('claim',{...ok,...patch});
    io.run(x.a,issue,1);
  }
  io.save('claim',ok);
  io.run(x.a,issue.slice(0,-1),1);
  io.run(x.b,issue,1);
  assert.equal(existsSync(join(io.cwd,'record')),false);
  io.run(x.a,issue);
  io.run(x.a,issue,1);
  io.run(x.a,x.status);
  const args = [...disclosure,...x.selection,'--record','record','--out','reply'];
  for (const request of [createRequest('Unexpected buyer'),createRequest('Buyer Desk',Date.now()-3_600_000)]) {
    io.save('request.json',request);
    io.run(x.b,args,1);
  }
  io.save('request.json',createRequest('Buyer Desk'));
  io.run(x.b,args.filter(field=>field!=='--confirm-share'),1);
  assert.ok(!existsSync(join(io.cwd,'reply')));
});
