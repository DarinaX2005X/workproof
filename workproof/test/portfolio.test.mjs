import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { init, handle, getProfile } from '../server/portfolio.mjs';

const alice = randomUUID();
const bob = randomUUID();
const profile = {alias:'Nova',role:'Translator',bio:'Localization',skills:['Spanish'],avatar:'ari',visible:true,showName:false,zns:'nova.zcash'};

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(),'workproof-portfolio-'));
  const file = join(dir,'db.sqlite');
  let db = new DatabaseSync(file);
  init(db);
  const server = createServer(async (req,res) => {
    const send = (status,data) => {res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
    const fail = (status,message) => {throw Object.assign(new Error(message),{status});};
    const read = async (limit = 1048576) => {
      let length = 0;
      const chunks = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > limit) fail(413,'Too large');
        chunks.push(chunk);
      }
      return JSON.parse(Buffer.concat(chunks));
    };
    try {
      const handled = await handle({req,res,uid:req.headers['x-test-uid'] || null,db,dir,path:new URL(req.url,'http://localhost').pathname,method:req.method,read,send,fail});
      if (!handled) send(404,{error:'Unknown route'});
    } catch (error) {
      if (!res.headersSent) send(error.status || 500,{error:error.message});
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const request = async (uid,path,method='GET',body,headers={}) => {
    const raw = Buffer.isBuffer(body);
    const resp = await fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{...(uid?{'x-test-uid':uid}:{}),...(!raw && body!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:body===undefined?undefined:raw?body:JSON.stringify(body)});
    const data = resp.headers.get('content-type')?.includes('json') ? await resp.json() : Buffer.from(await resp.arrayBuffer());
    return {status:resp.status,data,headers:resp.headers};
  };
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
    await rm(dir,{recursive:true,force:true});
  });
  return {request,dir,restart() {db.close();db=new DatabaseSync(file);init(db);},get db(){return db;}};
}

test('profiles are persistent, unique, and project hidden ZNS without searchable leakage', async t => {
  const env = await setup(t), {request} = env;
  assert.equal((await request(null,'/api/me')).status,401);
  assert.deepEqual((await request(alice,'/api/me')).data,{profile:null,projects:[]});
  assert.equal((await request(alice,'/api/me','PUT',profile)).status,200);
  assert.equal((await request(bob,'/api/me','PUT',{...profile,alias:'nova'})).status,409);
  assert.equal((await request(bob,'/api/me','PUT',{...profile,alias:'Bob',avatar:'https://evil.example/image'})).status,400);
  assert.equal((await request(bob,'/api/me','PUT',{...profile,alias:'Bob',avatar:'ari',visible:'true'})).status,400);
  assert.equal((await request(bob,'/api/me','PUT',{...profile,alias:'Bob',zns:'UPPER.zcash'})).status,400);
  assert.equal((await request(bob,'/api/people?q=nova.zcash')).data.people.length,0);
  const publicProfile = (await request(bob,'/api/people/'+alice)).data.profile;
  assert.equal(publicProfile.zns,'');
  assert.equal((await request(alice,'/api/me')).data.profile.zns,'nova.zcash');
  env.restart();
  assert.equal((await request(alice,'/api/me')).data.profile.alias,'Nova');
  assert.equal((await request(alice,'/api/me','PUT',{...profile,visible:false})).status,200);
  assert.equal((await request(bob,'/api/people')).data.people.length,0);
  assert.equal((await request(bob,'/api/people/'+alice)).status,404);
  assert.equal(getProfile(env.db,alice,'applicant').alias,'Nova');
  assert.equal(getProfile(env.db,alice,'applicant').zns,'');
  assert.equal(getProfile(env.db,alice,'public'),null);
  assert.equal(getProfile(env.db,alice,'owner').zns,'nova.zcash');
});

test('media ownership, visibility, validation and removal follow attached projects', async t => {
  const {request,dir} = await setup(t);
  await request(alice,'/api/me','PUT',profile);
  await request(bob,'/api/me','PUT',{...profile,alias:'Bob'});
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+y0ngAAAAASUVORK5CYII=','base64');
  assert.equal((await request(alice,'/api/media','POST',Buffer.from('<svg/>'),{'Content-Type':'image/png'})).status,400);
  assert.equal((await request(alice,'/api/media','POST',png,{'Content-Type':'image/svg+xml'})).status,415);
  const upload = await request(alice,'/api/media','POST',png,{'Content-Type':'image/png'});
  assert.equal(upload.status,201);
  const image = upload.data.url;
  assert.equal((await request(alice,image)).status,200);
  assert.equal((await request(bob,image)).status,404);
  const project = {title:'News #1',description:'',image,video:'',visible:true};
  assert.equal((await request(bob,'/api/projects','POST',project)).status,400);
  assert.equal((await request(alice,'/api/projects','POST',{...project,image:'https://external.example/'})).status,400);
  assert.equal((await request(alice,'/api/projects','POST',{...project,image:''})).status,400);
  let created = await request(alice,'/api/projects','POST',project);
  assert.equal(created.status,201);
  const id = created.data.project.id;
  assert.equal((await request(bob,image)).status,200);
  assert.equal((await request(bob,'/api/people/'+alice)).data.projects.length,1);
  assert.equal((await request(bob,'/api/projects/'+id,'DELETE')).status,404);
  assert.equal((await request(bob,'/api/projects/'+id,'PUT',{...project,title:'Stolen'})).status,404);
  await request(alice,'/api/projects/'+id,'PUT',{...project,visible:false});
  assert.equal((await request(bob,image)).status,404);
  assert.equal((await request(bob,'/api/people/'+alice)).data.projects.length,0);
  created = await request(alice,'/api/projects','POST',project);
  const id2 = created.data.project.id;
  await request(alice,'/api/me','PUT',{...profile,visible:false});
  assert.equal((await request(bob,image)).status,404);
  await request(alice,'/api/me','PUT',profile);
  await request(alice,'/api/projects/'+id,'DELETE');
  assert.equal((await request(bob,image)).status,200);
  await request(alice,'/api/projects/'+id2,'DELETE');
  assert.equal((await request(alice,image)).status,404);
  assert.deepEqual(await readdir(join(dir,'portfolio-media')),[]);
});

test('video range reads require ownership or a listed attachment', async t => {
  const {request} = await setup(t);
  await request(alice,'/api/me','PUT',profile);
  const video = Buffer.from([0,0,0,16,102,116,121,112,105,115,111,109,0,0,0,0,1,2,3,4]);
  const uploaded = await request(alice,'/api/media','POST',video,{'Content-Type':'video/mp4'});
  assert.equal(uploaded.status,201);
  const url = uploaded.data.url;
  assert.equal((await request(bob,url,'GET',undefined,{Range:'bytes=0-4'})).status,404);
  await request(alice,'/api/projects','POST',{title:'Showreel',description:'',image:'',video:url,visible:true});
  const partial = await request(bob,url,'GET',undefined,{Range:'bytes=2-7'});
  assert.equal(partial.status,206);
  assert.equal(partial.headers.get('content-range'),'bytes 2-7/20');
  assert.deepEqual(partial.data,video.subarray(2,8));
  const suffix = await request(bob,url,'GET',undefined,{Range:'bytes=-3'});
  assert.deepEqual(suffix.data,video.subarray(-3));
  assert.equal((await request(bob,url,'GET',undefined,{Range:'bytes=100-'})).status,416);
});

test('pending media can be dropped and stale owner uploads expire without touching attachments or other owners', async t => {
  const env = await setup(t), {request} = env;
  await request(alice,'/api/me','PUT',profile);
  await request(bob,'/api/me','PUT',{...profile,alias:'Bob'});
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+y0ngAAAAASUVORK5CYII=','base64');
  const upload = async uid => (await request(uid,'/api/media','POST',png,{'Content-Type':'image/png'})).data.url;
  const removed = await upload(alice);
  assert.equal((await request(bob,removed,'DELETE')).status,404);
  assert.deepEqual((await request(alice,removed,'DELETE')).data,{ok:true});
  assert.equal((await request(alice,removed,'DELETE')).status,404);
  const pending = await upload(alice);
  const attached = await upload(alice);
  const other = await upload(bob);
  const recent = await upload(alice);
  await request(alice,'/api/projects','POST',{title:'Linked',description:'',image:attached,video:'',visible:true});
  assert.equal((await request(alice,attached,'DELETE')).status,409);
  assert.equal((await request(bob,attached,'DELETE')).status,404);
  const old = Date.now() - 25 * 60 * 60 * 1000;
  for (const url of [pending,attached,other]) env.db.prepare('UPDATE portfolio_media SET uploaded_at=? WHERE id=?').run(old,url.split('/').at(-1));
  const next = await upload(alice);
  assert.equal((await request(alice,pending)).status,404);
  assert.equal((await request(alice,attached)).status,200);
  assert.equal((await request(bob,other)).status,200);
  assert.equal((await request(alice,recent)).status,200);
  assert.equal((await request(alice,next)).status,200);
  assert.equal(env.db.prepare('SELECT count(*) AS n FROM portfolio_media WHERE uid=?').get(alice).n,3);
  assert.equal((await readdir(join(env.dir,'portfolio-media'))).length,4);
});
