// One file for someone outside the marketplace, and the plain reading of it.
// The file carries the keys its issuers claim to use. Those keys only tell an
// intact file from an altered one. They never decide who a client is.
import {
  PAID_STATEMENT, parseJSON, validatePacket, validatePins, validateRequest, validateStatuses, verifyPresentation
} from './core.mjs';

const KIND = 'workproof.share.v1';
const REQUEST_PREFIX = 'WPR1.';
const LIMIT = 2 * 1024 * 1024;
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const bytesOf = value => new TextEncoder().encode(value);

// Eighty bits of a SHA-256 over everything a person relies on when they trust a
// client: the name, the stable ID and both public keys.
export async function clientCode(pin) {
  const fields = [pin.issuer,pin.keyVersion,pin.label,pin.publicKey,pin.statusKey];
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytesOf('workproof.client.v1\n' + JSON.stringify(fields))));
  let bits = 0n;
  for (const byte of hash.subarray(0,10)) bits = bits << 8n | BigInt(byte);
  let code = '';
  for (let i = 75n; i >= 0n; i -= 5n) code += alphabet[Number(bits >> i & 31n)];
  return code.match(/.{4}/g).join('-');
}
export const plainCode = text => String(text).toUpperCase().replace(/[\s-]/g,'')
  .replaceAll('O','0').replace(/[IL]/g,'1');

// A request is short enough to paste into a message.
export function requestText(request) {
  validateRequest(request);
  return REQUEST_PREFIX + btoa(String.fromCharCode(...bytesOf(JSON.stringify(request))))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export function readRequest(text) {
  const value = String(text).replace(/\s+/g,'');
  try {
    if (value.length > 4096) throw 0;
    const json = value.startsWith(REQUEST_PREFIX) ?
      Uint8Array.from(atob(value.slice(REQUEST_PREFIX.length).replaceAll('-','+').replaceAll('_','/')),c => c.charCodeAt(0)) :
      String(text).trim();
    return validateRequest(parseJSON(json,4096));
  } catch {
    throw new Error('This request is incomplete. Copy the whole text, starting with ' + REQUEST_PREFIX);
  }
}

export function validateShare(share) {
  if (!share || Object.keys(share).sort().join() !== 'issuers,kind,presentation,statuses' || share.kind !== KIND) {
    throw new TypeError('Not a Workproof share file');
  }
  validatePacket(share.presentation);
  validateStatuses(share.statuses);
  validatePins(share.issuers);
  return share;
}
export function makeShare(presentation, statuses, issuers) {
  return validateShare(structuredClone({kind:KIND,presentation,statuses,
    issuers:issuers.map(pin => ({...pin,source:'Supplied with this file. Not checked.'}))}));
}
export function readShare(bytes) {
  let value;
  try { value = parseJSON(bytes,LIMIT); }
  catch { throw new Error('This file is damaged or is not a Workproof file. Ask for it again.'); }
  try { return validateShare(value); }
  catch { throw new Error('This is not a complete Workproof file. Ask the freelancer to save it again.'); }
}

// Jobs are grouped by client and by the freelancer key that client used. Two
// confirmed jobs in one group are repeat work. Milestones of one job count once.
export function groupWork(findings) {
  const groups = new Map();
  for (const finding of findings) {
    const {issuer,label,holder,engagement} = finding.record;
    const key = issuer + ':' + holder;
    if (!groups.has(key)) groups.set(key,{issuer,label,holder,items:[],jobs:new Set()});
    const group = groups.get(key);
    group.items.push(finding);
    if (stands(finding)) group.jobs.add(engagement);
  }
  return [...groups.values()].map(({jobs,...group}) => ({...group,jobs:jobs.size}));
}
// The signature holds and no withdrawal is known. The status may be old.
export const stands = finding => ['active','stale'].includes(finding.status);

const samePin = (a,b) => ['issuer','label','keyVersion','publicKey','statusKey'].every(key => a[key] === b[key]);

// trusted: keys this reader confirmed with the client. listed: keys fetched from
// the marketplace. Both come from outside the file. Anything else is unchecked.
export async function reviewShare(share, {trusted = [], listed = [], statuses = [], request = null, state = {}, now = Date.now()} = {}) {
  validateShare(share);
  const named = new Set(share.presentation.records.map(r => r.payload.issuer));
  const basis = new Map();
  const pins = [];
  for (const [source,list] of [['confirmed',trusted],['listed',listed]]) {
    for (const pin of list) {
      if (!named.has(pin.issuer) || basis.has(pin.issuer)) continue;
      basis.set(pin.issuer,source);
      pins.push(pin);
    }
  }
  const known = [...statuses,...share.statuses].filter(s => named.has(s.payload.issuer));
  const result = await verifyPresentation(share.presentation,{pins,statuses:known,request,state,now});
  // The file's own keys answer one question only: was it altered after signing?
  const own = await verifyPresentation({...share.presentation,request:null,responses:[]},
    {pins:share.issuers,statuses:share.statuses,now});
  const findings = result.findings.map((finding,i) => {
    const {issuer} = finding.record;
    const trust = basis.get(issuer) || 'unchecked';
    if (trust === 'unchecked') {
      const inner = own.findings[i];
      const status = inner.status === 'issuer-mismatch' ? 'invalid-signature' : inner.status;
      return {...finding,status,asOf:inner.asOf,valid:false,trust};
    }
    const claimed = share.issuers.find(pin => pin.issuer === issuer);
    const pin = pins.find(p => p.issuer === issuer);
    if (claimed && !samePin(claimed,pin)) return {...finding,status:'other-key',valid:false,trust};
    return {...finding,trust};
  });
  const clients = groupWork(findings).map(group => ({...group,trust:group.items[0].trust,
    claimed:share.issuers.find(pin => pin.issuer === group.issuer) || null}));
  return {clients,findings,control:result.control,reason:result.reason,state:result.state};
}

const count = (n,one,many = one + 's') => n + ' ' + (n === 1 ? one : many);
const broken = ['invalid-signature','issuer-mismatch','other-key','conflict','future'];

// Words for someone who has never seen a signature. Order matters: whatever
// makes the file unsafe comes first, what it cannot show comes last.
export function explain({clients,findings,control,reason}) {
  const bad = findings.filter(f => broken.includes(f.status));
  const gone = findings.filter(f => ['revoked','superseded'].includes(f.status));
  const good = findings.filter(stands);
  const lines = [];
  for (const client of clients) {
    if (!client.jobs) continue;
    const again = client.jobs > 1 ? ' for the same freelancer. This is repeat work for one client' : '';
    const jobs = count(client.jobs,client.jobs > 1 ? 'separate job' : 'job');
    lines.push(client.trust === 'unchecked' ?
      `Someone using the name ${client.label} signed ${jobs}${again}. You have not checked who that is.` :
      `${client.label} confirmed ${jobs}${again}.`);
  }
  if (gone.length) lines.push(gone.length === findings.length && gone.length === 1 ? 'The client took this confirmation back. Do not count it.' :
    count(gone.length,'confirmation was','confirmations were') + ' taken back by the client. Do not count ' + (gone.length === 1 ? 'it.' : 'them.'));
  const unchecked = clients.some(c => c.trust === 'unchecked');
  let tone = 'good', headline;
  if (bad.length) {
    tone = 'bad';
    headline = 'Do not rely on this file';
    lines.unshift(bad.some(f => f.status === 'other-key') ?
      'It is signed with a different key from the one known for this client. Someone else may be using the client’s name.' :
      count(bad.length,'entry does','entries do') + ' not match what was signed. The text may have been changed afterwards.');
  } else if (!good.length) {
    tone = gone.length ? 'bad' : 'unsure';
    headline = gone.length ? 'Withdrawn by the client' : 'Nothing here can be confirmed';
    if (!gone.length) lines.push(findings.every(f => f.status === 'expired') ?
      'These confirmations are more than a year old and have run out.' :
      'There is no usable record of whether these confirmations still stand.');
  } else if (unchecked) {
    tone = 'unsure';
    headline = 'The file is intact, but the client is not checked';
  } else {
    const jobs = clients.reduce((sum,c) => sum + c.jobs,0);
    const names = clients.filter(c => c.jobs);
    headline = `${count(jobs,'job')} confirmed by ${names.length === 1 ? names[0].label : count(names.length,'client')}`;
  }
  lines.push({
    verified:'The freelancer answered your request, so this file was made for you by the person who holds these confirmations.',
    'not-requested':'This is a copy. It does not show whether the person who sent it is the freelancer. Send them a request to find out.',
    replay:'This answer was already used once. Ask for a new one if you need to know who is sending it.',
    expired:'Your request ran out before this file was checked. Send a new one to find out who is sending it.',
    'wrong-request':'This file answers a different request, not yours. Send a new one to find out who is sending it.',
    'invalid-response':'The answer to your request does not match this file, so the sender is not confirmed.'
  }[reason]);
  if (good.some(f => f.status === 'stale')) {
    lines.push('It is more than a day since the last word on withdrawals. The client may have taken something back since then.');
  }
  lines.push(good.some(f => f.record.statement === PAID_STATEMENT) ?
    'A client also says they paid in ZEC. That is their word. This file cannot show a payment.' :
    'The client confirms the work only. This file says nothing about payment.');
  return {tone,headline,lines,control};
}
