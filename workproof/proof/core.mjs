// Workproof v1. Pure local data and Web Crypto only. No wallet, network, storage or key discovery.
const utf8 = new TextEncoder();
const DAY = 86_400_000;
// How long a signed status list counts, at most. This is exactly how long a
// withdrawal can stay hidden from someone who has nothing but an old file.
export const STATUS_WINDOW = 30 * DAY;
const SKEW = 2 * 60_000; // Two honest clocks rarely agree to the second.
const TTL = 15 * 60_000;
const PACKET_LIMIT = 256 * 1024;
const LIST_LIMIT = 2 * 1024 * 1024;
// A client confirms the work. They may add that they paid on the test network.
// Neither sentence is evidence of a payment. The last one is the wording of the
// first records. It still verifies and is never signed again.
export const WORK_STATEMENT = 'Work accepted';
export const PAID_STATEMENT = 'Work accepted and paid in TAZ on the Zcash testnet';
export const FIRST_STATEMENT = 'Work accepted and paid in ZEC';
const statements = new Set([WORK_STATEMENT,PAID_STATEMENT,FIRST_STATEMENT]);
const header = type => ({v: 1, type, network: 'testnet'});

function check(ok, error = 'Invalid Workproof data') {
  if (!ok) throw new TypeError(error);
}

function bounded(value, limit) {
  const text = JSON.stringify(value);
  check(typeof text === 'string' && text.length <= limit && utf8.encode(text).length <= limit,
    'File exceeds the import limit');
  return value;
}

// Count members in the source as well as after parsing. JSON.parse alone silently
// discards duplicates, including keys written with different Unicode escapes.
export function parseJSON(input, maxBytes = PACKET_LIMIT) {
  check(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= LIST_LIMIT);
  if (input instanceof Uint8Array) {
    check(input.length <= maxBytes, 'File exceeds the import limit');
    input = new TextDecoder('utf-8', {fatal: true}).decode(input);
  }
  check(typeof input === 'string' && input.length <= maxBytes && utf8.encode(input).length <= maxBytes,
    'Invalid file or size');
  let members = 0, depth = 0;
  for (let i = 0; i < input.length; ++i) {
    const ch = input[i];
    if (ch === '"') {
      while (++i < input.length && input[i] !== '"') {
        if (input[i] === '\\') ++i;
      }
    } else if (ch === ':') ++members;
    else if (ch === '{' || ch === '[') check(++depth <= 12, 'Too much nesting');
    else if (ch === '}' || ch === ']') --depth;
    else if (ch === '-' || /[0-9]/.test(ch)) {
      const start = i;
      while (i + 1 < input.length && /[0-9eE+.-]/.test(input[i + 1])) ++i;
      const token = input.slice(start,i+1);
      check(/^(0|[1-9]\d*)$/.test(token) && Number.isSafeInteger(Number(token)), 'Expected an unsigned integer');
    }
  }
  const result = JSON.parse(input, (_, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) members -= Object.keys(value).length;
    return value;
  });
  check(members === 0, 'Duplicate JSON keys');
  return result;
}

function fields(obj, required, optional = '') {
  check(obj && typeof obj === 'object' && Object.getPrototypeOf(obj) === Object.prototype, 'Expected an object');
  const keys = required.split(' ').filter(Boolean);
  const allowed = new Set([...keys, ...optional.split(' ').filter(Boolean)]);
  check(keys.every(k => Object.hasOwn(obj,k)) && Object.keys(obj).every(k => allowed.has(k)),
    'Missing or unexpected fields');
}
function array(items, max, min = 0) {
  check(Array.isArray(items) && items.length >= min && items.length <= max &&
    Object.keys(items).length === items.length, 'Invalid list length');
}
const hidden = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u;
// Signed words cannot hold characters nobody sees, because two texts that look the
// same would differ. Returns words for the sign that contains one, or an empty string.
export function hiddenIn(s) {
  for (const {segment} of new Intl.Segmenter('en',{granularity:'grapheme'}).segment(s)) {
    if (!hidden.test(segment)) continue;
    return segment.replace(new RegExp(hidden,'gu'),'').trim() ? `“${segment}”` : 'the invisible character';
  }
  return '';
}
function text(s, max) {
  check(typeof s === 'string' && s.length > 0 && s.length <= max && s.trim() === s &&
    s.isWellFormed() && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(s), 'Invalid text');
}
function integer(n, min = 0) {
  check(Number.isSafeInteger(n) && n >= min, 'Invalid integer');
}
function time(n) {
  integer(n);
  check(n <= 8_640_000_000_000_000, 'Invalid date');
}
function interval(start, end) {
  time(start); time(end);
  check(end > start, 'Invalid time interval');
}
function envelope(obj, type, required, optional) {
  fields(obj, 'v type network ' + required, optional);
  check(obj.v === 1 && obj.type === type && obj.network === 'testnet', 'Unsupported version, purpose or network');
}
function authority(obj) {
  text(obj.issuer, 80);
  check(/^[a-zA-Z0-9_-]+$/.test(obj.issuer), 'Invalid issuer ID');
  integer(obj.keyVersion, 1);
}
function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
}
function raw(str, length) {
  check(typeof str === 'string' && str.length === Math.ceil(length * 4 / 3) &&
    /^[A-Za-z0-9_-]+$/.test(str), 'Expected base64url');
  const bytes = Uint8Array.from(atob(str.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0));
  check(bytes.length === length && encode(bytes) === str, 'Noncanonical base64url');
  return bytes;
}
export const id = () => encode(crypto.getRandomValues(new Uint8Array(16)));
export async function generateKey() {
  const pair = await crypto.subtle.generateKey('Ed25519', false, ['sign','verify']);
  return {publicKey: encode(await crypto.subtle.exportKey('raw', pair.publicKey)), privateKey: pair.privateKey};
}

// All signed objects have closed schemas with ASCII keys and safe integers.
// JSON property order and file formatting do not change the signed data.
function canonical(value) {
  return JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(k => [k,item[k]]))
      : item);
}
async function digest(value) {
  return encode(await crypto.subtle.digest('SHA-256', utf8.encode(canonical(value))));
}
async function verify(value, signature, publicKey) {
  const key = await crypto.subtle.importKey('raw', raw(publicKey,32), 'Ed25519', false, ['verify']);
  return crypto.subtle.verify('Ed25519', key, raw(signature,64), utf8.encode(canonical(value)));
}
async function sign(value, pair) {
  const key = pair?.privateKey;
  check(key?.type === 'private' && !key.extractable && key.algorithm.name === 'Ed25519',
    'Expected a private Workproof signing key');
  const signature = encode(await crypto.subtle.sign('Ed25519', key, utf8.encode(canonical(value))));
  check(await verify(value,signature,pair.publicKey), 'Mismatched signing key');
  return signature;
}

export function validatePins(pins) {
  array(pins,128);
  const ids = new Set(), issuers = new Set(), statusKeys = new Set();
  for (const p of pins) {
    fields(p,'issuer label keyVersion publicKey statusKey source','validFrom validUntil');
    authority(p);
    text(p.label,100); text(p.source,240);
    raw(p.publicKey,32); raw(p.statusKey,32);
    if (Object.hasOwn(p,'validFrom')) time(p.validFrom);
    if (Object.hasOwn(p,'validUntil')) time(p.validUntil);
    interval(p.validFrom ?? 0, p.validUntil ?? 8_640_000_000_000_000);
    const ref = p.issuer + ':' + p.keyVersion;
    check(!ids.has(ref), 'Duplicate issuer key version');
    ids.add(ref);
    issuers.add(p.publicKey); statusKeys.add(p.statusKey);
  }
  for (const key of issuers) check(!statusKeys.has(key), 'Use separate status and acceptance keys');
  return bounded(pins,PACKET_LIMIT);
}

function validateAcceptance(a) {
  envelope(a,'acceptance','issuer label keyVersion holder engagement milestone title work period list slot issuance issuedAt expiresAt statement','name');
  authority(a);
  text(a.label,100); text(a.title,140); text(a.work,240); text(a.period,80);
  if (Object.hasOwn(a,'name')) {
    text(a.name,69);
    check(/^[a-z0-9][a-z0-9-]*\.zcash$/.test(a.name), 'Invalid historical name');
  }
  raw(a.holder,32);
  for (const field of ['engagement','milestone','list','slot','issuance']) raw(a[field],16);
  interval(a.issuedAt,a.expiresAt);
  check(statements.has(a.statement), 'Unrecognized claim');
}
function validateStatus(s) {
  envelope(s,'status','issuer keyVersion list revision entries issuedAt nextUpdate');
  authority(s);
  raw(s.list,16); integer(s.revision,1); interval(s.issuedAt,s.nextUpdate);
  check(s.nextUpdate - s.issuedAt <= STATUS_WINDOW, 'Status list is valid for too long');
  array(s.entries,16_384);
  const seen = new Set();
  for (const entry of s.entries) {
    fields(entry,'slot status');
    raw(entry.slot,16);
    check(!seen.has(entry.slot), 'Duplicate status slot');
    seen.add(entry.slot);
    check(['active','revoked','superseded'].includes(entry.status), 'Invalid status');
  }
}
function signed(obj, validate) {
  fields(obj,'payload signature');
  raw(obj.signature,64);
  validate(obj.payload);
}
export function validateStatuses(statuses) {
  array(statuses,128);
  bounded(statuses,LIST_LIMIT);
  for (const status of statuses) signed(status,validateStatus);
  return statuses;
}
export function validateRequest(r) {
  envelope(r,'request','challenge audience createdAt expiresAt');
  raw(r.challenge,16); text(r.audience,120); interval(r.createdAt,r.expiresAt);
  check(r.expiresAt - r.createdAt <= TTL, 'Request exceeds 15 minutes');
  return r;
}
function validateRecords(records) {
  array(records,32,1);
  for (const a of records) signed(a,validateAcceptance);
}
export function validatePacket(packet) {
  bounded(packet,PACKET_LIMIT);
  envelope(packet,'presentation','records request responses');
  validateRecords(packet.records);
  if (packet.request !== null) validateRequest(packet.request);
  array(packet.responses,32);
  for (const response of packet.responses) {
    fields(response,'holder signature');
    raw(response.holder,32); raw(response.signature,64);
  }
  return packet;
}

export async function issueAcceptance(input, pair) {
  fields(input,'issuer label keyVersion holder engagement milestone title work period list',
    'name slot issuance issuedAt expiresAt statement');
  const now = input.issuedAt ?? Date.now();
  const payload = {...header('acceptance'), statement:WORK_STATEMENT, issuance:id(), slot:id(),
    issuedAt:now, expiresAt:now + 365 * DAY, ...input};
  validateAcceptance(payload);
  check(payload.holder !== pair.publicKey, 'Holder and issuer keys must differ');
  return {payload,signature:await sign(payload,pair)};
}
export async function signStatus(input, pair) {
  fields(input,'issuer keyVersion list revision entries','issuedAt nextUpdate');
  const now = input.issuedAt ?? Date.now();
  const payload = {...header('status'), issuedAt:now, nextUpdate:now + STATUS_WINDOW, ...structuredClone(input)};
  bounded(payload,LIST_LIMIT);
  validateStatus(payload);
  return {payload,signature:await sign(payload,pair)};
}
export async function verifyStatus(status, statusKey) {
  signed(status,validateStatus);
  return verify(status.payload,status.signature,statusKey);
}
export function createRequest(audience, now = Date.now()) {
  return validateRequest({...header('request'), challenge:id(), audience, createdAt:now, expiresAt:now + TTL});
}
async function manifest(records, request) {
  return {...header('response'), request, digests:await Promise.all(records.map(digest))};
}
const holders = records => [...new Set(records.map(a => a.payload.holder))];

export async function present(records, request = null, holderKeyPairs = []) {
  const packet = validatePacket(structuredClone({...header('presentation'),records,request,responses:[]}));
  array(holderKeyPairs,32);
  if (!request) {
    check(!holderKeyPairs.length, 'A buyer request is required for a response');
    return packet;
  }
  const keys = new Map(holderKeyPairs.map(pair => [pair.publicKey,pair]));
  const needed = holders(packet.records);
  check(keys.size === needed.length && holderKeyPairs.length === needed.length &&
    needed.every(holder => keys.has(holder)), 'Expected one key per relationship');
  const data = await manifest(packet.records, packet.request);
  for (const holder of needed) {
    packet.responses.push({holder,signature:await sign(data,keys.get(holder))});
  }
  return validatePacket(packet);
}

const groupId = obj => obj.issuer + ':' + obj.list;
const slotId = obj => groupId(obj) + ':' + obj.slot;
const pinId = obj => obj.issuer + ':' + obj.keyVersion;
const authorized = (pin, date) => pin && date >= (pin.validFrom ?? 0) && date < (pin.validUntil ?? Infinity);

// Reader-owned state only. Never initialize from a presentation or an issuer file.
function history(input, now) {
  fields(input,'','water terminal used');
  const state = {water:[], terminal:[], used:[], ...input};
  array(state.water,2048);
  array(state.terminal,65_536);
  array(state.used,4096);
  for (const mark of state.water) {
    fields(mark,'issuer list revision digest issuedAt','conflict');
    text(mark.issuer,80); raw(mark.list,16); raw(mark.digest,32);
    integer(mark.revision,1); time(mark.issuedAt);
    if (Object.hasOwn(mark,'conflict')) check(typeof mark.conflict === 'boolean');
  }
  for (const t of state.terminal) {
    fields(t,'issuer list slot status');
    text(t.issuer,80); raw(t.list,16); raw(t.slot,16);
    check(t.status === 'revoked' || t.status === 'superseded');
  }
  for (const u of state.used) {
    fields(u,'challenge expiresAt');
    raw(u.challenge,16); time(u.expiresAt);
  }
  check(new Set(state.water.map(groupId)).size === state.water.length);
  check(new Set(state.terminal.map(slotId)).size === state.terminal.length);
  state.used = state.used.filter(u => u.expiresAt > now);
  return state;
}

async function statusIndex(statuses, pins, state, now) {
  const water = new Map(state.water.map(mark => [groupId(mark),mark]));
  const terminal = new Map(state.terminal.map(t => [slotId(t),t]));
  const lists = new Map();
  const rollback = new Set();

  for (const {payload:s, signature} of statuses) {
    const pin = pins.get(pinId(s));
    if (!authorized(pin,s.issuedAt) || s.issuedAt > now + SKEW || !await verify(s,signature,pin.statusKey)) continue;
    const {issuer,list,revision,issuedAt} = s;
    const ref = groupId(s);
    const prior = water.get(ref);
    // A stale authenticated withdrawal is still final. Active status always
    // needs a list the client still stands behind, up to its signed nextUpdate.
    for (const {slot,status} of s.entries) {
      const item = {issuer,list,slot,status};
      if (status === 'revoked' || (status === 'superseded' && !terminal.has(slotId(item)))) {
        terminal.set(slotId(item),item);
      }
    }
    if (prior && (revision < prior.revision ||
        (revision > prior.revision && issuedAt < prior.issuedAt))) {
      rollback.add(ref);
      continue;
    }
    const hash = await digest(s);
    if (prior && revision === prior.revision && (prior.conflict || hash !== prior.digest)) {
      prior.conflict = true;
      lists.delete(ref);
      continue;
    }
    water.set(ref,{issuer,list,revision,digest:hash,issuedAt});
    lists.set(ref,{issuedAt,until:s.nextUpdate,
      slots:new Map(s.entries.map(entry => [entry.slot,entry.status]))});
  }
  state.water = [...water.values()];
  state.terminal = [...terminal.values()];
  return a => {
    const ref = groupId(a);
    const snapshot = lists.get(ref);
    const stopped = terminal.get(slotId(a));
    if (stopped) return {status:stopped.status,asOf:null};
    if (water.get(ref)?.conflict) return {status:'conflict',asOf:null};
    if (!snapshot) return {status:rollback.has(ref) ? 'rollback' : 'unknown-status',asOf:null};
    const asOf = snapshot.issuedAt;
    if (asOf < a.issuedAt || !snapshot.slots.has(a.slot)) return {status:'unknown-status',asOf:null};
    return {status:now < snapshot.until ? 'active' : 'stale',asOf};
  };
}

async function inspect(record, pins, reserved, statusOf, now) {
  const {payload:a, signature} = record;
  const pin = pins.get(pinId(a));
  let status;
  if (!pin) status = 'unknown-issuer';
  else if (!await verify(a,signature,pin.publicKey)) status = 'invalid-signature';
  else if (a.label !== pin.label || !authorized(pin,a.issuedAt) || reserved.has(a.holder)) status = 'issuer-mismatch';
  else if (a.issuedAt > now + SKEW) status = 'future';
  else {
    const snapshot = statusOf(a);
    if (now < a.expiresAt || ['revoked','superseded'].includes(snapshot.status)) {
      return {record:a,valid:snapshot.status === 'active',...snapshot};
    }
    status = 'expired';
  }
  return {record:a,valid:false,status,asOf:null};
}

function deduplicate(findings) {
  const seen = new Set();
  const groups = new Map();
  for (const finding of findings) {
    if (!finding.valid) continue;
    const a = finding.record;
    const serialized = canonical(a);
    if (seen.has(serialized)) {
      finding.status = 'duplicate';
      finding.valid = false;
      continue;
    }
    seen.add(serialized);
    for (const ref of ['work:' + a.issuer + ':' + a.engagement + ':' + a.milestone,
      'issuance:' + a.issuer + ':' + a.issuance, 'slot:' + slotId(a)]) {
      if (!groups.has(ref)) groups.set(ref,[]);
      groups.get(ref).push(finding);
    }
  }
  for (const group of groups.values()) {
    if (group.length > 1) {
      for (const finding of group) {
        finding.status = 'conflict';
        finding.valid = false;
      }
    }
  }
}

async function checkResponse(packet, expected, state, now) {
  const {records,request,responses} = packet;
  if (!expected || !request) return 'not-requested';
  if (canonical(expected) !== canonical(request)) return 'wrong-request';
  if (now < expected.createdAt || now >= expected.expiresAt) return 'expired';
  if (state.used.some(entry => entry.challenge === expected.challenge)) return 'replay';
  const required = holders(records);
  if (responses.length !== required.length) return 'invalid-response';
  const data = await manifest(records,request);
  for (const holder of required) {
    const answer = responses.find(r => r.holder === holder);
    if (!answer || !await verify(data,answer.signature,holder)) return 'invalid-response';
  }
  state.used.push({challenge:request.challenge,expiresAt:request.expiresAt});
  return 'verified';
}

function repeatWork(findings) {
  const groups = new Map();
  for (const {valid,record} of findings) {
    if (!valid) continue;
    const {issuer,label,holder,engagement} = record;
    const key = issuer + ':' + holder;
    if (!groups.has(key)) groups.set(key,{issuer,label,jobs:new Set()});
    groups.get(key).jobs.add(engagement);
  }
  return [...groups.values()].filter(g => g.jobs.size >= 2)
    .map(g => ({issuer:g.issuer,label:g.label,engagements:g.jobs.size}));
}

// Serialize the complete read, verify and state write in the caller. Only
// display the new control result after successfully committing state.
export async function verifyPresentation(input, options = {}) {
  const {pins = [], statuses = [], request = null, state:prior = {}, now = Date.now()} = structuredClone(options);
  time(now);
  const packet = validatePacket(structuredClone(input));
  validatePins(pins);
  validateStatuses(statuses);
  if (request !== null) validateRequest(request);
  const state = history(prior,now);
  const byVersion = new Map(pins.map(pin => [pinId(pin),pin]));
  const reserved = new Set(pins.flatMap(pin => [pin.publicKey,pin.statusKey]));
  const statusOf = await statusIndex(statuses,byVersion,state,now);
  const findings = await Promise.all(packet.records.map(r => inspect(r,byVersion,reserved,statusOf,now)));
  deduplicate(findings);
  const reason = await checkResponse(packet,request,state,now);
  const control = reason === 'verified';
  const repeats = control ? repeatWork(findings) : [];
  return {findings,control,reason,repeats,valid:findings.filter(f => f.valid).length,state:history(state,now)};
}
