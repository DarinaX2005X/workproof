// A vault is a local testnet file, never a service account or a wallet backup.
// Keep the newest copy in ONE tab. A restored older file cannot know about a
// later issue, withdrawal, key pin, revision or observed status. Independently
// retained buyer history still applies. Lock releases live references, not
// copies already exported. JavaScript cannot guarantee memory erasure.
import {
  id, issueAcceptance, signStatus, parseJSON, present, verifyPresentation, verifyStatus,
  PAID_STATEMENT, WORK_STATEMENT, validatePacket, validatePins, validateRequest, validateStatuses
} from '../core.mjs';

const encoder = new TextEncoder();
const subtle = globalThis.crypto?.subtle;
const random = n => crypto.getRandomValues(new Uint8Array(n));
const MB = 1024 * 1024;
const limits = {accepted:8192,contact:2048,record:8192,request:2048,pins:MB/4,statuses:2*MB,vault:2*MB};
const FORMAT = Object.freeze({
  kind:'workproof.vault.v1', chain:'test', kdf:'PBKDF2-SHA256', iterations:600000, cipher:'AES-256-GCM'
});
const authenticated = encoder.encode(JSON.stringify(FORMAT));
const MAX_DATA = 1400 * 1024;
const sessions = new WeakMap();

function check(condition,message = 'Invalid Workproof vault data.') {
  if (!condition) throw new Error(message);
}
function exact(value,keys) {
  return value && Object.getPrototypeOf(value) === Object.prototype &&
    keys.length === Object.keys(value).length && keys.every(k => Object.hasOwn(value,k));
}
function encode(input) {
  const bytes = new Uint8Array(input);
  let binary = '';
  for (let i=0; i<bytes.length; i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
function decode(str,max) {
  check(typeof str === 'string' && str.length <= 4 * Math.ceil(max/3));
  const bytes = Uint8Array.from(atob(str),c => c.charCodeAt(0));
  check(bytes.length <= max && encode(bytes) === str);
  return bytes;
}
function safeId(issuer) {
  check(typeof issuer === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(issuer),'Use a stable issuer ID of letters, digits, underscores or hyphens.');
}
function publicBytes(key) {
  check(typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key),'Invalid public key.');
  return decode(key.replaceAll('-','+').replaceAll('_','/') + '=',32);
}
function contact(h) {
  check(exact(h,['kind','chain','issuer','publicKey']) && h.kind === 'workproof.holder.v1' && h.chain === 'test',
    'Choose a Workproof testnet holder contact.');
  safeId(h.issuer);
  publicBytes(h.publicKey);
  return h;
}
function accepted(a) {
  check(exact(a,['kind','chain','title','memo','amountZat','accepted']) &&
    a.kind === 'workproof.acceptance.v1' && a.chain === 'test' && a.accepted === true &&
    typeof a.title === 'string' && a.title.trim() && a.title.length <= 120 &&
    !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(a.title) && typeof a.memo === 'string' &&
    /^WP1:[0-9a-f]{32}$/.test(a.memo) && typeof a.amountZat === 'string' &&
    /^[1-9]\d{0,15}$/.test(a.amountZat) && BigInt(a.amountZat) <= 2100000000000000n,
    'Choose an accepted six-field testnet project from the workroom.');
  return a;
}
function recordShape(record) {
  validatePacket({v:1,type:'presentation',network:'testnet',records:[record],request:null,responses:[]});
  return record;
}
function envelope(file) {
  check(exact(file,[...Object.keys(FORMAT),'salt','iv','ciphertext']) &&
    Object.entries(FORMAT).every(([k,v]) => file[k] === v),'Choose a version 1 encrypted Workproof testnet vault.');
  check(decode(file.salt,16).length === 16 && decode(file.iv,12).length === 12);
  check(typeof file.ciphertext === 'string' && file.ciphertext.length <= 4 * Math.ceil((MAX_DATA+16)/3));
  return file;
}
export const validateVault = envelope;
const asList = v => Array.isArray(v) ? v : [v];
const parsers = {
  accepted, contact, record:recordShape, request:validateRequest, vault:envelope,
  pins:v => validatePins(asList(v)), statuses:v => validateStatuses(asList(v))
};
export async function parseFile(file,kind) {
  check(Object.hasOwn(parsers,kind) && Number.isSafeInteger(file?.size) &&
    file.size > 0 && file.size <= limits[kind], 'Choose a file within the size limit.');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return parsers[kind](parseJSON(bytes,limits[kind]));
  } catch {
    throw new Error('Invalid ' + kind + ' file. Check its type, format and testnet version.');
  }
}

// PBKDF2-HMAC-SHA256 with a fresh 128-bit salt on every backup. The fixed
// version header is authenticated. Never negotiate work factors from input.
async function fileKey(password,salt) {
  check(typeof password === 'string' && password.length >= 16 && password.length <= 512 &&
    password.isWellFormed() && password.trim().length >= 16 && encoder.encode(password).length <= 512,
    'Use a unique passphrase of at least 16 characters and at most 512 UTF-8 bytes.');
  const bytes = encoder.encode(password);
  try {
    const material = await subtle.importKey('raw',bytes,'PBKDF2',false,['deriveKey']);
    return await subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:FORMAT.iterations},
      material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  } finally { bytes.fill(0); }
}
const cipher = iv => ({name:'AES-GCM',iv,additionalData:authenticated,tagLength:128});

// AES-KW keeps a backup of each newly generated PKCS#8 key for future seals.
// Only encrypted files leave the module. The wrapping key itself goes inside
// the password-protected file. All operational signing keys are nonextractable.
async function makeKeys(roles) {
  const wrapper = await subtle.generateKey({name:'AES-KW',length:256},true,['wrapKey','unwrapKey']);
  const backup = {};
  for (const role of roles) {
    const pair = await subtle.generateKey('Ed25519',true,['sign','verify']);
    const {x} = await subtle.exportKey('jwk',pair.publicKey);
    backup[role] = {publicKey:x,wrapped:encode(await subtle.wrapKey('pkcs8',pair.privateKey,wrapper,'AES-KW'))};
  }
  return {wrapper,backup};
}
async function operationalKeys(wrapper,backup,role) {
  const roles = role === 'issuer' ? ['issuer','status'] : ['holder'];
  check(exact(backup,roles));
  const keys = {};
  for (const slot of roles) {
    const saved = backup[slot];
    check(exact(saved,['publicKey','wrapped']));
    const pub = await subtle.importKey('raw',publicBytes(saved.publicKey),'Ed25519',false,['verify']);
    const privateKey = await subtle.unwrapKey('pkcs8',decode(saved.wrapped,256),wrapper,'AES-KW',
      'Ed25519',false,['sign']);
    const probe = random(32);
    check(await subtle.verify('Ed25519',pub,await subtle.sign('Ed25519',privateKey,probe),probe));
    keys[slot] = {privateKey,publicKey:saved.publicKey};
  }
  return keys;
}
async function seal(session,password) {
  const salt = random(16), iv = random(12);
  const key = await fileKey(password,salt);
  const raw = new Uint8Array(await subtle.exportKey('raw',session.wrapper));
  const data = encoder.encode(JSON.stringify({wrapper:encode(raw),backup:session.backup,state:session.state}));
  raw.fill(0);
  try {
    check(data.length <= MAX_DATA,'This vault exceeds its backup limit.');
    const encrypted = await subtle.encrypt(cipher(iv),key,data);
    return {...FORMAT,salt:encode(salt),iv:encode(iv),ciphertext:encode(encrypted)};
  } finally { data.fill(0); }
}
export async function unlockVault(input,password) {
  const file = envelope(input);
  const salt = decode(file.salt,16), iv = decode(file.iv,12), bytes = decode(file.ciphertext,MAX_DATA+16);
  const key = await fileKey(password,salt);
  try {
    const data = new Uint8Array(await subtle.decrypt(cipher(iv),key,bytes));
    let parsed;
    try { parsed = parseJSON(data,MAX_DATA); }
    finally { data.fill(0); }
    check(exact(parsed,['wrapper','backup','state']));
    const raw = decode(parsed.wrapper,32);
    check(raw.length === 32);
    const wrapper = await subtle.importKey('raw',raw,'AES-KW',true,['wrapKey','unwrapKey']);
    raw.fill(0);
    return await open(parsed.state,{wrapper,backup:parsed.backup});
  } catch {
    throw new Error('Unable to unlock this vault. Check the passphrase and use an intact copy.');
  }
}
// A later version is a new key for the same client after the old one was lost.
export async function createIssuer({issuer,label,keyVersion = 1}) {
  safeId(issuer);
  const state = {role:'issuer',issuer,label,list:id(),revision:0,items:[],...(keyVersion > 1 ? {keyVersion} : {})};
  return open(state,await makeKeys(['issuer','status']));
}
export async function createHolder({issuer}) {
  safeId(issuer);
  return open({role:'holder',issuer,items:[],pins:[],statuses:[],history:{}},await makeKeys(['holder']));
}

const versionOf = state => state.keyVersion ?? 1;
function issuerPins({state,keys}) {
  return validatePins([{issuer:state.issuer,label:state.label,keyVersion:versionOf(state),
    publicKey:keys.issuer.publicKey,statusKey:keys.status.publicKey,
    source:'Direct issuer export. Compare both keys independently.'}]);
}
const digest = async text => encode(await subtle.digest('SHA-256',encoder.encode(text)));
async function issue(session,opts) {
  const {state,keys} = session;
  const {title,work,period,paid,sameAs,reissue} = opts;
  const statement = paid ? PAID_STATEMENT : WORK_STATEMENT;
  const a = accepted(opts.accepted), h = contact(opts.contact);
  // Paying is optional to mention. Records signed before that choice existed all
  // mention it, so only the other sentence enters the retry check.
  check(opts.confirmed === true && typeof paid === 'boolean','Confirm the work, and decide whether to mention the payment.');
  check(h.issuer === state.issuer && h.publicKey !== keys.status.publicKey,
    'Use the independently confirmed contact for this issuer.');
  // The same number counts as the fee only when it looks like money, so a fee of
  // 2 does not forbid "2 posters".
  const isFee = field => [...field.matchAll(/(\d+(?:[.,]\d+)?)\s*(zec|taz)?/gi)].some(([,number,unit]) =>
    (unit || /[.,]/.test(number)) && Number(number.replace(',','.')) === Number(a.amountZat) / 1e8);
  check([title,work,period].every(field => typeof field === 'string' && !/WP1:[0-9a-f]{32}/i.test(field) &&
    field.trim() !== a.amountZat && !(a.amountZat.length >= 6 && field.includes(a.amountZat)) && !isFee(field)),
    'Leave the fee and the payment reference out of the public words.');
  const prior = sameAs ? state.items.find(x => x.record.payload.issuance === sameAs) : null;
  check(!sameAs || (prior?.status === 'active' && prior.record.payload.holder === h.publicKey),
    'Use an active commission for the same holder.');
  const locator = await digest(a.memo);
  const existing = state.items.findLast(x => x.locator === locator);
  // A corrected confirmation replaces a withdrawn one for the same job. It keeps
  // the commission and milestone, so a correction never counts as another job.
  const replaced = reissue === true && existing?.status === 'revoked' ? existing.record.payload : null;
  check(!replaced || (!sameAs && replaced.holder === h.publicKey),'A correction must concern the same holder.');
  const engagement = prior?.record.payload.engagement ?? replaced?.engagement;
  const terms = [a.memo,a.title,a.amountZat,h.publicKey,title,work,period,prior?.record.payload.engagement];
  if (!paid) terms.push(statement);
  const intent = await digest(JSON.stringify(terms));
  if (existing && !replaced) {
    check(existing.intent === intent && existing.status === 'active',
      'This project was already issued with different fields or was withdrawn.');
    return structuredClone(existing.record);
  }
  check(state.items.length < 256,'This issuer vault is full.');
  const record = await issueAcceptance({issuer:state.issuer,label:state.label,keyVersion:versionOf(state),
    list:state.list,holder:h.publicKey,title,work,period,statement,
    engagement:engagement ?? id(),milestone:replaced?.milestone ?? id()},keys.issuer);
  state.items.push({record,status:'active',locator,intent});
  return structuredClone(record);
}
async function publish(session,withdrawal) {
  const {state,keys} = session;
  const entries = state.items.map(item => ({
    slot:item.record.payload.slot,status:item === withdrawal ? 'revoked' : item.status
  }));
  const result = await signStatus({issuer:state.issuer,keyVersion:versionOf(state),list:state.list,
    revision:state.revision+1,entries},keys.status);
  if (withdrawal) withdrawal.status = 'revoked';
  state.revision++;
  return [result];
}

// Before signing, compare the vault with the newest published list. Anything else
// means that one of them is an old copy.
async function follow({state,keys},status) {
  const s = validateStatuses([status])[0].payload;
  check(s.issuer === state.issuer && s.list === state.list && await verifyStatus(status,keys.status.publicKey),
    'This status list belongs to another client.');
  const listed = new Map(s.entries.map(entry => [entry.slot,entry.status]));
  check(s.revision >= state.revision && listed.size === state.items.length &&
    state.items.every(item => listed.get(item.record.payload.slot) === item.status),
    'The published status list does not match this vault. Nothing was signed.');
  state.revision = s.revision;
}

function active(vault,role) {
  const s = sessions.get(vault);
  check(s,'Unlock your vault first.');
  check(!role || s.state.role === role,'Choose a ' + role + ' vault.');
  return s;
}
async function exclusive(vaults,operation) {
  const visits = vaults.map(v => active(v));
  check(new Set(visits).size === visits.length && visits.every(s => !s.busy),
    'Use each vault once and finish its current action first.');
  visits.forEach(s => { s.busy = true; });
  try {
    const result = await operation(visits);
    check(vaults.every(v => sessions.has(v)),'Vault locked during this operation.');
    return result;
  } finally {
    visits.forEach(s => { s.busy = false; });
  }
}

function displayItems(session) {
  if (session.state.role === 'issuer') {
    return structuredClone(session.state.items.map(({record,status}) => ({record,status,asOf:null})));
  }
  const now = Date.now();
  return structuredClone(session.findings.map(({record,status,asOf,until}) => ({
    record,asOf,status:status === 'active' && now >= until ? 'stale' : status
  })));
}

function trustedLists(session,pins,statuses) {
  const {issuer} = session.state;
  const trusted = validatePins(asList(pins)).filter(p => p.issuer === issuer);
  check(trusted.length,'Provide independent pins for this issuer.');
  for (const p of trusted) {
    const prior = session.state.pins.find(old => old.keyVersion === p.keyVersion);
    check(!prior || (prior.publicKey === p.publicKey && prior.statusKey === p.statusKey && prior.label === p.label),
      'The trusted keys changed for the same issuer version. Reconfirm independently before proceeding.');
  }
  const snapshots = validateStatuses(asList(statuses)).filter(s => s.payload.issuer === issuer);
  check(new Set(snapshots.map(s => s.payload.list)).size === snapshots.length,
    'Choose the latest complete snapshot for each list.');
  check(encoder.encode(JSON.stringify([trusted,snapshots])).length <= 256*1024,
    'The supplied trust and status data exceed this vault’s 256 KiB limit.');
  return {pins:trusted,statuses:snapshots};
}
async function review(records,history,pins,statuses) {
  const result = await verifyPresentation(await present(records),{pins,statuses,state:history});
  const findings = result.findings.map(({status,asOf,record:r},i) => {
    const list = statuses.find(s => s.payload.list === r.list)?.payload;
    return {record:records[i],status,asOf,until:Math.min(r.expiresAt,list?.nextUpdate ?? 0)};
  });
  check(encoder.encode(JSON.stringify(result.state)).length <= 512*1024,
    'Status history is too large for this vault.');
  return {findings,history:result.state};
}
async function collect(session,opts,add) {
  check(opts.confirmed === true,'Confirm the issuer keys independently before collecting work.');
  const {state,keys} = session;
  const {pins,statuses} = trustedLists(session,opts.pins,opts.statuses);
  const records = state.items.slice();
  let index = -1, duplicate = false;
  if (add) {
    const record = recordShape(opts.record);
    check(record.payload.issuer === state.issuer && record.payload.holder === keys.holder.publicKey,
      'This record belongs to another issuer or holder key.');
    index = records.findIndex(r => r.payload.issuance === record.payload.issuance);
    if (index >= 0) {
      check(records[index].signature === record.signature,'Conflicting issuance. Ask the issuer to resolve it.');
      duplicate = true;
      records[index] = record;
    } else {
      check(records.length < 32,'This holder vault already contains 32 records.');
      index = records.push(record)-1;
    }
  }
  check(records.length,'Collect a record before refreshing.');
  const result = await review(records,state.history,pins,statuses);
  if (add && result.findings[index].status !== 'active') {
    // Preserve authenticated withdrawals even when an import fails. Do not add
    // a failed candidate or install new pins from an unsuccessful first import.
    state.history = result.history;
    if (state.items.length) {
      const updated = await review(state.items,state.history,state.pins,state.statuses);
      session.findings = updated.findings;
    }
    throw new Error('Cannot collect this record (' + result.findings[index].status + '). Check the issuer, signature and current status.');
  }
  Object.assign(state,{items:records,pins,statuses,history:result.history});
  session.findings = result.findings;
  return add ? (duplicate ? 'duplicate' : 'added') : displayItems(session);
}

class Vault {
  get role() { return active(this).state.role; }
  get issuer() { return active(this).state.issuer; }
  get label() {
    const {state} = active(this);
    return state.label ?? state.pins?.[0]?.label ?? state.issuer;
  }
  get revision() { return active(this).state.revision ?? 0; }
  get records() { return displayItems(active(this)); }
  lock() { sessions.delete(this); }
  async seal(password) { return exclusive([this],([s]) => seal(s,password)); }
  pins() { return issuerPins(active(this,'issuer')); }
  contact() {
    const {keys,state} = active(this,'holder');
    return {kind:'workproof.holder.v1',chain:'test',issuer:state.issuer,publicKey:keys.holder.publicKey};
  }
  async issue(opts) {
    active(this,'issuer');
    return exclusive([this],([s]) => issue(s,structuredClone(opts)));
  }
  async snapshot() {
    active(this,'issuer');
    return exclusive([this],([s]) => publish(s));
  }
  async follow(status) {
    active(this,'issuer');
    return exclusive([this],([s]) => follow(s,structuredClone(status)));
  }
  async revoke(issuance,confirmed) {
    const {state} = active(this,'issuer');
    const item = state.items.find(i => i.record.payload.issuance === issuance);
    check(confirmed === true && item?.status === 'active','Confirm withdrawal of an active record.');
    return exclusive([this],([s]) => publish(s,item));
  }
  async collect(opts) {
    active(this,'holder');
    return exclusive([this],([s]) => collect(s,structuredClone(opts),true));
  }
  async refresh(opts) {
    active(this,'holder');
    return exclusive([this],([s]) => collect(s,structuredClone(opts),false));
  }
  async present({issuances,request,audience,confirmed}) {
    return presentTogether({selections:[{vault:this,issuances}],request,audience,confirmed});
  }
}

export async function presentTogether({selections,request,audience,confirmed}) {
  const challenge = validateRequest(structuredClone(request));
  check(confirmed === true && challenge.audience === audience,'Confirm the buyer and the exact selection.');
  const fresh = () => check(challenge.createdAt <= Date.now() && Date.now() < challenge.expiresAt,
    'Ask the buyer for a fresh request.');
  fresh();
  check(Array.isArray(selections) && selections.length > 0 && selections.length <= 32,'Choose at least one holder vault.');
  const ids = selections.map(selection => {
    const list = selection.issuances;
    check(Array.isArray(list) && list.length > 0 && list.length <= 32 && new Set(list).size === list.length,
      'Choose distinct projects for each vault.');
    active(selection.vault,'holder');
    return [...list];
  });
  check(ids.flat().length <= 32,'Select up to 32 records.');
  return exclusive(selections.map(s => s.vault),async visits => {
    const records = [], pairs = [];
    for (const [index,s] of visits.entries()) {
      const {items,history,pins,statuses} = s.state;
      const {findings} = await review(items,history,pins,statuses);
      for (const issuance of ids[index]) {
        const found = findings.find(item => item.record.payload.issuance === issuance);
        check(found?.status === 'active','Select current approvals only. Update their status if necessary.');
        records.push(found.record);
      }
      pairs.push(s.keys.holder);
    }
    const packet = await present(records,challenge,pairs);
    fresh();
    return packet;
  });
}

// Answer a buyer with records kept outside the vault. The vault supplies the
// relationship key only. Callers check signatures and status beforehand.
export async function presentRecords({vaults,records,request,audience,confirmed}) {
  const challenge = validateRequest(structuredClone(request));
  check(confirmed === true && challenge.audience === audience,'Confirm the buyer and the exact selection.');
  const fresh = () => check(challenge.createdAt <= Date.now() && Date.now() < challenge.expiresAt,
    'Ask the buyer for a fresh request.');
  fresh();
  vaults.forEach(vault => active(vault,'holder'));
  return exclusive(vaults,async visits => {
    for (const {payload} of records.map(recordShape)) {
      check(visits.some(({state,keys}) => state.issuer === payload.issuer && keys.holder.publicKey === payload.holder),
        'A selected record belongs to another key.');
    }
    const packet = await present(records,challenge,visits.map(s => s.keys.holder));
    fresh();
    return packet;
  });
}

async function open(state,{wrapper,backup}) {
  const {role,issuer,items} = state;
  safeId(issuer);
  check(['issuer','holder'].includes(role) && Array.isArray(items));
  const keys = await operationalKeys(wrapper,backup,role);
  const session = {state,wrapper,backup,keys,findings:[],busy:false};
  if (role === 'issuer') {
    check(exact(state,['role','issuer','label','list','revision','items',...(Object.hasOwn(state,'keyVersion') ? ['keyVersion'] : [])]) &&
      items.length <= 256 && Number.isSafeInteger(state.revision) && state.revision >= 0);
    const [pin] = issuerPins(session);
    for (const item of items) {
      check(exact(item,['record','locator','intent','status']) && ['active','revoked'].includes(item.status));
      const p = recordShape(item.record).payload;
      check(p.issuer === issuer && p.list === state.list && p.label === pin.label && p.keyVersion === pin.keyVersion);
    }
    const current = items.filter(i => i.status === 'active');
    check(new Set(current.map(i => i.locator)).size === current.length);
  } else {
    check(exact(state,['role','issuer','items','pins','statuses','history']) && items.length <= 32);
    if (items.length) {
      const {pins,statuses} = trustedLists(session,state.pins,state.statuses);
      for (const record of items) {
        const p = recordShape(record).payload;
        check(p.issuer === issuer && p.holder === keys.holder.publicKey);
      }
      const result = await review(items,state.history,pins,statuses);
      state.history = result.history;
      session.findings = result.findings;
    }
  }
  const vault = new Vault();
  sessions.set(vault,session);
  return Object.freeze(vault);
}
