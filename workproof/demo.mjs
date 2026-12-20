// node workproof/demo.mjs starts Workproof with fictional people, jobs and real
// signed confirmations. Everything goes into a new temporary directory, which is
// removed when you stop it. Your own accounts in workproof/.data are not touched.
import {mkdtemp, readFile, readdir, rm, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import net from 'node:net';
import {randomBytes} from 'node:crypto';
import {parseArgs} from 'node:util';
import {createServer} from './server/main.mjs';
import {present} from './proof/core.mjs';
import {createHolder, createIssuer, unlockVault} from './proof/studio/vault.mjs';
import {makeShare} from './proof/share.mjs';
import {jobs, open, people, projects} from './demo/content.mjs';

const media = new URL('./demo/media/',import.meta.url);
const due = days => new Date(Date.now() + days * 86400000).toISOString().slice(0,10);

// Runs the same requests a browser would send, so nothing skips a server check.
async function seed(origin, demo) {
  const accounts = {};
  for (const [handle,person] of Object.entries(people)) {
    let cookie;
    const api = async (route, body, method = body ? 'POST' : 'GET', type = 'application/json') => {
      const raw = Buffer.isBuffer(body);
      const response = await fetch(origin + '/api/' + route,{method,body:raw ? body : body && JSON.stringify(body),
        headers:{Origin:origin,'X-Workproof':'1','Content-Type':type,...(cookie ? {Cookie:cookie} : {})}});
      const data = await response.json();
      if (!response.ok) throw Error(`Demo setup stopped at ${route}. ${data.error}`);
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return data;
    };
    const {id} = await api('register',{handle,password:demo.password});
    const avatar = person.avatar === 'photo' ?
      'data:image/jpeg;base64,' + (await readFile(new URL('portrait.jpg',media))).toString('base64') : person.avatar;
    await api('me',{...person,avatar,showName:!!person.zns},'PUT');
    for (const project of [...projects[handle] ?? []].reverse()) {
      const image = project.image ? (await api('media',await readFile(new URL(project.image,media)),'POST',
        project.image.endsWith('png') ? 'image/png' : 'image/jpeg')).url : '';
      await api('projects',{...project,image,video:''});
    }
    accounts[handle] = {api,id,holders:new Map(),issuer:null};
    demo.accounts.push({handle,alias:person.alias,role:person.role,avatar});
  }
  const post = async ({client,title,skill,brief,amount},days) =>
    'jobs/' + (await accounts[client].api('jobs',{title,skill,brief,amount,due:due(days)})).job.id;

  for (const job of jobs) {
    const client = accounts[job.client], freelancer = accounts[job.with];
    const route = await post(job,21);
    await freelancer.api(route + '/apply',{message:'I would like to do this. The brief is clear and the dates work for me.',amount:job.amount});
    const {applications:[application]} = await client.api(route);
    await client.api(route + '/hire',{applicationId:application.id});
    const act = async (who,action,extra = {}) => who.api(route + '/room',{action,revision:(await who.api(route)).room.revision,...extra});
    await act(client,'propose',{scope:job.brief,milestones:job.milestones,amount:job.amount,due:due(21)});
    await act(freelancer,'agree');
    await act(freelancer,'chat',{text:'Thanks for choosing me. I will start tomorrow and show you something early.'});
    await act(client,'chat',{text:'Good. Send questions here whenever you have them, we read this every day.'});

    const {issuer} = (await freelancer.api(route)).room.confirmation;
    if (!freelancer.holders.has(issuer)) {
      const holder = await createHolder({issuer});
      await freelancer.api(route + '/contact',{publicKey:holder.contact().publicKey,vault:await holder.seal(demo.passphrase)});
      freelancer.holders.set(issuer,holder.contact());
    }
    await act(freelancer,'submit',{text:job.delivery});
    await act(client,'accept');
    if (!job.confirm) continue;

    const {room} = await client.api(route);
    const saved = (await client.api('signing')).signing;
    const vault = client.issuer ??= await createIssuer({issuer,label:people[job.client].alias});
    const record = await vault.issue({...job.confirm,confirmed:true,paid:false,contact:freelancer.holders.get(issuer),
      accepted:{kind:'workproof.acceptance.v1',chain:'test',accepted:true,title:'Workproof job',
        amountZat:String(Math.round(Number(room.amount) * 1e8)),memo:'WP1:' + room.locator}});
    const [{label,publicKey,statusKey}] = vault.pins();
    const publish = async (action,status,version,extra) => client.api(route + '/confirmation' + action,
      {status,version,vault:await vault.seal(demo.passphrase),client:{label,publicKey,statusKey},...extra});
    await publish('',(await vault.snapshot())[0],saved?.version ?? 0,{record});
    if (job.state === 'offered') continue;
    await freelancer.api(route + '/confirmation/accept',{slot:record.payload.slot,shown:true});
    if (job.state === 'withdrawn') {
      const before = await freelancer.api('confirmations');
      demo.files.old = await share(before);
      await publish('/withdraw',(await vault.revoke(record.payload.issuance,true))[0],(await client.api('signing')).signing.version);
    }
  }
  for (const [index,job] of open.entries()) {
    const route = await post(job,30 + index * 12);
    for (const [handle,[amount,message]] of Object.entries(job.apply)) await accounts[handle].api(route + '/apply',{amount,message});
  }
  const mika = await accounts.mika.api('confirmations');
  demo.files.two = await share(only(mika,people.fennel.alias));
  demo.files.stages = await stagesOfOneJob();
  demo.files.changed = structuredClone(demo.files.two);
  demo.files.changed.presentation.records[0].payload.title = 'Complete rebrand and art direction';
}
// The story of one client who came back, without Mika's other client.
function only({confirmations,clients}, label) {
  return {confirmations:confirmations.filter(c => c.record.payload.label === label),clients:clients.filter(c => c.pin.label === label)};
}
// One commission, confirmed in two parts by a client outside this marketplace.
async function stagesOfOneJob() {
  const vault = await createIssuer({issuer:randomBytes(16).toString('base64url'),label:'Lantern Books'});
  const holder = await createHolder({issuer:vault.pins()[0].issuer});
  const stage = (title,period,sameAs) => vault.issue({title,work:'Book illustration',period,confirmed:true,paid:false,sameAs,contact:holder.contact(),
    accepted:{kind:'workproof.acceptance.v1',chain:'test',accepted:true,title:'Workproof job',amountZat:'30000000',memo:'WP1:' + randomBytes(16).toString('hex')}});
  const first = await stage('Sketches for a hedgerow guide','September 2026');
  const second = await stage('Final plates for a hedgerow guide','October 2026',first.payload.issuance);
  return share({confirmations:[{record:second},{record:first}],clients:[{status:(await vault.snapshot())[0],pin:vault.pins()[0]}]});
}
async function share({confirmations,clients}) {
  return makeShare(await present(confirmations.map(c => c.record)),clients.map(c => c.status),clients.map(c => c.pin));
}

// demo is handed to the page, so a visitor can sign in with one click.
export async function startDemo({dir,port = 0}) {
  const phrase = () => randomBytes(15).toString('hex').match(/.{5}/g).join('-');
  const demo = {password:phrase(),passphrase:phrase(),accounts:[],files:{}};
  const server = await createServer({dir,demo});
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  try { await seed(origin,demo); }
  catch (error) { server.close(); throw error; }
  return {server,origin,demo};
}

async function isFree(port) {
  const probe = net.createServer().listen(port,'127.0.0.1');
  const free = await once(probe,'listening').then(() => true,() => false);
  if (free) await new Promise(resolve => probe.close(resolve));
  return free;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const {values} = parseArgs({options:{port:{type:'string'},data:{type:'string'}}});
  const dir = values.data ? path.resolve(values.data) : await mkdtemp(path.join(tmpdir(),'workproof-demo-'));
  if (values.data) await mkdir(dir,{recursive:true});
  const clean = () => values.data ? undefined : rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}).catch(() => {});
  if ((await readdir(dir)).length) {
    console.error('Choose an empty directory. The demo never adds people to existing data.');
    process.exitCode = 1;
  } else {
    console.log('Preparing fictional people, jobs and signed confirmations…');
    try {
      const wanted = Number(values.port ?? 4280), free = await isFree(wanted);
      if (!free && values.port) throw Error('This port is in use. Choose another one with --port.');
      const {server,origin} = await startDemo({dir,port:free ? wanted : 0});
      console.log(`Open ${origin}/ and choose a demo account.\nCheck a file without an account at ${origin}/proof/check/\nPress Ctrl+C to stop${values.data ? '.' : ' and remove the demo data.'}`);
      for (const signal of ['SIGINT','SIGTERM']) process.once(signal,() => { server.close(clean); server.closeAllConnections(); });
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
      await clean();
    }
  }
}
