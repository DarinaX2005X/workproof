#!/usr/bin/env node
// Offline, testnet-only application keys. No wallet files or network calls.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync,
  renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, basename, join, relative, resolve, isAbsolute } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { id, issueAcceptance, parseJSON, present, signStatus, validatePins,
  validateRequest, validateStatuses, verifyPresentation, PAID_STATEMENT, WORK_STATEMENT } from './core.mjs';

const usage = [
  'Workproof · offline testnet application records · Node 22.13+',
  'Every command needs --vault DIR and --out NEW-FILE outside this checkout.',
  '  issuer  --issuer ID --label NAME',
  '  holder  --issuer ID',
  '  issue   --accepted FILE --holder FILE --title TEXT --work TEXT --period TEXT',
  '          [--same-as RECORD] --confirm-work | --confirm-paid',
  '  status  [--revoke RECORD --confirm-withdraw]',
  '  present --request FILE --audience TEXT --record FILE --pins FILE --status FILE --confirm-share',
  '          Repeat --record to select work. Repeat --vault, --pins and --status for different issuers.',
  'A passphrase is read per vault from a hidden terminal prompt or one line of piped stdin.',
  '--confirm-work signs "' + WORK_STATEMENT + '".',
  '--confirm-paid signs "' + PAID_STATEMENT + '". This tool does not check any payment.',
  'Read records-guide.md first.'
].join('\n');
const repo = realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
const limit = 256 * 1024;
const listLimit = 2 * 1024 * 1024;
const hash = value => createHash('sha256').update(value).digest('base64url');
const json = value => JSON.stringify(value) + '\n';

class UserError extends Error {}
function requireThat(ok, message) {
  if (!ok) throw new UserError(message);
}

function argsFor(cmd, args) {
  const commands = {
    issuer:'issuer label', holder:'issuer', issue:'accepted holder title work period same-as confirm-work confirm-paid',
    status:'revoke confirm-withdraw', present:'request audience record pins status confirm-share'
  };
  requireThat(Object.hasOwn(commands,cmd),usage);
  const options = {};
  for (const name of ('vault out ' + commands[cmd]).split(' ')) {
    options[name] = {
      type:name.startsWith('confirm-') ? 'boolean' : 'string',
      multiple:cmd === 'present' && ['vault','record','pins','status'].includes(name)
    };
  }
  let parsed;
  try { parsed = parseArgs({args,options,tokens:true}); }
  catch { throw new UserError(usage); }
  const values = parsed.values;
  for (const [name,option] of Object.entries(options)) {
    if (!option.multiple) requireThat(parsed.tokens.filter(t => t.name === name).length <= 1, 'Repeated --' + name);
    if (!['same-as','revoke','confirm-withdraw','confirm-work','confirm-paid'].includes(name)) {
      requireThat(values[name], 'Required --' + name + '. Run with --help for details.');
    }
  }
  requireThat(Boolean(values.revoke) === Boolean(values['confirm-withdraw']),
    'Withdrawal requires both --revoke RECORD and --confirm-withdraw.');
  requireThat(cmd !== 'issue' || Boolean(values['confirm-work']) !== Boolean(values['confirm-paid']),
    'Choose --confirm-work, or --confirm-paid to also state a testnet payment.');
  return values;
}

function outside(file) {
  const rel = relative(repo,file);
  requireThat(isAbsolute(rel) || rel.split(/[\\/]/)[0] === '..', 'Keep all vaults and exports outside the checkout.');
  return file;
}
function newPath(name) {
  const file = outside(join(realpathSync(dirname(resolve(name))),basename(resolve(name))));
  requireThat(!existsSync(file), 'Choose a new output file or vault. Existing files are never replaced.');
  return file;
}
function vaultPath(name) {
  const path = outside(realpathSync(name));
  requireThat(lstatSync(path).isDirectory(), 'Choose an existing Workproof vault.');
  return path;
}
function read(file, max = limit) {
  const info = lstatSync(file);
  requireThat(info.isFile() && info.size <= max,'Expected a bounded regular file.');
  return readFileSync(file);
}
function readJSON(file,max = limit) {
  return parseJSON(read(file,max),max);
}
function save(file,body) {
  writeFileSync(file,body,{flag:'wx',mode:0o600,flush:true});
}
function output(file,value,max = limit) {
  const body = json(value);
  requireThat(Buffer.byteLength(body) <= max,'Output exceeds the allowed file size.');
  save(file,body);
}

// Avoid passphrases in shell history, command arguments, environment variables and output.
async function passwords(count) {
  const input = process.stdin;
  const results = [];
  if (input.isTTY) {
    const sink = new Writable({write(_chunk,_encoding,next) { next(); }});
    const rl = createInterface({input,output:sink,terminal:true,historySize:0});
    rl.on('SIGINT',() => rl.close());
    try {
      for (let i=0; i<count; ++i) {
        process.stderr.write('Vault ' + (i+1) + ' passphrase (hidden) > ');
        results.push(await rl.question(''));
        process.stderr.write('\n');
      }
    } finally {
      rl.close();
    }
  } else {
    let data = '';
    input.setEncoding('utf8');
    for await (const chunk of input) {
      data += chunk;
      requireThat(data.length <= count * 1024,'Unexpected stdin length.');
    }
    results.push(...data.replace(/\r?\n$/,'').split(/\r?\n/));
  }
  requireThat(results.length === count && results.every(s => s.length >= 20 &&
    s.trim() === s && Buffer.byteLength(s) <= 512 && !/[\p{Cc}\p{Cf}]/u.test(s)),
    'Use one strong passphrase per vault, at least 20 characters and up to 512 bytes.');
  return results.map(s => Buffer.from(s,'utf8'));
}

const pub = key => key.export({format:'jwk'}).x;
function createKey(vault, role, passphrase) {
  const {privateKey,publicKey} = generateKeyPairSync('ed25519',{
    privateKeyEncoding:{format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase}
  });
  save(join(vault,role + '.pem'),privateKey);
  return pub(publicKey);
}
function unlock(vault,role,passphrase,expected) {
  const pem = read(join(vault,role + '.pem'),4096);
  requireThat(pem.toString('ascii').startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'),
    'An encrypted application key is required.');
  let key;
  try { key = createPrivateKey({key:pem,format:'pem',passphrase}); }
  catch { throw new UserError('Unable to unlock this application key. Check the vault and passphrase.'); }
  requireThat(key.asymmetricKeyType === 'ed25519' && pub(createPublicKey(key)) === expected,
    'Wrong signing role or vault key.');
  return {publicKey:expected,privateKey:key.toCryptoKey({name:'Ed25519'},false,['sign'])};
}
function init(cmd,opts,out,password) {
  requireThat(/^[a-zA-Z0-9_-]{1,80}$/.test(opts.issuer),'Use a short, stable issuer ID.');
  const vault = newPath(opts.vault);
  requireThat(vault !== out,'Use a separate vault and export file.');
  mkdirSync(vault,{mode:0o700});
  const publicKey = createKey(vault,cmd,password);
  if (cmd === 'holder') {
    const contact = {kind:'workproof.holder.v1',chain:'test',issuer:opts.issuer,publicKey};
    output(join(vault,'contact.json'),contact);
    output(out,contact);
  } else {
    const statusKey = createKey(vault,'status',password);
    const [pin] = validatePins([{issuer:opts.issuer,label:opts.label,keyVersion:1,publicKey,statusKey,
      source:'Direct issuer export. Compare both keys independently.'}]);
    output(join(vault,'registry.json'),{pin,list:id(),revision:0,items:[]});
    output(out,[pin]);
  }
}
function acceptance(file) {
  const a = readJSON(file,8192);
  requireThat(a?.kind === 'workproof.acceptance.v1' && a.chain === 'test' && a.accepted === true &&
    Object.keys(a).length === 6 && typeof a.title === 'string' && a.title.trim() && a.title.length <= 120 &&
    !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(a.title) && typeof a.memo === 'string' && /^WP1:[0-9a-f]{32}$/.test(a.memo) &&
    typeof a.amountZat === 'string' && /^[1-9]\d{0,15}$/.test(a.amountZat) &&
    BigInt(a.amountZat) <= 2100000000000000n,'Expected an accepted testnet project in the six-field Zingo format.');
  return a;
}
function holderContact(file) {
  const h = readJSON(file,2048);
  requireThat(h?.kind === 'workproof.holder.v1' && h.chain === 'test' && Object.keys(h).length === 4 &&
    typeof h.issuer === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(h.issuer) &&
    typeof h.publicKey === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(h.publicKey),
    'Invalid holder contact.');
  return h;
}
function priorItem(registry,file) {
  const record = readJSON(file);
  const item = registry.items.find(x => x.record.signature === record?.signature);
  requireThat(item && json(item.record) === json(record),'Use an original record from this issuer vault.');
  return item;
}

async function issue(registry,opts,key) {
  const a = acceptance(opts.accepted);
  const h = holderContact(opts.holder);
  const {issuer,label,keyVersion,statusKey} = registry.pin;
  requireThat(h.issuer === issuer && h.publicKey !== statusKey, 'Use a separate holder key for this issuer.');
  const prior = opts['same-as'] ? priorItem(registry,opts['same-as']) : null;
  requireThat(!prior || prior.record.payload.holder === h.publicKey, 'A commission cannot change holder keys.');
  const {title,work,period} = opts;
  requireThat([title,work,period].every(field => !field.includes(a.memo) &&
    field.trim() !== a.amountZat && !(a.amountZat.length >= 6 && field.includes(a.amountZat)) &&
    !/WP1:[0-9a-f]{32}/i.test(field)),
    'Keep the private locator and amount out of the public fields.');
  const locator = hash(a.memo);
  const existing = registry.items.find(item => item.locator === locator);
  const paid = Boolean(opts['confirm-paid']);
  // An identical retry recovers the original artifact, including after an interrupted output write.
  const terms = [a.memo,a.title,a.amountZat,h.publicKey,title,work,period,prior?.record.payload.engagement];
  if (!paid) terms.push(WORK_STATEMENT);
  const intent = hash(json(terms));
  if (existing) {
    requireThat(existing.intent === intent && !existing.revoked,
      'This accepted project was already issued with different fields or has been withdrawn.');
    return existing.record;
  }
  const record = await issueAcceptance({
    issuer,label,keyVersion,holder:h.publicKey,list:registry.list,title,work,period,
    statement:paid ? PAID_STATEMENT : WORK_STATEMENT,engagement:prior?.record.payload.engagement ?? id(),milestone:id()
  },key);
  registry.items.push({locator,intent,record,revoked:false});
  return record;
}

async function update(cmd,opts,out,password) {
  const vault = vaultPath(opts.vault);
  const lock = join(vault,'.updating');
  const guard = openSync(lock,'wx',0o600);
  try {
    const file = join(vault,'registry.json');
    const registry = readJSON(file,listLimit);
    const {pin,list,items} = registry;
    validatePins([pin]);
    requireThat(Array.isArray(items) && Number.isSafeInteger(registry.revision) && registry.revision >= 0,
      'Invalid issuer registry.');
    let data;
    if (cmd === 'issue') {
      const key = unlock(vault,'issuer',password,pin.publicKey);
      data = await issue(registry,opts,key);
    } else {
      const key = unlock(vault,'status',password,pin.statusKey);
      if (opts.revoke) priorItem(registry,opts.revoke).revoked = true;
      const entries = items.map(({record,revoked}) => {
        requireThat(typeof revoked === 'boolean' && record.payload.list === list &&
          record.payload.issuer === pin.issuer,'Invalid status registry.');
        return {slot:record.payload.slot,status:revoked ? 'revoked' : 'active'};
      });
      data = [await signStatus({issuer:pin.issuer,keyVersion:pin.keyVersion,list,
        revision:++registry.revision,entries},key)];
    }
    const temporary = join(vault,'.registry-' + id());
    output(temporary,registry,listLimit);
    renameSync(temporary,file);
    output(out,data,cmd === 'issue' ? limit : listLimit);
  } finally {
    closeSync(guard);
    unlinkSync(lock);
  }
}

async function disclose(opts,out,passwords) {
  const request = validateRequest(readJSON(opts.request));
  requireThat(request.audience === opts.audience && request.createdAt <= Date.now() && Date.now() < request.expiresAt,
    'Confirm the intended audience and use an unexpired request.');
  const records = opts.record.map(file => readJSON(file,8192));
  const pins = validatePins(opts.pins.flatMap(file => validatePins(readJSON(file))));
  const statuses = validateStatuses(opts.status.flatMap(file => validateStatuses(readJSON(file,listLimit))));
  const review = await verifyPresentation(await present(records),{pins,statuses});
  requireThat(review.valid === records.length,
    'Every selected record needs a distinct, current approval under an independently confirmed issuer key.');
  const relationships = opts.vault.map((path,index) => {
    const vault = vaultPath(path);
    const contact = holderContact(join(vault,'contact.json'));
    requireThat(records.some(({payload}) => payload.holder === contact.publicKey && payload.issuer === contact.issuer),
      'This holder vault does not match the selection.');
    return {issuer:contact.issuer,key:unlock(vault,'holder',passwords[index],contact.publicKey)};
  });
  for (const {payload:r} of records) {
    requireThat(relationships.some(item => item.key.publicKey === r.holder && item.issuer === r.issuer),
      'Missing the holder key for a selected issuer.');
  }
  output(out,await present(records,request,relationships.map(item => item.key)));
}

async function main() {
  const [cmd,...args] = process.argv.slice(2);
  if (!cmd || cmd === '--help') return console.log(usage);
  const opts = argsFor(cmd,args);
  const out = newPath(opts.out);
  if (cmd === 'present') {
    requireThat([opts.vault,opts.record,opts.pins,opts.status].every(files => files.length <= 32),
      'Select at most 32 files per option.');
  }
  const secrets = await passwords(cmd === 'present' ? opts.vault.length : 1);
  try {
    if (cmd === 'issuer' || cmd === 'holder') init(cmd,opts,out,secrets[0]);
    else if (cmd === 'issue' || cmd === 'status') await update(cmd,opts,out,secrets[0]);
    else await disclose(opts,out,secrets);
  } finally {
    for (const secret of secrets) secret.fill(0);
  }
  console.log('Testnet file saved. No wallet or network was accessed, and no payment was checked.');
}

main().catch(error => {
  // Avoid echoing file contents, private paths, malformed input or secrets from library errors.
  console.error(error instanceof UserError ? error.message :
    error.code === 'EEXIST' ? 'A file or update lock already exists. Check your vault.' :
    error.code === 'ENOENT' ? 'Check file paths and create the parent directory first.' :
    'Unable to process the files. Check the formats, permissions and records guide.');
  process.exitCode = 1;
});
