import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import * as portfolio from '../server/portfolio.mjs';
import * as market from '../server/market.mjs';

const brief = {
  title:'Exhibition poster', skill:'Art direction', brief:'Deliver a print layout.',
  amount:'0.12000001', due:'2030-06-12'
};
const proposal = {message:'I can deliver this on time.', amount:'0.15'};

async function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE users (id TEXT PRIMARY KEY)');
  portfolio.init(db);
  market.init(db);
  const [client,worker,rival,other] = Array.from({length:4},() => randomUUID());
  async function call(uid, path, body, status = 200) {
    const account = path === '/api/me';
    let result;
    const ctx = {
      db,uid,path,method:account ? 'PUT' : body ? 'POST' : 'GET',
      read:async () => body,
      fail(code,message) { throw Object.assign(new Error(message),{code}); },
      send(code,data) { assert.equal(code,status); result = JSON.parse(JSON.stringify(data)); }
    };
    const request = (account ? portfolio : market).handle(ctx);
    if (status >= 400) {
      await assert.rejects(request, {code:status});
      assert.equal(result,undefined);
    } else {
      assert.equal(await request,true);
      assert.ok(result);
    }
    return result;
  }
  const profile = (uid,alias,zns = '') => call(uid,'/api/me',{
    alias,zns,role:'Illustrator',bio:'Print design for events',skills:['Print'],
    avatar:'noa',visible:false,showName:false
  });
  for (const id of [client,worker,rival,other]) db.prepare('INSERT INTO users VALUES (?)').run(id);
  await profile(client,'Museum');
  await profile(worker,'Lin','lin.zcash');
  await profile(rival,'Sam');
  const {job} = await call(client,'/api/jobs',brief,201);
  const url = '/api/jobs/' + job.id;
  const room = async id => (await call(id,url)).room;
  return {client,worker,rival,other,db,job,url,call,profile,room};
}

test('two accounts negotiate, deliver, revise and accept with optimistic concurrency',async t => {
  const {client,worker,db,job,url,call,profile,room} = await setup(t);
  assert.equal(job.client,'Museum');
  assert.equal(job.stage,'open');
  assert.equal(job.amount,'0.12000001');
  assert.equal((await call(worker,'/api/jobs')).jobs[0].brief,brief.brief);
  assert.equal(db.prepare('SELECT zats FROM market_jobs').get().zats,12000001);
  await call(worker,url+'/apply',proposal);
  await profile(worker,'Lin','latest.zcash');
  const {applications:[a]} = await call(client,url);
  assert.equal(a.profile.zns,'');
  await call(client,url+'/hire',{applicationId:a.id});
  await assert.rejects(profile(worker,'New alias'),{code:409});
  await profile(worker,'Lin','changed.zcash');
  const start = await room(worker);
  assert.equal(start.client,null); // The freelancer sees a name, not an account ID.
  assert.equal((await room(client)).client,client);
  assert.equal(start.freelancer,worker);
  assert.equal(start.amount,proposal.amount);
  assert.equal(start.revision,0);
  assert.equal(start.termsVersion,1);
  assert.deepEqual(start.versions,[]);
  assert.equal(start.paymentName,'latest.zcash');
  assert.match(start.locator,/^[a-f0-9]{32}$/);
  assert.equal((await call(client,url)).applications[0].profile.alias,'Lin');

  const act = (uid,revision,action,data={},status) => call(uid,url+'/room',{revision,action,...data},status);
  await act(worker,0,'submit',{text:'early'},409);
  await act(client,0,'agree');
  await act(client,1,'agree',{},409);
  await act(worker,1,'propose',{due:brief.due,milestones:['Draft','Print'],scope:'A3 version',amount:'0.00000001'});
  const counter = await room(client);
  assert.equal(counter.clientAgreed,false);
  assert.equal(counter.termsVersion,2);
  assert.equal(counter.freelancerAgreed,true);
  assert.equal(counter.amount,'0.00000001');
  assert.deepEqual(counter.milestones,['Draft','Print']);
  await act(client,1,'agree',{},409);
  await act(client,2,'agree');
  assert.equal((await room(worker)).stage,'agreed');
  await act(worker,3,'propose',{},409);
  await act(client,3,'submit',{text:'wrong role',role:'freelancer'},403);
  await act(client,3,'chat',{text:'Please send a proof.'});
  await act(worker,3,'chat',{text:'stale reply'},409);
  await act(worker,4,'submit',{text:'First version'});
  await act(worker,5,'accept',{},403);
  await act(client,5,'revise',{text:'Make the date larger.'});
  assert.equal((await room(worker)).feedback,'Make the date larger.');
  await act(client,6,'accept',{},409);
  await act(worker,6,'submit',{text:'Final version'});
  await act(client,7,'accept');
  await act(worker,8,'submit',{text:'replace accepted work'},409);
  const accepted = await room(worker);
  assert.equal(accepted.stage,'accepted');
  assert.equal(accepted.delivery,'Final version');
  assert.equal(accepted.feedback,'');
  assert.equal(accepted.revision,8);
  assert.equal(accepted.locator,start.locator);
  assert.equal(accepted.paymentName,start.paymentName);
  assert.equal(accepted.messages.length,8);
  assert.equal(accepted.termsVersion,2);
  assert.deepEqual(accepted.versions.map(({number,delivery,decision,feedback}) =>
    [number,delivery,decision,feedback]),[
    [1,'First version','revision','Make the date larger.'],
    [2,'Final version','accepted','']
  ]);
  assert.ok(accepted.versions.every(v => Number.isFinite(Date.parse(v.submittedAt))));
  market.init(db);
  assert.deepEqual((await room(client)).versions,accepted.versions);
  assert.equal((await call(client,'/api/jobs')).jobs[0].stage,'accepted');
});

test('competing applications are private and only the selected applicant joins the room',async t => {
  const {client,worker,rival,other,url,call} = await setup(t);
  await call(null,'/api/jobs',undefined,401);
  await call(other,url+'/apply',proposal,409);
  await call(client,url+'/apply',proposal,403);
  await call(worker,url+'/apply',{...proposal,applicant:rival,profile:{alias:'Forged'}});
  await call(worker,url+'/apply',proposal,409);
  await call(rival,url+'/apply',{...proposal,message:'Competing offer'});
  const {applications} = await call(client,url);
  assert.equal(applications.length,2);
  assert.equal(applications[0].applicant,worker);
  assert.equal(applications[0].profile.alias,'Lin');
  assert.equal((await call(worker,url)).applications.length,1);
  assert.equal((await call(rival,url)).applications[0].message,'Competing offer');
  assert.deepEqual((await call(other,url)).applications,[]);
  const hire = {applicationId:applications[0].id};
  const second = await call(client,'/api/jobs',brief,201);
  await call(client,'/api/jobs/'+second.job.id+'/hire',hire,404);
  await call(worker,url+'/hire',hire,403);
  await call(client,url+'/hire',hire);
  await call(client,url+'/hire',{applicationId:applications[1].id},409);
  await call(worker,url+'/room',{revision:0,action:'chat',text:'Private room message'});
  await call(worker,url+'/room',{revision:1,action:'agree'});
  await call(client,url+'/room',{revision:2,action:'agree'});
  await call(worker,url+'/room',{revision:3,action:'submit',text:'Private version'});
  await call(client,url+'/room',{revision:4,action:'revise',text:'Private feedback'});
  const rejected = await call(rival,url);
  assert.equal(rejected.room,null);
  assert.equal(rejected.job.applied,true);
  assert.equal(rejected.job.stage,'closed');
  assert.equal((await call(rival,'/api/jobs')).jobs.find(j => j.applied).stage,'closed');
  assert.doesNotMatch(JSON.stringify(rejected),/lin\.zcash|Private|locator|I can deliver/);
  await call(rival,url+'/room',{revision:1,action:'chat',text:'No access'},403);
  await call(other,url,undefined,404);
  assert.equal((await call(other,'/api/jobs')).jobs.length,1);
  assert.equal((await call(worker,'/api/jobs')).jobs.length,2);
});

test('invalid money, dates and terms never partially commit',async t => {
  const {client,worker,url,call,room} = await setup(t);
  for (const amount of [0.1,'0','-1','0.000000001','1e2','90071992.54740992']) {
    await call(client,'/api/jobs',{...brief,amount},400);
  }
  await call(client,'/api/jobs',{...brief,due:'2030-02-29'},400);
  assert.equal((await call(client,'/api/jobs')).jobs.length,1);
  await call(worker,url+'/apply',proposal);
  const {applications:[a]} = await call(client,url);
  await call(client,url+'/hire',{applicationId:a.id});
  const before = await room(client);
  for (const milestones of [[],[''],Array(11).fill('step')]) {
    await call(client,url+'/room',{...before,action:'propose',milestones},400);
  }
  await call(client,url+'/room',{action:'agree',revision:'0'},409);
  assert.deepEqual(await room(client),before);
});
