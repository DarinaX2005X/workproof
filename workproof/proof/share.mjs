// One file for someone outside the marketplace, and the plain reading of it.
// The file carries the keys its issuers claim to use. Those keys only tell an
// intact file from an altered one. They never decide who a client is.
import {
  WORK_STATEMENT, parseJSON, validatePacket, validatePins, validateRequest, validateStatuses, verifyPresentation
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

// The signature was checked against a key and the name matches that key. Every
// other status is an unproven claim, whatever client it mentions.
const authentic = new Set(['active','stale','revoked','superseded','expired','unknown-status','rollback','duplicate','conflict']);
export const proven = finding => authentic.has(finding.status);
// Proven, and a list the client still stands behind says it was not withdrawn.
// Only these count as confirmed jobs or repeat work.
// Inside the marketplace an older list still counts, because the page has just
// asked for the newest one. The caller marks that with live and shows the date.
export const stands = finding => finding.status === 'active' || (finding.status === 'stale' && finding.live === true);

// Groups proven records by client key and by the freelancer key that client used.
// A client who started a new key gets a separate group, never a silent merge.
// Two confirmed jobs in one group are repeat work. Milestones of one job count
// once. Unproven records never name, create or join a group.
export function groupWork(findings) {
  const groups = new Map();
  for (const finding of findings.filter(proven)) {
    const {issuer,keyVersion,label,holder,engagement} = finding.record;
    const key = [issuer,keyVersion,label,holder].join('\n');
    if (!groups.has(key)) groups.set(key,{issuer,keyVersion,label,holder,items:[],jobs:new Set()});
    const group = groups.get(key);
    group.items.push(finding);
    if (stands(finding)) group.jobs.add(engagement);
  }
  return [...groups.values()].map(({jobs,...group}) => ({...group,jobs:jobs.size}));
}

// Checks any number of confirmations. One presentation holds 32, so a long list
// goes through in parts. What is remembered about withdrawals carries over.
export async function checkAll(confirmations, clients, state = {}, now = Date.now()) {
  const findings = [];
  for (let i = 0; i < confirmations.length; i += 32) {
    const records = confirmations.slice(i,i + 32).map(c => c.record);
    const issuers = new Set(records.map(r => r.payload.issuer));
    const part = clients.filter(c => issuers.has(c.pin.issuer));
    const before = state;
    const result = await verifyPresentation({v:1,type:'presentation',network:'testnet',records,request:null,responses:[]},
      {pins:part.map(c => c.pin),statuses:part.map(c => c.status),state,now});
    state = remember(result.state,before,records);
    findings.push(...result.findings);
  }
  return {findings,state};
}

// A list can name thousands of withdrawals. Only those of records that were
// looked at are worth keeping. The list's revision still exposes older lists.
function remember(state, before, records) {
  const key = t => [t.issuer,t.list,t.slot].join();
  const wanted = new Set([...(before.terminal ?? []).map(key),...records.map(r => key(r.payload))]);
  return {...state,terminal:state.terminal.filter(t => wanted.has(key(t)))};
}

// Finds words about money in what a client wrote. It cannot know every phrase or
// language, so no sentence in the product promises that such words are absent.
const money = /(?<!\p{L})(?:(?:pre|re|un|over)?pa(?:y|ys|ying|yment|yments|id)|invoic\w*|settled|refund\w*|salar(?:y|ies)|wages?|fees?|prices?|costs?|deposits?|escrow|zec|taz|zcash|usd|eur|gbp|btc|оплат\p{L}*|оплач\p{L}*|заплат\p{L}*|pagad[oa]s?|payée?s?|bezahlt)(?!\p{L})|[$€£¥₿]/iu;
export const moneyIn = record => [record.title,record.work,record.period].map(t => money.exec(t)?.[0]).find(Boolean) ?? '';

const keyOf = x => x.issuer + ':' + x.keyVersion;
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
      if (!named.has(pin.issuer) || basis.has(keyOf(pin))) continue;
      basis.set(keyOf(pin),source);
      pins.push(pin);
    }
  }
  const known = [...statuses,...share.statuses].filter(s => named.has(s.payload.issuer));
  const result = await verifyPresentation(share.presentation,{pins,statuses:known,request,state,now});
  // The file's own keys answer one question only: was it altered after signing?
  const own = await verifyPresentation({...share.presentation,request:null,responses:[]},
    {pins:share.issuers,statuses:share.statuses,now});
  const findings = result.findings.map((finding,i) => {
    const trust = basis.get(keyOf(finding.record)) || 'unchecked';
    // This client is known, but not with this key.
    if (trust === 'unchecked' && pins.some(p => p.issuer === finding.record.issuer)) return {...finding,status:'other-key',trust};
    if (trust === 'unchecked') {
      const {status,asOf} = own.findings[i];
      return {...finding,status:status === 'unknown-issuer' ? 'no-key' : status,asOf,valid:false,trust};
    }
    if (proven(finding)) return {...finding,trust};
    const same = p => keyOf(p) === keyOf(finding.record);
    const pin = pins.find(same), claimed = share.issuers.find(same);
    const foreign = claimed && !samePin(claimed,pin);
    return {...finding,status:foreign ? 'other-key' : finding.status,trust};
  });
  const plain = name => name.normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
  const clients = groupWork(findings).map(group => ({...group,trust:group.items[0].trust,
    claimed:share.issuers.find(p => keyOf(p) === keyOf(group)) || null,
    // Same name as someone this reader checked, but a different client.
    namesake:trusted.some(p => p.issuer !== group.issuer && plain(p.label) === plain(group.label))}));
  const unverified = findings.filter(f => !proven(f));
  return {clients,unverified,findings,control:result.control,reason:result.reason,
    state:remember(result.state,state,share.presentation.records)};
}

const count = (n,one,many = one + 's') => n + ' ' + (n === 1 ? one : many);

// Words for someone who has never seen a signature. Order matters: whatever
// makes the file unsafe comes first, what it cannot show comes last.
export function explain({clients,findings,control,reason}) {
  const bad = findings.filter(f => !proven(f) || f.status === 'conflict');
  const gone = findings.filter(f => ['revoked','superseded'].includes(f.status));
  const good = findings.filter(stands);
  const old = findings.filter(f => f.status === 'stale');
  const dated = list => new Date(Math.min(...list.map(f => f.asOf))).toISOString().slice(0,10);
  const lines = [];
  const names = clients.filter(c => c.jobs);
  const separate = new Set(names.map(c => c.issuer)).size;
  for (const client of names) {
    const again = client.jobs > 1 ? ' for the same freelancer. This is repeat work for one client' : '';
    const signed = client.items.filter(stands).length;
    const jobs = count(client.jobs,client.jobs > 1 ? 'separate job' : 'job') + (client.jobs === 1 && signed > 1 ? ` in ${signed} stages` : '');
    lines.push(client.trust === 'unchecked' ?
      `Someone using the name ${client.label} signed ${jobs}${again}. You have not checked who that is.` :
      `${client.label} confirmed ${jobs}${again}.`);
    if (signed > client.jobs) lines.push('Stages of one job count once, because the client signed them under the same job.');
  }
  const twice = pick => names.some((a,i) => names.some((b,j) => j > i && a.issuer === b.issuer && pick(a) !== pick(b)));
  if (twice(c => c.keyVersion)) lines.push('One client signed with two keys. Only the client can tell you that both are theirs.');
  if (twice(c => c.holder)) lines.push('One client used different codes for the freelancer here, so these jobs may belong to different people.');
  for (const client of clients.filter(c => c.namesake)) {
    lines.unshift(`You already checked a client called ${client.label}. This is a different one with the same name.`);
  }
  if (gone.length) lines.push(gone.length === findings.length && gone.length === 1 ? 'The client took this confirmation back. Do not count it.' :
    count(gone.length,'confirmation was','confirmations were') + ' taken back by the client. Do not count ' + (gone.length === 1 ? 'it.' : 'them.'));
  if (old.length) {
    lines.push(`${count(old.length,'confirmation was','confirmations were')} signed, but the client’s last word is from ${dated(old)} and has run out. ` +
      'They may have taken something back since. Look for a newer answer, or ask the freelancer for a new file.');
  }
  if (findings.some(f => f.status === 'rollback')) {
    lines.push('This file is older than something you already checked for this client. Ask for a new file.');
  }
  const unchecked = clients.some(c => c.trust === 'unchecked');
  let tone = 'good', headline;
  if (bad.length) {
    tone = 'bad';
    headline = 'Do not rely on this file';
    const has = status => bad.some(f => f.status === status);
    const some = count(bad.length,'entry','entries');
    lines.unshift(has('other-key') ?
      some + ' used the ID of a client you can check, without that client’s key. Someone else may have added this.' :
      has('no-key') ? some + ' came without any key to check the signature. Anyone could have written this.' :
      has('conflict') ? 'Two entries describe the same job differently. Ask the client which one is right.' :
      has('future') ? some + ' carried a date in the future. Check the clock on this computer, then ask for a new file.' :
      some + ' did not match what was signed. The text may have been changed afterwards.');
  } else if (!good.length) {
    tone = gone.length ? 'bad' : 'unsure';
    headline = gone.length ? 'Withdrawn by the client' : old.length ? 'Signed, but out of date' : 'Nothing here can be confirmed';
    if (!gone.length && !old.length) lines.push(findings.every(f => f.status === 'expired') ?
      'These confirmations are more than a year old and have run out.' :
      'There is no usable record of whether these confirmations still stand.');
  } else if (unchecked) {
    tone = 'unsure';
    headline = 'The file is intact, but the client is not checked';
  } else {
    const jobs = clients.reduce((sum,c) => sum + c.jobs,0);
    headline = `${count(jobs,'job')} confirmed by ${separate === 1 ? names[0].label : count(separate,'client')}`;
  }
  if (reason === 'invalid-response' && tone === 'good') {
    tone = 'unsure';
    headline = 'The answer to your request does not fit this file';
  }
  const listed = [...new Set(names.filter(c => c.trust === 'listed').map(c => c.label))];
  if (listed.length && tone !== 'bad') {
    lines.unshift(`Nobody checked who is behind ${listed.join(' or ')}. Workproof only says that a client account with this name signs with this key.`);
  }
  lines.push({
    verified:'The freelancer answered your request, so this file was made for you by the person who holds these confirmations.',
    'not-requested':'This is a copy. It does not show whether the person who sent it is the freelancer. Send them a request to find out.',
    replay:'This answer was already used once. Ask for a new one if you need to know who is sending it.',
    expired:'Your request ran out before this file was checked. Send a new one to find out who is sending it.',
    'wrong-request':'This file answers a different request, not yours. Send a new one to find out who is sending it.',
    'invalid-response':'The answer to your request does not match this file, so the sender is not confirmed.'
  }[reason]);
  if (good.length) {
    lines.push(`Last word from the client: ${dated(good)}. Nothing counted here was withdrawn by then.`);
    lines.push(good.some(f => f.record.statement !== WORK_STATEMENT || moneyIn(f.record)) ?
      'A client mentions payment in their own words. This file is not evidence that anyone paid.' :
      'The client confirms the work. The fee and the payment stay private between the client and the freelancer.');
  }
  return {tone,headline,lines,control};
}
