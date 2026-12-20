import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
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

test('a page opened for one account cannot act as another, and localhost only leads to the address',async t => {
  const dir = await mkdtemp(join(tmpdir(),'wp-account-'));
  const server = await createServer({dir});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port = server.address().port, origin = 'http://127.0.0.1:' + port;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir,{recursive:true,force:true});
  });
  const send = (path,{cookie,account,body,method = body ? 'POST' : 'GET',type = 'application/json'} = {}) => fetch(origin + path,{method,
    headers:{Origin:origin,'X-Workproof':'1','Content-Type':type,...(cookie ? {Cookie:cookie} : {}),...(account ? {'X-Workproof-Account':account} : {})},
    body:Buffer.isBuffer(body) ? body : body && JSON.stringify(body)});
  const person = async handle => {
    const response = await send('/api/register',{body:{handle,password:randomUUID()}});
    const cookie = response.headers.get('set-cookie').split(';')[0], {id} = await response.json();
    await send('/api/me',{method:'PUT',cookie,account:id,body:{alias:handle,role:'',skills:['Print'],avatar:'noa',visible:true,showName:true,zns:'same.zcash',bio:''}});
    return {cookie,account:id};
  };
  const fox = await person('fox'), heron = await person('heron');
  const job = {title:'Иллюстрации 👩‍💻',skill:'Print',brief:'Draw',amount:'0.1',due:'2027-01-10'};
  // The browser now holds heron's session while the tab still shows fox.
  const mixed = await send('/api/jobs',{cookie:heron.cookie,account:fox.account,body:job});
  assert.equal(mixed.status,409);
  assert.match((await mixed.json()).error,/Another account.*Nothing was sent/);
  assert.equal((await (await send('/api/jobs',heron)).json()).jobs.length,0);
  assert.equal((await send('/api/jobs',{...fox,body:job})).status,201);

  // Two people show the same unchecked payment name, so both say so.
  const {people} = await (await send('/api/people',fox)).json();
  assert.deepEqual(people.map(p => p.profile.nameShared),[true,true]);

  // Location data in an upload never reaches another account.
  const photo = await readFile(new URL('../demo/media/portrait.jpg',import.meta.url));
  const secret = Buffer.from('Exif\0\0 GPS 52.52 13.40','latin1');
  const upload = Buffer.concat([photo.subarray(0,2),Buffer.from([0xff,0xe1,0,secret.length + 2]),secret,photo.subarray(2)]);
  const {url} = await (await send('/api/media',{...fox,method:'POST',body:upload,type:'image/jpeg'})).json();
  await send('/api/projects',{...fox,body:{title:'Photo',description:'',image:url,video:'',visible:true}});
  const seen = Buffer.from(await (await send(url,heron)).arrayBuffer());
  assert.ok(seen.length > 1000 && !seen.includes('GPS'));

  const raw = (path,host,method = 'GET') => new Promise((resolve,reject) => {
    request({host:'127.0.0.1',port,path,method,headers:{Host:host}},response => { response.resume(); resolve(response); }).on('error',reject).end();
  });
  const moved = await raw('/jobs?x=1','localhost:' + port);
  assert.deepEqual([moved.statusCode,moved.headers.location],[307,origin + '/jobs?x=1']);
  for (const [path,host,method] of [['/api/session','localhost:' + port],['/','localhost:' + port,'POST'],['//evil.example','localhost:' + port],
    ['/','evil.example'],['/','localhost:1']]) assert.equal((await raw(path,host,method)).statusCode,403);
  assert.equal((await raw('/proof/check','127.0.0.1:' + port)).headers.location,'/proof/check/');
});
