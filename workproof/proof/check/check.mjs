import {createRequest} from '../core.mjs';
import {clientCode, explain, plainCode, readShare, requestText, reviewShare, stands} from '../share.mjs';

const $ = id => document.getElementById(id);
// Shared with the separate-file reader, so both know the same withdrawals and used requests.
const history = 'workproof.reader.testnet.v1', known = 'workproof.reader.clients.v1', outstanding = 'workproof.reader.request.v1',
  answers = 'workproof.reader.listed.v1';
const load = (store,key,fallback) => {
  try { return JSON.parse(store.getItem(key)) ?? fallback; } catch { return fallback; }
};
const date = ms => new Date(ms).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});
const time = ms => new Date(ms).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});

const refOf = pin => pin.issuer + ':' + pin.keyVersion;

// What the marketplace said earlier stays in force in this browser. Otherwise an
// old file would look fine again the next time someone opens it.
let share, request = load(sessionStorage,outstanding,null), note = '', asked = new Set();
const fetched = new Map(load(localStorage,answers,[]).map(c => [refOf(c.pin),c]));
// Keeps "answered your request" on screen when the same file is checked again
// after a lookup. The request itself is already used up.
let answered = false;

function add(parent, tag, text = '', attributes = {}) {
  const el = document.createElement(tag);
  el.textContent = text;
  for (const [key,value] of Object.entries(attributes)) el.setAttribute(key,value);
  parent.append(el);
  return el;
}

async function check() {
  if (!navigator.locks) throw Error('This browser cannot remember used requests safely. Use a current browser.');
  const review = await navigator.locks.request(history,async () => {
    const state = load(localStorage,history,{});
    const lists = [...fetched.values()];
    const result = await reviewShare(share,{state,request,trusted:load(localStorage,known,[]),
      listed:lists.map(c => c.pin),statuses:lists.map(c => c.status)});
    // Saved before anything is shown, so a request can never count twice.
    try { localStorage.setItem(history,JSON.stringify(result.state)); }
    catch { throw Error('This browser has no room left to remember checks. Clear the data of this site and try again.'); }
    return result;
  });
  if (review.control) { answered = true; setRequest(null); }
  else if (answered) Object.assign(review,{control:true,reason:'verified'});
  show(review);
}

const verdicts = {
  active:'Signature valid, confirmation current', stale:'Signature valid, but the client’s last word has run out',
  revoked:'Signature valid, but withdrawn by the client', superseded:'Signature valid, but replaced by the client', expired:'More than a year old', conflict:'Two versions of the same job',
  rollback:'Older than what you already checked', 'unknown-status':'No record of whether it still stands'
};
function item(list, finding, items) {
  const r = finding.record, li = add(list,'li','',finding.valid ? {} :
    {class:'is-off on-ground' + (['revoked','superseded'].includes(finding.status) ? ' is-withdrawn' : '')});
  add(li,'strong',r.title,{dir:'auto'});
  add(li,'span',`${r.work} · ${r.period}`,{dir:'auto'});
  const stages = items.filter(f => stands(f) && f.record.engagement === r.engagement).length;
  if (stands(finding) && items.length > 1) add(li,'p',stages > 1 ? `One of ${stages} stages of the same job` : 'A separate job');
  const unchecked = finding.status === 'active' && finding.trust === 'unchecked';
  add(li,'p',unchecked ? 'Signature fits the key in this file, which you have not checked yet' : verdicts[finding.status] || 'The signature does not fit these words. Ignore this entry.');
}

// The client's block. A file has names and keys in it, and no pictures.
function block(box, name, items, count, note) {
  const ok = !note, part = add(box,'article','',{class:`client is-wide field hue-${ok ? Look.hue({name}) : 'none is-unknown'}`});
  const head = add(part,'header');
  head.innerHTML = Look.portrait({name:count === undefined ? '?' : name});
  const text = add(head,'div');
  add(text,'h3',name,{dir:'auto'});
  add(text,'p',note || Look.hired(count),ok && count ? {} : {class:'is-none'});
  const list = add(part,'ul');
  items.forEach(finding => item(list,finding,items));
  return part;
}

function show(review) {
  const box = $('answer'), answer = explain(review);
  box.replaceChildren();
  box.hidden = false;
  box.dataset.tone = answer.tone;
  add(box,'h2',answer.headline);
  if (note) add(box,'p',note,{role:'status'});
  for (const line of answer.lines) add(box,'p',line);
  for (const client of review.clients) {
    trust(add(block(box,client.label,client.items,client.jobs,client.trust === 'unchecked' ? 'Not checked yet' : ''),'footer'),client);
  }
  if (review.unverified.length) {
    block(box,'Ignore these',review.unverified,undefined,'Not what a client signed');
  }
  const ids = [...new Set(review.findings.map(f => f.record.issuer))];
  if (ids.some(id => !asked.has(id))) {
    const part = add(box,'section','',{class:'panel'});
    add(part,'h3','Get the newest answer');
    add(part,'p','Ask this Workproof marketplace whether it knows the client and whether they took anything back. It learns that someone is checking this client, not which freelancer or job.');
    action(add(part,'button','Ask Workproof',{type:'button',class:'primary'}),() => lookUp(ids));
  }
  $('meaning').hidden = answer.tone === 'bad';
  box.focus();
}

function trust(part, client) {
  if (client.trust !== 'confirmed') add(part,'p',client.trust === 'listed' ?
    `You trust this key because Workproof, not the file, says it belongs to the client account ${client.label}. Workproof does not check who runs that account.` :
    'The key came inside this file. It shows that nothing was changed after signing, but not whose key it is.');
  const details = add(part,'details');
  if (client.trust === 'confirmed') {
    const pin = load(localStorage,known,[]).find(p => refOf(p) === refOf(client));
    add(details,'summary','You checked this client');
    add(details,'p',pin.source + ' You trust the key because the client gave you the code themselves.');
    action(add(details,'button','Forget this client',{type:'button',class:'plain'}),async () => {
      localStorage.setItem(known,JSON.stringify(load(localStorage,known,[]).filter(p => refOf(p) !== refOf(client))));
      note = '';
      await check();
    });
    return;
  }
  details.open = client.trust === 'unchecked';
  add(details,'summary',`Make sure it is really ${client.label}`);
  add(details,'p',`Find ${client.label} yourself, not through the freelancer, and ask for their client code. Type it here. If it matches, this browser remembers them.`);
  const form = add(details,'form');
  const label = add(form,'label','Client code');
  const input = add(label,'input','',{type:'text',autocomplete:'off',spellcheck:'false',placeholder:'XXXX-XXXX-XXXX-XXXX',required:''});
  const button = add(form,'button','Compare',{type:'submit',class:'primary'});
  const result = add(form,'p','',{role:'alert'});
  form.addEventListener('submit',async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      const pin = fetched.get(refOf(client))?.pin ?? client.claimed;
      if (!pin || plainCode(input.value) !== plainCode(await clientCode(pin))) {
        result.textContent = 'This code does not match. Check for typos. If it is typed correctly, someone else signed this file.';
        return;
      }
      const list = load(localStorage,known,[]).filter(p => refOf(p) !== refOf(pin));
      localStorage.setItem(known,JSON.stringify([...list,{...pin,source:`You compared their code on ${date(Date.now())}.`}].slice(-128)));
      note = `The code matches. This browser will recognise ${client.label} from now on.`;
      await check();
    } catch (error) { result.textContent = error.message; }
    finally { button.disabled = false; }
  });
}

// Goes to the marketplace that served this page, never to an address in the file.
async function lookUp(ids) {
  let missing = 0, changed = false;
  for (const id of ids) {
    const response = await fetch('/api/clients/' + encodeURIComponent(id),{credentials:'omit',cache:'no-store'})
      .catch(() => { throw Error('Workproof could not be reached. The answer above is based on the file alone.'); });
    if (response.ok) {
      const {client,former = []} = await response.json();
      for (const item of [client,...former]) {
        const before = fetched.get(refOf(item.pin))?.pin;
        if (before && (before.publicKey !== item.pin.publicKey || before.statusKey !== item.pin.statusKey)) changed = true;
        else fetched.set(refOf(item.pin),item);
      }
    } else if (response.status === 404) missing++;
    else throw Error('Workproof could not answer. Try again in a moment.');
    asked.add(id);
  }
  const small = [...fetched.values()].filter(c => JSON.stringify(c).length < 40000);
  try { localStorage.setItem(answers,JSON.stringify(small.slice(-40))); } catch { /* Withdrawals are stored separately. */ }
  note = changed ? 'Workproof now names a different key for this client than it did before. This page keeps using the first one. Ask the client for their code.' : missing ? 'Workproof does not know ' + (missing === ids.length && missing === 1 ? 'this client' : 'every client in this file') + '. Compare the client code before you rely on it.' :
    `Asked Workproof on ${date(Date.now())} at ${time(Date.now())}.`;
  await check();
}

function action(button, work) {
  button.addEventListener('click',async () => {
    button.disabled = true;
    $('error').textContent = '';
    try { await work(); }
    catch (error) { $('error').textContent = error.message; $('error').scrollIntoView({block:'nearest'}); }
    finally { button.disabled = false; }
  });
}

function setRequest(next) {
  request = next;
  if (next) sessionStorage.setItem(outstanding,JSON.stringify(next));
  else sessionStorage.removeItem(outstanding);
  $('request-form').hidden = !!next;
  $('pending').hidden = !next;
  $('copied').textContent = '';
  if (next) {
    $('request').value = requestText(next);
    $('deadline').textContent = `Your request as “${next.audience}” works until ${time(next.expiresAt)}. Open the file you get back here, in this tab.`;
  }
}
$('request-form').addEventListener('submit',event => {
  event.preventDefault();
  const audience = $('audience').value.trim();
  if (audience) setRequest(createRequest(audience));
});
$('drop').addEventListener('click',() => setRequest(null));
$('copy').addEventListener('click',async () => {
  $('request').select();
  try { await navigator.clipboard.writeText($('request').value); $('copied').textContent = 'Copied.'; }
  catch { $('copied').textContent = 'Press Ctrl+C to copy the selected text.'; }
});
async function openFile(read) {
  $('error').textContent = '';
  $('answer').hidden = true;
  $('meaning').hidden = false;
  note = '';
  answered = false;
  asked = new Set();
  try {
    share = readShare(await read());
    await check();
  } catch (error) { $('error').textContent = error.message; }
}
$('file').addEventListener('change',async () => {
  const file = $('file').files[0];
  if (!file) return;
  await openFile(async () => {
    if (file.size > 2 * 1024 * 1024) throw Error('This file is too large to be a Workproof file.');
    return new Uint8Array(await file.arrayBuffer());
  });
  $('file').value = '';
});
// Only the local demo offers example files. They are read like any other file.
async function examples() {
  const demo = await fetch('/api/demo').then(r => r.json()).then(r => r.demo).catch(() => null);
  if (!demo) return;
  $('examples').hidden = false;
  for (const button of document.querySelectorAll('[data-example]')) {
    button.hidden = !demo.files[button.dataset.example];
    button.addEventListener('click',() => openFile(async () => JSON.stringify(demo.files[button.dataset.example])));
  }
}

if (crypto?.subtle && navigator.locks) {
  if (request && request.expiresAt <= Date.now()) request = null;
  setRequest(request);
  $('app').hidden = false;
  void examples();
} else $('unsupported').hidden = false;
