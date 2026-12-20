import { randomBytes, randomUUID } from 'node:crypto';
import { fixName, getProfile, payableName } from './portfolio.mjs';
import * as confirmations from './confirmations.mjs';

export function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS market_jobs (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id),
      client TEXT NOT NULL, title TEXT NOT NULL, skill TEXT NOT NULL,
      brief TEXT NOT NULL, zats INTEGER NOT NULL CHECK(zats > 0), due TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS market_applications (
      id TEXT PRIMARY KEY, job TEXT NOT NULL REFERENCES market_jobs(id),
      applicant TEXT NOT NULL REFERENCES users(id), profile TEXT NOT NULL,
      message TEXT NOT NULL, zats INTEGER NOT NULL CHECK(zats > 0),
      UNIQUE(job, applicant)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS market_rooms (
      job TEXT PRIMARY KEY REFERENCES market_jobs(id),
      freelancer TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL CHECK(stage IN ('hired','agreed','submitted','revision','accepted')),
      scope TEXT NOT NULL, zats INTEGER NOT NULL CHECK(zats > 0), due TEXT NOT NULL,
      milestones TEXT NOT NULL, clientAgreed INTEGER NOT NULL DEFAULT 0,
      freelancerAgreed INTEGER NOT NULL DEFAULT 0, delivery TEXT NOT NULL DEFAULT '',
      feedback TEXT NOT NULL DEFAULT '', paymentName TEXT NOT NULL, locator TEXT NOT NULL UNIQUE,
      FOREIGN KEY(job, freelancer) REFERENCES market_applications(job, applicant)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS market_messages (
      seq INTEGER PRIMARY KEY, job TEXT NOT NULL REFERENCES market_rooms(job),
      role TEXT NOT NULL CHECK(role IN ('client','freelancer')), text TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS market_thread ON market_messages(job,seq);
    CREATE TABLE IF NOT EXISTS market_offers (
      job TEXT NOT NULL REFERENCES market_rooms(job), version INTEGER NOT NULL,
      zats INTEGER NOT NULL, due TEXT NOT NULL, scope TEXT NOT NULL, milestones TEXT NOT NULL,
      PRIMARY KEY(job,version)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS market_deliveries (
      job TEXT NOT NULL REFERENCES market_rooms(job), number INTEGER NOT NULL,
      delivery TEXT NOT NULL, submittedAt TEXT, PRIMARY KEY(job,number)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS market_reviews (
      job TEXT NOT NULL, number INTEGER NOT NULL, feedback TEXT NOT NULL,
      decision TEXT NOT NULL CHECK(decision IN ('revision','accepted')),
      PRIMARY KEY(job,number), FOREIGN KEY(job,number) REFERENCES market_deliveries(job,number)
    ) STRICT;
    -- Older rooms only have one structured delivery. Never infer versions from chat text.
    INSERT OR IGNORE INTO market_offers
      SELECT job,1,zats,due,scope,milestones FROM market_rooms;
    INSERT OR IGNORE INTO market_deliveries
      SELECT job,1,delivery,NULL FROM market_rooms WHERE delivery<>'';
    INSERT OR IGNORE INTO market_reviews
      SELECT job,1,feedback,stage FROM market_rooms WHERE stage IN ('revision','accepted');
  `);
  confirmations.init(db);
  const add = (table,column,definition) => {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };
  add('market_jobs','closed','INTEGER NOT NULL DEFAULT 0');
  add('market_rooms','paymentNext',"TEXT NOT NULL DEFAULT ''"); // Waits for the client's answer.
  add('market_rooms','endedBy',"TEXT NOT NULL DEFAULT ''");
  add('market_rooms','endNote',"TEXT NOT NULL DEFAULT ''");
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='profiles'").get()) {
    db.exec(`UPDATE profiles SET nameFixed=1 WHERE uid IN
      (SELECT owner FROM market_jobs UNION SELECT applicant FROM market_applications)`);
  }
}

function field(value, name, max, fail) {
  if (typeof value !== 'string' || !value.trim() || value.length > max ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    fail(400, `Enter ${name} using up to ${max} characters.`);
  }
  return value.trim();
}

function date(value, fail) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) {
    fail(400, 'Enter a valid due date in YYYY-MM-DD format.');
  }
  // Half a day of tolerance, because today is not the same date everywhere.
  if (value < new Date(Date.now() - 43200000).toISOString().slice(0,10)) fail(400, 'Choose a due date that has not passed.');
  return value;
}

// Parse and format without fractional floating-point arithmetic.
function zats(value, fail) {
  if (typeof value !== 'string' || !/^\d{1,8}(\.\d{1,8})?$/.test(value)) {
    fail(400, 'Enter a positive ZEC amount with up to eight decimal places.');
  }
  const [whole, part = ''] = value.split('.');
  const units = Number(whole + part.padEnd(8,'0'));
  if (!Number.isSafeInteger(units) || units < 1) fail(400, 'Enter a valid positive ZEC amount.');
  if (units > 2100000000000000) fail(400, 'There are only 21 million ZEC. Enter a smaller amount.');
  return units;
}
function amount(units) {
  const s = String(units).padStart(9,'0');
  const part = s.slice(-8).replace(/0+$/, '');
  return s.slice(0,-8) + (part ? '.' + part : '');
}

const jobQuery = `
  SELECT j.*, CASE WHEN r.job IS NULL THEN CASE WHEN j.closed THEN 'closed' ELSE 'open' END
                   WHEN (j.owner=:viewer OR r.freelancer=:viewer) AND r.endedBy<>'' THEN 'ended'
                   WHEN j.owner=:viewer OR r.freelancer=:viewer THEN r.stage ELSE 'closed' END AS stage,
         EXISTS(SELECT 1 FROM market_applications a WHERE a.job=j.id AND a.applicant=:viewer) AS applied,
         j.owner=:viewer AS mine
  FROM market_jobs j LEFT JOIN market_rooms r ON r.job=j.id`;

// A posting shows the client's name. The account ID stays private.
function jobView({id,owner,client,title,skill,brief,zats,due,stage,applied,mine}) {
  return {id,owner:mine ? owner : null,client,title,skill,brief,amount:amount(zats),due,stage,applied:!!applied};
}

function findJob({db,uid,fail}, id) {
  const row = db.prepare(jobQuery + ' WHERE j.id=:id').get({viewer:uid,id});
  if (!row || (row.stage !== 'open' && row.owner !== uid && !row.applied)) {
    fail(404, 'Project not found.');
  }
  return jobView(row);
}

const stageOf = room => room.endedBy ? 'ended' : room.stage;

function readJob({db,uid}, job) {
  const {owner} = db.prepare('SELECT owner FROM market_jobs WHERE id=?').get(job.id);
  const applications = db.prepare(`
    SELECT id,applicant,profile,message,zats FROM market_applications
    WHERE job=? AND (applicant=? OR ?) ORDER BY rowid`
  ).all(job.id,uid,Number(job.owner === uid)).map(a => ({
    id:a.id, applicant:a.applicant, profile:JSON.parse(a.profile),
    message:a.message, amount:amount(a.zats), confirmed:confirmations.shown(db,a.applicant)
  }));
  const r = db.prepare('SELECT * FROM market_rooms WHERE job=? AND (freelancer=? OR ?)')
    .get(job.id,uid,Number(job.owner === uid));
  const room = r ? {
    client:owner === uid ? owner : null, freelancer:r.freelancer, revision:r.revision, stage:stageOf(r),
    endedBy:r.endedBy, endNote:r.endNote, paymentNext:r.paymentNext,
    amount:amount(r.zats), due:r.due, scope:r.scope, milestones:JSON.parse(r.milestones),
    clientAgreed:!!r.clientAgreed, freelancerAgreed:!!r.freelancerAgreed,
    delivery:r.delivery, feedback:r.feedback, paymentName:r.paymentName, locator:r.locator,
    termsVersion:db.prepare('SELECT MAX(version) AS version FROM market_offers WHERE job=?').get(job.id).version,
    versions:db.prepare(`SELECT d.number,d.delivery,d.submittedAt,
      COALESCE(v.feedback,'') AS feedback, COALESCE(v.decision,'submitted') AS decision
      FROM market_deliveries d LEFT JOIN market_reviews v USING(job,number)
      WHERE d.job=? ORDER BY d.number`).all(job.id),
    messages:db.prepare('SELECT role,text FROM market_messages WHERE job=? ORDER BY seq').all(job.id),
    confirmation:confirmations.roomView(db,job.id,owner,r.freelancer)
  } : null;
  return {job,applications,room};
}

function publish(ctx, body) {
  const {db,uid,fail} = ctx;
  const client = getProfile(db,uid,'applicant');
  if (!client) fail(409, 'Create a profile before posting work.');
  const id = randomUUID();
  db.prepare(`INSERT INTO market_jobs (id,owner,client,title,skill,brief,zats,due)
              VALUES (?,?,?,?,?,?,?,?)`).run(
    id,uid,client.alias,field(body.title,'a title',100,fail),field(body.skill,'a skill',80,fail),
    field(body.brief,'a project brief',4000,fail),zats(body.amount,fail),date(body.due,fail)
  );
  fixName(db,uid);
  return {job:findJob(ctx,id)};
}

function apply({db,uid,fail}, job, body) {
  if (job.owner === uid) fail(403, 'You cannot apply to your own project.');
  if (job.stage !== 'open') fail(409, 'This project has closed.');
  if (job.applied) fail(409, 'You already applied to this project.');
  const profile = getProfile(db,uid,'applicant');
  if (!profile) fail(409, 'Create a profile before applying.');
  db.prepare(`INSERT INTO market_applications (id,job,applicant,profile,message,zats)
              VALUES (?,?,?,?,?,?)`).run(
    randomUUID(),job.id,uid,JSON.stringify(profile),field(body.message,'a proposal',2000,fail),
    zats(body.amount,fail)
  );
  fixName(db,uid);
}

function hire({db,uid,fail}, job, body) {
  if (uid !== job.owner) fail(403, 'Only the client can hire for this project.');
  if (job.stage !== 'open') fail(409, 'The client already hired someone.');
  const id = field(body.applicationId,'an application ID',36,fail);
  const a = db.prepare('SELECT applicant,zats FROM market_applications WHERE job=? AND id=?')
    .get(job.id,id);
  if (!a) fail(404, 'Application not found for this project.');
  const profile = getProfile(db,a.applicant,'owner');
  if (!profile) fail(409, 'This applicant is no longer available.');
  db.prepare(`INSERT INTO market_rooms (job,freelancer,stage,scope,zats,due,milestones,paymentName,locator)
              VALUES (?,?,'hired',?,?,?,?,?,?)`).run(
    job.id,a.applicant,job.brief,a.zats,job.due,JSON.stringify(['Final delivery']),
    payableName(profile.zns) ? profile.zns : '',randomBytes(16).toString('hex')
  );
  db.prepare('INSERT INTO market_offers SELECT job,1,zats,due,scope,milestones FROM market_rooms WHERE job=?')
    .run(job.id);
}

function close({db,uid,fail}, job) {
  if (uid !== job.owner) fail(403, 'Only the client can close this job.');
  if (job.stage !== 'open') fail(409, 'This job is no longer open.');
  db.prepare('UPDATE market_jobs SET closed=1 WHERE id=?').run(job.id);
}

function withdraw({db,uid,fail}, job) {
  if (job.stage !== 'open') fail(409, 'The client has already closed this job.');
  const removed = db.prepare('DELETE FROM market_applications WHERE job=? AND applicant=?').run(job.id,uid);
  if (!removed.changes) fail(404, 'You have not applied to this job.');
}

function changeRoom({db,uid,fail}, job, body) {
  const r = db.prepare('SELECT * FROM market_rooms WHERE job=?').get(job.id);
  if (!r || (uid !== job.owner && uid !== r.freelancer)) fail(403, 'Only project participants can update the room.');
  const role = uid === job.owner ? 'client' : 'freelancer';
  // A message changes nothing that was agreed, so it never blocks the other side.
  if (body.action === 'chat') return note(field(body.text,'a message',2000,fail));
  if (!Number.isSafeInteger(body.revision) || body.revision !== r.revision) {
    fail(409, 'The room has changed. Refresh and review the latest terms.');
  }
  const last = db.prepare('SELECT COALESCE(MAX(number),0) AS n FROM market_deliveries WHERE job=?').get(job.id).n;
  function requireStage(stages, actor) {
    if (actor && role !== actor) fail(403, 'This action belongs to the other participant.');
    if (!stages.includes(stageOf(r))) fail(409, 'That action is unavailable at this stage.');
  }
  function note(text) {
    db.prepare('INSERT INTO market_messages (job,role,text) VALUES (?,?,?)').run(job.id,role,text);
  }
  switch (body.action) {
    case 'end':
      requireStage(['hired','agreed','submitted','revision']);
      r.endNote = field(body.text,'a short reason',1000,fail);
      r.endedBy = role;
      note('Ended this contract.');
      break;
    // Where the money goes never changes on one person's word.
    case 'offerName': {
      requireStage(['hired','agreed','submitted','revision','accepted'],'freelancer');
      const name = field(body.name,'a payment name',68,fail).toLowerCase();
      if (!payableName(name)) fail(400,'Enter a .zcash name with lowercase letters and digits only. Zingo does not accept others.');
      if (name === r.paymentName) fail(409,'This is already the payment name.');
      r.paymentNext = name;
      note(`Asked to be paid at ${name}.`);
      break;
    }
    case 'agreeName':
    case 'declineName':
      requireStage(['hired','agreed','submitted','revision','accepted'],'client');
      if (!r.paymentNext || body.name !== r.paymentNext) fail(409,'The payment name has changed. Read the new one first.');
      note(body.action === 'agreeName' ? `Agreed to pay ${r.paymentNext}.` : `Declined ${r.paymentNext} as the payment name.`);
      if (body.action === 'agreeName') r.paymentName = r.paymentNext;
      r.paymentNext = '';
      break;
    case 'propose':
      requireStage(['hired']);
      if (!Array.isArray(body.milestones) || !body.milestones.length || body.milestones.length > 10) {
        fail(400,'Include one to ten milestones.');
      }
      r.milestones = JSON.stringify(body.milestones.map(m => field(m,'a milestone',200,fail)));
      r.scope = field(body.scope,'a scope',4000,fail);
      r.due = date(body.due,fail);
      r.zats = zats(body.amount,fail);
      r.clientAgreed = Number(role === 'client');
      r.freelancerAgreed = Number(role === 'freelancer');
      db.prepare(`INSERT INTO market_offers SELECT ?,MAX(version)+1,?,?,?,? FROM market_offers WHERE job=?`)
        .run(job.id,r.zats,r.due,r.scope,r.milestones,job.id);
      note(`Proposed ${amount(r.zats)} ZEC, due ${r.due}.`);
      break;
    case 'agree':
      requireStage(['hired']);
      if (r[role+'Agreed']) fail(409,'You already agreed to these terms.');
      r[role+'Agreed'] = 1;
      if (r.clientAgreed && r.freelancerAgreed) r.stage = 'agreed';
      note('Agreed to the current terms.');
      break;
    case 'submit':
      requireStage(['agreed','revision'],'freelancer');
      r.delivery = field(body.text,'your delivery',12000,fail);
      r.feedback = '';
      r.stage = 'submitted';
      db.prepare('INSERT INTO market_deliveries VALUES (?,?,?,?)')
        .run(job.id,last+1,r.delivery,new Date().toISOString());
      note(`Submitted version ${last+1}.`);
      break;
    case 'revise':
      requireStage(['submitted'],'client');
      r.feedback = field(body.text,'the requested changes',2000,fail);
      r.stage = 'revision';
      db.prepare('INSERT INTO market_reviews VALUES (?,?,?,?)').run(job.id,last,r.feedback,r.stage);
      note(`Requested changes to version ${last}.`);
      break;
    case 'accept':
      requireStage(['submitted'],'client');
      r.stage = 'accepted';
      db.prepare('INSERT INTO market_reviews VALUES (?,?,?,?)').run(job.id,last,'',r.stage);
      note(`Accepted version ${last}.`);
      break;
    default:
      fail(400,'Unknown project action.');
  }
  db.prepare(`UPDATE market_rooms SET revision=revision+1, stage=?, scope=?, due=?, zats=?,
    milestones=?, clientAgreed=?, freelancerAgreed=?, delivery=?, feedback=?,
    paymentName=?, paymentNext=?, endedBy=?, endNote=? WHERE job=?`).run(
    r.stage,r.scope,r.due,r.zats,r.milestones,r.clientAgreed,r.freelancerAgreed,r.delivery,r.feedback,
    r.paymentName,r.paymentNext,r.endedBy,r.endNote,job.id
  );
}

export async function handle(ctx) {
  const {method,path,db,uid,read,send,fail} = ctx;
  const match = /^\/api\/jobs(?:\/([0-9a-f-]{36})(?:\/(apply|hire|room|close|withdraw))?)?$/.exec(path);
  if (!match) return false;
  const [,id,action] = match;
  if (!uid) fail(401,'Sign in to continue.');
  if (method === 'GET' && !action) {
    if (id) send(200,readJob(ctx,findJob(ctx,id)));
    else {
      const rows = db.prepare(jobQuery + `
        WHERE (r.job IS NULL AND NOT j.closed) OR j.owner=:viewer OR applied ORDER BY j.rowid DESC`).all({viewer:uid});
      send(200,{jobs:rows.map(jobView)});
    }
    return true;
  }
  if (method !== 'POST' || (id && !action)) return false;
  const body = await read();
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400,'Expected a JSON object.');
  let result = {ok:true};
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!id) result = publish(ctx,body);
    else {
      const job = findJob(ctx,id);
      if (action === 'apply') apply(ctx,job,body);
      if (action === 'hire') hire(ctx,job,body);
      if (action === 'room') changeRoom(ctx,job,body);
      if (action === 'close') close(ctx,job);
      if (action === 'withdraw') withdraw(ctx,job);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  send(id ? 200 : 201,result);
  return true;
}
