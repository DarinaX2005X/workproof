import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createServer } from '../server/main.mjs';

test('local web app keeps the chosen contract private across a restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wp-local-'));
  let server, origin;
  const start = async () => {
    server = await createServer({dir});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  };
  const stop = async () => {
    if(!server?.listening)return;
    await new Promise(resolve => server.close(resolve));
  };
  t.after(async () => {
    await stop();
    await rm(dir, {recursive:true,force:true});
  });
  await start();
  assert.equal((await fetch(origin+'/api/me')).status,401);
  assert.equal((await fetch(origin+'/proof/reader/')).status,200);
  assert.equal((await fetch(origin+'/proof/records.mjs')).status,404);
  assert.equal((await fetch(origin+'/.data/workproof.sqlite')).status,404);
  assert.equal((await fetch(origin+'/api/register',{method:'POST'})).status,403);
  assert.equal((await fetch(origin+'/api/logout',{method:'POST',headers:{Origin:'http://localhost:9500','X-Workproof':'1'}})).status,403);
  const makeAccount = async handle => {
    let cookie;
    const api = async (path,body,status=200,method=body?'POST':'GET') => {
      const headers = {Origin:origin,'X-Workproof':'1','Content-Type':'application/json'};
      if(cookie) headers.Cookie=cookie;
      const res = await fetch(origin+'/api/'+path, {headers,method,body:body?JSON.stringify(body):undefined});
      const data = await res.json();
      assert.equal(res.status,status, path+': '+JSON.stringify(data.error));
      if(res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
      return data;
    };
    await api('register',{handle,password:randomUUID()},201);
    await api('me',{alias:handle,role:'Artist',skills:['Print'],avatar:'noa',
      visible:false,showName:false,zns:handle+'.zcash',bio:'I make prints.'},200,'PUT');
    return api;
  };
  const client=await makeAccount('studio');
  const applicant=await makeAccount('artist');
  const other=await makeAccount('outside');
  const {job}=await client('jobs',{title:'Poster',skill:'Print',brief:'Make a poster',amount:'0.12',due:'2027-01-10'},201);
  const path='jobs/'+job.id;
  await applicant(path+'/apply',{message:'Two inks',amount:'0.14'});
  await other(path+'/apply',{message:'Three inks',amount:'0.18'});
  const {applications}=await client(path);
  assert.equal(applications.length,2);
  const chosen=applications.find(a=>a.profile.alias==='artist');
  assert.ok(!chosen.profile.zns);
  await client(path+'/hire',{applicationId:chosen.id});
  const change = async (api,action,extra={}) => {
    const {room}=await api(path);
    await api(path+'/room',{action,revision:room.revision,...extra});
  };
  await change(client,'propose',{amount:'0.13',scope:'Two inks',milestones:['Sketch','Print'],due:'2027-01-12'});
  await change(applicant,'agree');
  await change(applicant,'submit',{text:'Private blue proof'});
  await change(client,'revise',{text:'Adjust margins'});
  await stop();
  await start();
  await change(applicant,'submit',{text:'Private final print'});
  await change(client,'accept');
  const {room}=await applicant(path);
  assert.equal(room.versions[0].feedback,'Adjust margins');
  assert.equal(room.versions[1].decision,'accepted');
  assert.equal(room.amount,'0.13');
  assert.equal(room.paymentName,'artist.zcash');
  assert.match(room.locator,/^[a-f0-9]{32}$/);
  const outsider=await other(path);
  assert.equal(outsider.room,null);
  assert.doesNotMatch(JSON.stringify(outsider),/Private final|artist.zcash|Adjust margins|0\.13/);
});
