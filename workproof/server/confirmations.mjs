// Client confirmations inside the marketplace. The server stores signed public
// statements, signed status lists and vaults it cannot open. It checks what it
// stores, and every browser checks it again.
import {hiddenIn, id as randomId, WORK_STATEMENT, present, validatePins, validateStatuses, verifyPresentation, verifyStatus} from '../proof/core.mjs';
import {validateVault} from '../proof/studio/vault.mjs';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const jobPattern = new RegExp(`^/api/jobs/(${uuid})/(contact|confirmation(?:/(?:accept|show|withdraw))?)$`);
const clientPattern = /^\/api\/clients\/(.*)$/;
const personPattern = new RegExp(`^/api/people/(${uuid})/confirmations$`);

export function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS client_ids (
      uid TEXT PRIMARY KEY, issuer TEXT NOT NULL UNIQUE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS client_signing (
      uid TEXT PRIMARY KEY, label TEXT NOT NULL COLLATE NOCASE UNIQUE,
      publicKey TEXT NOT NULL UNIQUE, statusKey TEXT NOT NULL UNIQUE, list TEXT NOT NULL,
      vault TEXT NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL,
      since INTEGER NOT NULL
    ) STRICT;
    -- Keys a client can no longer open. What they signed stays valid.
    CREATE TABLE IF NOT EXISTS former_signing (
      uid TEXT NOT NULL, keyVersion INTEGER NOT NULL, label TEXT NOT NULL,
      publicKey TEXT NOT NULL UNIQUE, statusKey TEXT NOT NULL UNIQUE, list TEXT NOT NULL,
      vault TEXT NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL,
      since INTEGER NOT NULL, PRIMARY KEY(uid,keyVersion)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS freelancer_keys (
      uid TEXT NOT NULL, client TEXT NOT NULL, publicKey TEXT NOT NULL UNIQUE,
      vault TEXT NOT NULL, PRIMARY KEY(uid,client)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS confirmations (
      job TEXT PRIMARY KEY, client TEXT NOT NULL REFERENCES client_signing(uid),
      freelancer TEXT NOT NULL, record TEXT NOT NULL, slot TEXT NOT NULL UNIQUE,
      issuance TEXT NOT NULL UNIQUE, engagement TEXT NOT NULL UNIQUE,
      state TEXT NOT NULL CHECK(state IN ('offered','accepted')),
      shown INTEGER NOT NULL DEFAULT 0, received INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS confirmations_freelancer ON confirmations(freelancer);
  `);
  if (!db.prepare('PRAGMA table_info(client_signing)').all().some(c => c.name === 'keyVersion')) {
    db.exec('ALTER TABLE client_signing ADD COLUMN keyVersion INTEGER NOT NULL DEFAULT 1');
  }
}

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const signing = (db,uid) => db.prepare('SELECT * FROM client_signing WHERE uid=?').get(uid);
const former = (db,uid) => db.prepare('SELECT * FROM former_signing WHERE uid=? ORDER BY keyVersion').all(uid);
// The key a stored confirmation was signed with, which may not be the current one.
function signerOf(db, item) {
  const {keyVersion} = JSON.parse(item.record).payload, row = signing(db,item.client);
  return row.keyVersion === keyVersion ? row : former(db,item.client).find(r => r.keyVersion === keyVersion);
}
const keyFor = (db,uid,client) => db.prepare('SELECT publicKey,vault FROM freelancer_keys WHERE uid=? AND client=?').get(uid,client);
const confirmation = (db,job) => db.prepare('SELECT * FROM confirmations WHERE job=?').get(job);
// Signed records name a client by this random ID, so a shared file never contains
// an account ID.
function issuerOf(db, uid) {
  db.prepare('INSERT OR IGNORE INTO client_ids VALUES (?,?)').run(uid,randomId());
  return db.prepare('SELECT issuer FROM client_ids WHERE uid=?').get(uid).issuer;
}
const pinOf = (db,row) => ({issuer:issuerOf(db,row.uid),label:row.label,keyVersion:row.keyVersion,publicKey:row.publicKey,
  statusKey:row.statusKey,source:'Listed by this marketplace. The person behind the account is not checked.'});
const entriesOf = row => new Map(JSON.parse(row.status).payload.entries.map(e => [e.slot,e.status]));
const withdrawn = (row,item) => entriesOf(row).get(item.slot) !== 'active';

// The name they signed with and nothing else about the account. It never depends
// on whether the profile is listed.
function clientView(db, row) {
  return row ? {pin:pinOf(db,row),status:JSON.parse(row.status)} : null;
}
function bundle(db, rows) {
  return {
    confirmations:rows.map(row => ({record:JSON.parse(row.record)})),
    clients:[...new Map(rows.map(row => signerOf(db,row)).map(row => [row.publicKey,row])).values()].map(row => clientView(db,row))
  };
}

// What the freelancer chose to show. Never includes the job it came from.
export function shown(db, uid) {
  return bundle(db,db.prepare(`SELECT client,record FROM confirmations
    WHERE freelancer=? AND state='accepted' AND shown=1 ORDER BY received DESC,rowid DESC LIMIT 200`).all(uid));
}

// For the two people in an accepted room. The caller checks membership.
export function roomView(db, job, client, freelancer) {
  const item = confirmation(db,job), row = item ? signerOf(db,item) : signing(db,client);
  return {
    issuer:issuerOf(db,client),
    contact:keyFor(db,freelancer,client)?.publicKey ?? null,
    client:clientView(db,row),
    record:item ? JSON.parse(item.record) : null,
    state:!item ? 'none' : withdrawn(row,item) ? 'withdrawn' : item.state,
    // False when the client has since lost the key this was signed with.
    open:!item || row.keyVersion === signing(db,client).keyVersion,
    shown:!!item?.shown
  };
}

function parsed(fail, work) {
  try { return work(); }
  catch { fail(400,'The signed data is incomplete or invalid.'); }
}

// Every accepted list must be newer, signed by this client and complete. Slots
// in stops become withdrawn and slots in adds appear. Nothing else may change.
async function checkStatus({fail}, status, {issuer,statusKey,list,previous,adds = [],stops = []}) {
  const s = parsed(fail,() => validateStatuses([status])[0].payload);
  if (s.issuer !== issuer || s.list !== list || s.issuedAt > Date.now() + 120000 || s.nextUpdate <= Date.now() ||
      !await verifyStatus(status,statusKey)) fail(400,'The status list is not signed by this client.');
  if (previous && s.revision <= JSON.parse(previous.status).payload.revision) {
    fail(409,'Your confirmations changed in another tab. Reload and try again.');
  }
  const expected = previous ? entriesOf(previous) : new Map();
  for (const slot of adds) expected.set(slot,'active');
  for (const slot of stops) expected.set(slot,'revoked');
  if (s.entries.length !== expected.size || s.entries.some(e => expected.get(e.slot) !== e.status)) {
    fail(409,'The status list does not match the confirmations on record.');
  }
  return s;
}
function sealed(fail, vault) {
  return JSON.stringify(parsed(fail,() => validateVault(vault)));
}

function saveSigning(db, fail, uid, body, vault, s) {
  const saved = db.prepare(`UPDATE client_signing SET vault=?,version=version+1,status=?,revision=?
    WHERE uid=? AND version=? AND revision<?`).run(vault,JSON.stringify(body.status),s.revision,uid,body.version,s.revision);
  if (!saved.changes) fail(409,'Your confirmations changed in another tab. Reload and try again.');
}

async function confirm(ctx, job) {
  const {db,uid,fail} = ctx;
  const body = await ctx.read();
  const held = signing(db,uid);
  const prior = confirmation(db,job.id);
  if (prior && !withdrawn(signerOf(db,prior),prior)) fail(409,'You already confirmed this job.');
  // Starting over needs no old passphrase, because it changes nothing that was
  // signed before. The new key is shown to everyone as a separate one.
  const restart = body.newKey === true && !!held;
  const row = restart ? null : held;
  const contact = keyFor(db,job.freelancer,uid);
  if (!contact) fail(409,'The freelancer has not set up confirmed work yet.');
  const vault = sealed(fail,body.vault);
  const issuer = issuerOf(db,uid);
  let pin = row && pinOf(db,row);
  if (!row) {
    pin = {issuer,label:body.client?.label,keyVersion:restart ? held.keyVersion + 1 : 1,publicKey:body.client?.publicKey,
      statusKey:body.client?.statusKey,source:'New client'};
    parsed(fail,() => validatePins([pin]));
    const name = hiddenIn(job.name) ? db.prepare('SELECT alias FROM profiles WHERE uid=?').get(uid)?.alias : job.name;
    if (pin.label !== (restart ? held.label : name)) fail(400,'Sign with the name you used for this job.');
    if (body.version !== (restart ? held.version : 0)) fail(409,'Your confirmations changed in another tab. Reload and try again.');
    if (db.prepare('SELECT 1 FROM client_signing WHERE label=? AND uid<>?').get(pin.label,uid)) {
      fail(409,'Another client already signs confirmations under this name.');
    }
  }
  const packet = await Promise.resolve().then(() => present([body.record])).catch(() => fail(400,'The signed data is incomplete or invalid.'));
  const p = packet.records[0].payload;
  if (p.holder !== contact.publicKey) fail(400,'This confirmation names a different freelancer.');
  if (p.statement !== WORK_STATEMENT) fail(400,'A confirmation here covers the work only, never the payment.');
  if ([p.title,p.work,p.period].some(text => /WP1:/i.test(text) || text.includes(job.locator))) {
    fail(400,'Keep the payment reference out of the public words.');
  }
  const list = row ? row.list : p.list;
  const s = await checkStatus(ctx,body.status,{issuer,statusKey:pin.statusKey,list,previous:row,adds:[p.slot]});
  const {findings:[found]} = await verifyPresentation(packet,{pins:[pin],statuses:[body.status]});
  if (found.status !== 'active') fail(400,'This confirmation is not signed by this client.');
  if (prior && !restart && JSON.parse(prior.record).payload.keyVersion === p.keyVersion && p.engagement !== prior.engagement) fail(400,'A correction must concern the same job.');
  transaction(db,() => {
    const latest = confirmation(db,job.id);
    if (latest?.slot !== prior?.slot) fail(409,'You already confirmed this job.');
    if (db.prepare('SELECT 1 FROM confirmations WHERE job<>? AND (slot=? OR issuance=? OR engagement=?)')
      .get(job.id,p.slot,p.issuance,p.engagement)) fail(409,'This confirmation belongs to another job.');
    if (row) saveSigning(db,fail,uid,body,vault,s);
    else if (restart) {
      const now = signing(db,uid);
      if (now.version !== held.version || now.keyVersion !== held.keyVersion) fail(409,'Your confirmations changed in another tab. Reload and try again.');
      if (former(db,uid).concat(now).some(r => [r.publicKey,r.statusKey].some(k => k === pin.publicKey || k === pin.statusKey))) fail(400,'Use new keys.');
      db.prepare(`INSERT INTO former_signing SELECT uid,keyVersion,label,publicKey,statusKey,list,vault,version,status,revision,since
        FROM client_signing WHERE uid=?`).run(uid);
      db.prepare(`UPDATE client_signing SET keyVersion=keyVersion+1,publicKey=?,statusKey=?,list=?,vault=?,version=1,status=?,revision=?,since=?
        WHERE uid=?`).run(pin.publicKey,pin.statusKey,list,vault,JSON.stringify(body.status),s.revision,Date.now(),uid);
    } else {
      if (signing(db,uid) || db.prepare('SELECT 1 FROM client_signing WHERE label=? OR publicKey=? OR statusKey=?')
        .get(pin.label,pin.publicKey,pin.statusKey)) fail(409,'Your confirmations changed in another tab. Reload and try again.');
      db.prepare(`INSERT INTO client_signing (uid,label,publicKey,statusKey,list,vault,version,status,revision,since)
        VALUES (?,?,?,?,?,?,1,?,?,?)`).run(uid,pin.label,pin.publicKey,
        pin.statusKey,list,vault,JSON.stringify(body.status),s.revision,Date.now());
    }
    db.prepare(`INSERT INTO confirmations (job,client,freelancer,record,slot,issuance,engagement,state,shown,received)
      VALUES (?,?,?,?,?,?,?,'offered',0,?) ON CONFLICT(job) DO UPDATE SET record=excluded.record,slot=excluded.slot,
      issuance=excluded.issuance,engagement=excluded.engagement,state='offered',shown=0,received=excluded.received`)
      .run(job.id,uid,job.freelancer,JSON.stringify(packet.records[0]),p.slot,p.issuance,p.engagement,Date.now());
  });
}

async function withdraw(ctx, job) {
  const {db,uid,fail} = ctx;
  const body = await ctx.read();
  const row = signing(db,uid), item = confirmation(db,job.id);
  if (!item || withdrawn(signerOf(db,item),item)) fail(409,'There is no current confirmation to withdraw.');
  if (signerOf(db,item).keyVersion !== row.keyVersion) fail(409,'This was signed with a key you no longer use, so it cannot be withdrawn.');
  const vault = sealed(fail,body.vault);
  const s = await checkStatus(ctx,body.status,{...row,issuer:issuerOf(db,uid),previous:row,stops:[item.slot]});
  transaction(db,() => saveSigning(db,fail,uid,body,vault,s));
}

// Signs nothing new. The client says again that everything not withdrawn stands.
async function renew(ctx) {
  const {db,uid,fail} = ctx;
  const body = await ctx.read();
  const row = signing(db,uid);
  if (!row) fail(404,'You have not confirmed any work yet.');
  const vault = sealed(fail,body.vault);
  const s = await checkStatus(ctx,body.status,{...row,issuer:issuerOf(db,uid),previous:row});
  transaction(db,() => saveSigning(db,fail,uid,body,vault,s));
}

async function addContact(ctx, job) {
  const {db,uid,fail} = ctx;
  const body = await ctx.read();
  const vault = sealed(fail,body.vault);
  if (typeof body.publicKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.publicKey)) fail(400,'Invalid key.');
  transaction(db,() => {
    if (body.newKey !== true && keyFor(db,uid,job.client)) fail(409,'You already receive confirmations from this client.');
    if (db.prepare('SELECT 1 FROM freelancer_keys WHERE publicKey=?').get(body.publicKey)) fail(409,'Use a separate key for each client.');
    db.prepare(`INSERT INTO freelancer_keys (uid,client,publicKey,vault) VALUES (?,?,?,?)
      ON CONFLICT(uid,client) DO UPDATE SET publicKey=excluded.publicKey,vault=excluded.vault`).run(uid,job.client,body.publicKey,vault);
  });
}

async function receive(ctx, job, accept) {
  const {db,uid,fail} = ctx;
  const body = await ctx.read(4096);
  if (typeof body.shown !== 'boolean') fail(400,'Choose whether to show this confirmation.');
  transaction(db,() => {
    const item = confirmation(db,job.id);
    if (!item || item.freelancer !== uid) fail(404,'There is no confirmation for this job yet.');
    if (accept && withdrawn(signerOf(db,item),item)) fail(409,'The client withdrew this confirmation.');
    if (item.state !== (accept ? 'offered' : 'accepted')) fail(409,accept ? 'You already accepted this.' : 'Accept the confirmation first.');
    if (accept && body.slot !== item.slot) fail(409,'The client replaced this confirmation. Read the new one first.');
    db.prepare("UPDATE confirmations SET state='accepted',shown=? WHERE job=?").run(Number(body.shown),job.id);
  });
}

// Account-free. A reader who already has a file can ask for that client's keys
// and whether they took anything back. The ID is random and 128 bits long, so it
// cannot be guessed. An ID that exists but never signed looks like any other
// unknown ID, and the state of the account's profile never changes the answer.
export function handlePublic({db,path,method,send,fail}) {
  const id = clientPattern.exec(path)?.[1];
  if (id === undefined) return false;
  if (method !== 'GET') fail(405,'Method not allowed');
  const uid = db.prepare('SELECT uid FROM client_ids WHERE issuer=?').get(id)?.uid;
  const client = uid ? clientView(db,signing(db,uid)) : null;
  if (!client) fail(404,'This marketplace does not know that client.');
  send(200,{client,former:former(db,uid).map(row => clientView(db,row))});
  return true;
}

export async function handle(ctx) {
  const {db,uid,path,method,send,fail} = ctx;
  const person = personPattern.exec(path)?.[1];
  if (person) {
    if (method !== 'GET') fail(405,'Method not allowed');
    if (person !== uid && !db.prepare('SELECT 1 FROM profiles WHERE uid=? AND visible=1').get(person)) fail(404,'Profile not found');
    send(200,shown(db,person));
    return true;
  }
  if (path === '/api/confirmations' && method === 'GET') {
    const rows = db.prepare(`SELECT c.*,j.title FROM confirmations c JOIN market_jobs j ON j.id=c.job
      WHERE c.freelancer=? ORDER BY c.received DESC,c.rowid DESC`).all(uid);
    const list = bundle(db,rows);
    list.confirmations = rows.map((row,i) => ({...list.confirmations[i],job:row.job,title:row.title,state:row.state,shown:!!row.shown}));
    list.keys = db.prepare('SELECT client,publicKey,vault FROM freelancer_keys WHERE uid=? ORDER BY rowid').all(uid)
      .map(({client,publicKey,vault}) => ({issuer:issuerOf(db,client),publicKey,vault:JSON.parse(vault)}));
    send(200,list);
    return true;
  }
  if (path === '/api/signing' && method === 'GET') {
    const row = signing(db,uid);
    send(200,{signing:row ? {client:clientView(db,row),vault:JSON.parse(row.vault),version:row.version,
      former:former(db,uid).map(r => clientView(db,r))} : null});
    return true;
  }
  if (path === '/api/signing/renew' && method === 'POST') {
    await renew(ctx);
    send(200,{ok:true});
    return true;
  }
  const match = jobPattern.exec(path);
  if (!match) return false;
  if (method !== 'POST') fail(405,'Method not allowed');
  const [,id,action] = match;
  const job = db.prepare(`SELECT j.id,j.owner AS client,j.client AS name,r.freelancer,r.stage,r.locator,r.endedBy FROM market_jobs j
    JOIN market_rooms r ON r.job=j.id WHERE j.id=?`).get(id);
  if (!job || ![job.client,job.freelancer].includes(uid)) fail(404,'Project not found.');
  const actor = ['confirmation','confirmation/withdraw'].includes(action) ? 'client' : 'freelancer';
  if (job[actor] !== uid) fail(403,actor === 'client' ? 'Only the client can confirm this job.' : 'Only the freelancer can do this.');
  if (job.endedBy) fail(409,'This contract ended before the work was accepted.');
  if (action !== 'contact' && job.stage !== 'accepted') fail(409,'Accept the delivery before confirming the job.');
  if (action === 'contact') await addContact(ctx,job);
  else if (action === 'confirmation') await confirm(ctx,job);
  else if (action === 'confirmation/withdraw') await withdraw(ctx,job);
  else await receive(ctx,job,action === 'confirmation/accept');
  send(200,{ok:true});
  return true;
}
