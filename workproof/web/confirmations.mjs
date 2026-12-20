// Confirmed work inside the marketplace. Keys are created and used here, in the
// browser. The server only ever receives vaults that are already encrypted.
import {WORK_STATEMENT, hiddenIn, present} from '/proof/core.mjs';
import {createHolder, createIssuer, presentRecords, unlockVault} from '/proof/studio/vault.mjs';
import {checkAll, clientCode, explain, groupWork, makeShare, moneyIn, proven, readRequest, reviewShare, stands} from '/proof/share.mjs';

const e = value => UI.esc(String(value ?? ''));
const day = ms => new Date(ms).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
const hint = text => `<p class="soft">${text}</p>`;
const submit = (label,cls = 'primary') => `<button type="submit" class="${cls}">${label}</button>`;
const button = (action,label,cls = 'plain',extra = '') => `<button type="button" class="${cls}" data-cw="${action}" ${extra}>${label}</button>`;
const url = job => '/api/jobs/' + encodeURIComponent(job);

// Passphrase inputs have no name, so no form can send them to the server.
const lost = {
  client:'If you lose it, nobody can reset it, not even Workproof. You could start a new key, but you could no longer withdraw or renew anything signed before, and others would see the new key as a separate one.',
  freelancer:'If you lose it, nobody can reset it, not even Workproof. You keep your confirmations and could start a new key, but you could no longer prove to someone outside Workproof that the earlier ones are yours.'
};
const passphrase = (fresh,role,restart) => `<div data-cw-passbox data-role="${role ?? ''}" ${restart ? 'data-new' : ''}><label>${fresh ? 'Choose a passphrase for your confirmations' : 'Your confirmations passphrase'}
    <input type="${fresh ? 'text' : 'password'}" data-cw-pass minlength="16" maxlength="512" autocomplete="${fresh ? 'new-password' : 'current-password'}" spellcheck="false" autocapitalize="none"></label>
  ${UI.demo ? hint('The demo people all use <code>' + e(UI.demo.passphrase) + '</code>') : ''}
  ${fresh ? button('suggest','Suggest a passphrase') + hint('At least 16 characters, different from your sign-in password. Save it in a password manager. ' + lost[role]) :
    role ? button('forgot','I forgot my passphrase') : ''}</div>`;
const restarts = form => !!form.querySelector('[data-cw-passbox][data-new]');
function forgot(target) {
  const box = target.closest('[data-cw-passbox]'), {role} = box.dataset;
  box.outerHTML = `<p role="note"><b>This starts a new key.</b> ${role === 'client' ?
    'What you signed before stays valid, but you can no longer withdraw or renew it. Others see that this confirmation comes from a newer key, not that it is the same as before.' :
    'Confirmations you already have stay on your profile. New ones use the new key, so they are listed apart from earlier ones.'}</p>${passphrase(true,role,true)}`;
}
function readPass(form) {
  const value = form.querySelector('[data-cw-pass]').value;
  if (value.trim().length < 16) throw Error('Enter your passphrase. It has at least 16 characters.');
  return value;
}
function suggest(target) {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = () => { for (;;) { const [n] = crypto.getRandomValues(new Uint8Array(1)); if (n < 248) return letters[n % 31]; } };
  const field = target.closest('form').querySelector('[data-cw-pass]');
  field.value = Array.from({length:5},() => Array.from({length:5},pick).join('')).join('-');
  field.focus();
  field.select();
}
function download(name, value) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  link.download = name + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),60000);
}

/* Checking. Runs on every confirmation before it is displayed, including your own. */

const historyKey = 'workproof.market.testnet.v1', keysKey = 'workproof.clients.testnet.v1';
const load = key => JSON.parse(localStorage.getItem(key) || '{}');

// Remembers each client's keys and the withdrawals seen in this browser, so the
// server cannot quietly swap a key or bring back an old list.
async function check({confirmations,clients}) {
  if (!confirmations.length) return [];
  if (!navigator.locks || !crypto.subtle) throw Error('This browser cannot check signatures.');
  return navigator.locks.request(historyKey,async () => {
    const known = load(keysKey), changed = new Set();
    const refOf = x => x.issuer + ':' + x.keyVersion;
    for (const {pin} of clients) {
      const now = [pin.publicKey,pin.statusKey,pin.label].join();
      if ((known[refOf(pin)] ??= now) !== now) changed.add(refOf(pin));
    }
    const result = await checkAll(confirmations,clients,load(historyKey));
    localStorage.setItem(historyKey,JSON.stringify(result.state));
    localStorage.setItem(keysKey,JSON.stringify(known));
    return result.findings.map((finding,i) => ({...finding,...confirmations[i],record:finding.record,
      signed:confirmations[i].record,live:true,...(changed.has(refOf(finding.record)) ? {status:'other-key',valid:false} : {})}));
  });
}

function verdict({status,asOf}) {
  switch (status) {
    case 'active': return 'Confirmed by client';
    case 'stale': return `Confirmed by client. No withdrawal known, last word on ${day(asOf)}.`;
    case 'revoked': case 'superseded': return 'Withdrawn by client';
    case 'expired': return 'More than a year old and no longer current';
    case 'other-key': return 'Signed with a different key than before. Do not count it.';
    case 'conflict': return 'Two versions of the same job. Do not count it.';
    case 'rollback': return 'This is older than what you saw before. Do not count it until it is updated.';
    case 'unknown-status': return 'Could not check whether it still stands';
    default: return 'Does not match what the client signed. Do not count it.';
  }
}
const words = r => `<p><strong dir="auto">${e(r.title)}</strong></p><p dir="auto">${e(r.work)} · ${e(r.period)}</p>`;
function summary(group) {
  if (group.jobs > 1) return `${group.jobs} separate jobs confirmed. Repeat work for the same client.`;
  if (group.jobs === 1) return '1 job confirmed.';
  return 'No current confirmations from this client.';
}
// Names come only from records whose signature was checked. Anything else is
// listed apart, without the name it claims.
async function groups(findings, clients, controls = () => '', size = '') {
  const row = item => {
    const r = item.record, counts = stands(item), gone = ['revoked','superseded'].includes(item.status);
    return `<li class="cw-item ${counts ? '' : 'is-off on-ground'} ${gone ? 'is-withdrawn' : ''}" data-status="${e(item.status)}"><strong dir="auto">${e(r.title)}</strong>
    <span><bdi>${e(r.work)}</bdi><time>${e(r.period)}</time></span>
    <p class="cw-verdict">${UI.icon(counts ? 'check' : 'alert')}<span>${e(verdict(item))}</span></p>
    ${moneyIn(r) ? hint('The payment is mentioned in the client’s own words. Workproof has not checked any payment.') : ''}${controls(item)}</li>`;
  };
  const all = groupWork(findings);
  const parts = await Promise.all(all.map(async group => {
    const client = clients.find(c => c.pin.issuer === group.issuer && c.pin.keyVersion === group.keyVersion);
    const twin = all.find(g => g !== group && g.issuer === group.issuer);
    const apart = !twin ? '' : twin.keyVersion !== group.keyVersion ?
      `<p>${e(group.label)} signed these with ${group.keyVersion > twin.keyVersion ? 'a newer' : 'an earlier'} key. Workproof lists both keys for one account. Only the client can tell you that both are theirs.</p>` :
      '<p>These were signed for another key of this freelancer, so they are counted apart.</p>';
    return Look.client({name:group.label,count:group.jobs,rows:group.items.map(row),size:'cw-client ' + size,attributes:`data-jobs="${group.jobs}"`,
      foot:`<p>${summary(group)} Last word from the client: ${day(client.status.payload.issuedAt)}.</p>${apart}
      <p class="cw-caveat">Nobody checked who runs this client account.</p>
      <details><summary>Check who ${e(group.label)} is</summary>
        <p>If it matters to you, contact the client yourself and ask them to read you their client code. It should be</p>
        <p><code>${await clientCode(client.pin)}</code></p></details>`});
  }));
  const rest = findings.filter(f => !proven(f));
  if (rest.length) parts.push(Look.client({name:'Not confirmed',note:'The signature does not check out',rows:rest.map(row),size:'cw-client ' + size,
    foot:'<p>These claim to come from a client. Do not count them.</p>'}));
  const few = 3;
  return `<div class="clients">${parts.slice(0,few).join('')}</div>${parts.length > few ? `<details class="clients-rest"><summary>${parts.length - few} more</summary><div class="clients">${parts.slice(few).join('')}</div></details>` : ''}`;
}
const scope = '<details class="cw-scope"><summary>How this was checked</summary>' + hint('Your browser checked these signatures. The first time you see a client, you rely on this marketplace for which key is theirs. Your browser then remembers the key and warns you if it changes. A confirmation is about the work. The fee and the payment stay private between the client and the freelancer.') + '</details>';

async function shownList(bundle, empty, size) {
  try {
    const findings = await check(bundle);
    return findings.length ? await groups(findings,bundle.clients,undefined,size) + scope : hint(empty);
  } catch {
    return '<p role="alert">These confirmations could not be checked in this browser, so they are not shown.</p>';
  }
}
async function person(id) {
  const list = await shownList(await UI.api('/api/people/' + encodeURIComponent(id) + '/confirmations'),'No confirmed work is shown on this profile.');
  return `<section class="cw-section"><h2>Confirmed by clients</h2>${list}</section>`;
}
async function applicant(bundle) {
  return `<section class="cw-section"><h4>Confirmed by clients</h4>${await shownList(bundle,'No confirmed work shown.','is-small')}</section>`;
}

/* Keys. The encrypted vaults live on the server and in the person's backup. */

const mark = (uid,keyVersion) => 'workproof.signing.' + uid + '.' + keyVersion;
const wrongPass = () => { throw Error('That passphrase does not open your confirmations. Check it and try again.'); };
async function openSigning(pass, issuer, label, restart) {
  const {signing} = await UI.api('/api/signing');
  if (signing && restart) {
    const {pin} = signing.client;
    return {vault:await createIssuer({issuer,label:pin.label,keyVersion:pin.keyVersion + 1}),version:signing.version,newKey:true};
  }
  if (!signing) return {vault:await createIssuer({issuer,label}),version:0};
  const {status,pin} = signing.client;
  if (status.payload.revision < Number(localStorage.getItem(mark(UI.user.id,pin.keyVersion)) || 0)) {
    throw Error('The server returned an older copy of your confirmations. Nothing was signed.');
  }
  const vault = await unlockVault(signing.vault,pass).catch(wrongPass);
  await vault.follow(status);
  return {vault,version:signing.version};
}
// The new vault, the new list and the confirmation are stored together or not at all.
async function publish(path, {vault,version,newKey}, pass, status, extra = {}) {
  const uid = UI.user.id;
  const [{label,publicKey,statusKey}] = vault.pins();
  await UI.api(path,{method:'POST',body:{status,version,vault:await vault.seal(pass),client:{label,publicKey,statusKey},...(newKey ? {newKey} : {}),...extra}});
  localStorage.setItem(mark(uid,status.payload.keyVersion),status.payload.revision);
  document.querySelector('.cw-renew')?.remove(); // Every signature renews the whole list.
  vault.lock();
}
// One passphrase usually opens all of them. After a lost one they can differ.
async function openKeys(keys, pass) {
  const opened = await Promise.all(keys.map(k => unlockVault(k.vault,pass).catch(() => null)));
  if (opened.every(Boolean)) return opened;
  opened.forEach(vault => vault?.lock());
  if (opened.some(Boolean)) throw Error('This passphrase opens only some of these confirmations, because you started a new key in between. Choose fewer and save separate files.');
  return wrongPass();
}
async function createContact(job, pass, restart) {
  const [{keys},{room:r}] = await Promise.all([UI.api('/api/confirmations'),UI.api(url(job))]);
  if (keys.length && !restart) await openKeys(keys.slice(-1),pass); // Catches a typo before it becomes a second passphrase.
  const holder = await createHolder({issuer:r.confirmation.issuer});
  await UI.api(url(job) + '/contact',{method:'POST',body:{publicKey:holder.contact().publicKey,vault:await holder.seal(pass),...(restart ? {newKey:true} : {})}});
}
const firstTime = async () => !(await UI.api('/api/confirmations')).keys.length;

/* The room */

const drafts = new Map();

// Inside the delivery form, so the client can confirm as soon as they accept.
async function deliveryFields({job,room}) {
  if (room.client || room.confirmation.contact || !['agreed','revision'].includes(room.stage)) return '';
  return `<fieldset data-cw-receive><legend>Let ${e(job.client)} confirm this job afterwards</legend>
    ${hint('If they accept your work, they can sign a short public statement about it. You decide where it is shown.')}
    ${passphrase(await firstTime(),'freelancer')}
    ${hint('Leave this empty to send your work without it. You can set it up later.')}</fieldset>`;
}
async function beforeDelivery(form, job) {
  const fields = form.querySelector('[data-cw-receive]');
  if (!fields || !fields.querySelector('[data-cw-pass]').value) return;
  await createContact(job,readPass(form),restarts(form));
  fields.remove();
}

// Your own words carry your colour, as everywhere else in the room.
const tone = label => Look.hue(UI.me.profile?.alias === label ? {avatar:UI.me.profile.avatar,name:label} : {name:label});
const statement = r => `<blockquote class="cw-words field hue-${tone(r.label)}">${words(r)}
  <p>“${e(r.statement)}”, signed by <b dir="auto">${e(r.label)}</b> on ${day(r.issuedAt)}</p></blockquote>`;
// The third fact in the room, in the words the next client will read.
function signedFact(c, found, client, partner) {
  if (!found) return {ok:false,title:'No signed confirmation yet',
    note:client ? 'You can sign a short public statement about this job below.' : e(partner) + ' can sign a short public statement about this job. You can then show it to the next client.'};
  const who = client ? 'You' : e(partner);
  if (found.status === 'active') return {ok:true,title:'Signature valid, confirmation current',
    note:who + ' signed this job as done. The next client can check that without an account, and sees no amount.'};
  if (found.status === 'stale') return {ok:true,title:'Signature valid, no withdrawal known',note:`Last word from the client on ${day(found.asOf)}. They can renew it.`};
  if (['revoked','superseded'].includes(found.status)) return {ok:false,title:'Signature valid, confirmation withdrawn',note:who + ' took it back, and anyone who asks for the newest status sees that.'};
  return {ok:false,title:'The confirmation does not count',note:e(verdict(found))};
}
const panel = (title,body) => `<section class="cw-panel step-card"><h2>${title}</h2>${body}</section>`;

async function clientRoom({job,room}, partner, found) {
  const c = room.confirmation, name = e(partner);
  if (!c.contact) return panel('Confirm this job for ' + name,
    `<p>${name} has not set up confirmed work yet. Ask them in the chat to open this page and do it. Then you can confirm the job here.</p>`);
  if (c.state === 'none' || c.state === 'withdrawn') {
    const draft = drafts.get(job.id);
    const again = c.state === 'withdrawn' ? '<p>You withdrew your confirmation, and anyone who checks it sees that. If the wording was wrong, you can sign a corrected one.</p>' : '';
    if (draft?.review) return review(job,room,draft,partner,again);
    return panel('Confirm this job for ' + name,`${again}
      <p>Write what ${name} may show to other clients. It becomes public wherever they share it.</p>
      <form class="jb-form" data-cw-form="compose">
        <label>What was done<input name="title" required maxlength="140" value="${e(draft?.title)}" placeholder="Illustrations for a spring seed catalogue"></label>
        <label>Kind of work<input name="work" required maxlength="240" value="${e(draft?.work ?? job.skill)}"></label>
        <label>When<input name="period" required maxlength="80" value="${e(draft?.period ?? new Date().toLocaleDateString('en-US',{month:'long',year:'numeric'}))}"></label>
        ${hint(`Your private job title “${e(job.title)}” is not filled in. Leave out anything confidential.`)}
        <p role="alert"></p>${submit('Review the exact words')}</form>`);
  }
  return panel('You confirmed this job',`${statement(c.record.payload)}
    <p>${c.state === 'accepted' ? name + ' accepted it and decides where to show it.' : 'Waiting for ' + name + ' to accept it.'}</p>
    ${stands(found) ? '' : `<p role="alert">${e(verdict(found))}</p>`}
    ${c.open ? '' : '<p>You signed this with a key you no longer use. It stays valid, but you can no longer withdraw or renew it.</p>'}
    ${c.open ? await custody(c.client) + `
    <details><summary>Withdraw this confirmation</summary>
      <form class="jb-form" data-cw-form="withdraw">
        <p>People who check it with Workproof from now on will see that you withdrew it. Someone who only has an older file may not learn about it until ${day(c.client.status.payload.nextUpdate)}. You cannot undo this, but you can sign a corrected confirmation.</p>
        ${passphrase(false)}<p role="alert"></p>${submit('Withdraw confirmation','secondary')}</form></details>` : ''}`);
}
// A name from before the naming rule may hold a character that cannot be signed.
const signingName = job => hiddenIn(job.client) ? UI.me.profile.alias : job.client;
function review(job, room, draft, partner, again) {
  const label = room.confirmation.client?.pin.label ?? signingName(job);
  const money = moneyIn(draft), sameTitle = [draft.title,draft.work].some(t => t.toLowerCase().includes(job.title.trim().toLowerCase()));
  return panel('Read this before you sign',`${again}
    ${statement({...draft,statement:WORK_STATEMENT,label,issuedAt:Date.now()})}
    <p>Besides these words, it holds dates and codes that let others check the signature. All your confirmations carry the name ${e(label)} and can be recognised as coming from the same client.</p>
    <p>For someone who only has the file, it counts until ${day(Date.now() + 30 * 86400000)}. Workproof reminds you before then when you sign in, and renewing covers everything you confirmed. Inside Workproof it keeps counting, with the date of your last word.</p>
    ${sameTitle ? `<p role="note"><b>Your words contain the private job title “${e(job.title)}”.</b> Change them if it should stay private.</p>` : ''}
    <p>Nothing else from this room is included. That covers</p><ul>
      <li>the agreed fee of ${e(room.amount)} ZEC and the payment reference</li>
      ${sameTitle ? '' : `<li>the job title “${e(job.title)}”</li>`}<li>the brief, messages, deliveries and feedback</li></ul>
    <form class="jb-form" data-cw-form="sign">
      ${money ? `<p role="note"><b>Your words mention money (“${e(money)}”).</b> A confirmation is about the work and is not proof of payment. Change the words if they say that something was paid.</p>
        <label class="cw-option"><input type="checkbox" data-cw-money><span>They describe the work itself, such as designing a payment page</span></label>` : ''}
      ${passphrase(!room.confirmation.client,'client')}
      <p role="alert"></p>${submit('Sign and send to ' + e(partner))}${button('edit','Change the words')}</form>`);
}
async function custody(client) {
  return `<details><summary>Your client code and backup</summary>
    <p>When someone asks whether these confirmations are really yours, read them this code.</p>
    <p><code>${await clientCode(client.pin)}</code></p>
    <p>Your signing key is kept encrypted with your passphrase. Save a copy in case this server loses it.</p>
    ${button('backup-client','Download encrypted backup','secondary')}</details>`;
}

async function freelancerRoom({job,room}, found) {
  const c = room.confirmation, name = e(job.client);
  if (!c.contact) return panel(`Let ${name} confirm this job`,`<p>They can sign a short public statement about the finished work. You can then show it to your next client.</p>
      <form class="jb-form" data-cw-form="contact">${passphrase(await firstTime(),'freelancer')}<p role="alert"></p>${submit('Ask for a confirmation')}</form>`);
  if (c.state === 'none') return panel('Client confirmation',room.stage === 'accepted' ?
    `<p>${name} can now confirm this job. It will appear here for you to accept.</p>` :
    `<p>Everything is ready. ${name} can confirm the job once they accept your work.</p>`) + `<details><summary>I forgot my passphrase</summary>
      <form class="jb-form" data-cw-form="contact"><p>You can start a new key for this client before they confirm. Earlier confirmations stay on your profile and are listed apart.</p>
      ${passphrase(true,'freelancer',true)}<p role="alert"></p>${submit('Use a new key','secondary')}</form></details>`;
  if (c.state === 'withdrawn') return panel('Confirmation withdrawn',`${statement(c.record.payload)}
    <p>The client took this confirmation back. It no longer counts as confirmed work, and people who check it will see that.</p>`);
  if (!stands(found)) return panel('Client confirmation',`${words(c.record.payload)}<p role="alert">${e(verdict(found))}</p>`);
  if (c.state === 'accepted') return panel('Client confirmation',`${statement(c.record.payload)}
    <p>This is in your confirmed work. ${c.shown ? 'It is shown on your profile and to clients you apply to.' : 'Only you can see it.'}</p>
    <button type="button" class="secondary" data-go="/profile">Open my confirmed work</button>`);
  return panel(e(c.record.payload.label) + ' confirmed this job',`${statement(c.record.payload)}
    <p>Your browser checked the signature. If the words are wrong, ask in the chat for a corrected one.</p>
    <div class="jb-bar">${button('accept','Accept and show on my profile','primary',`data-slot="${e(c.record.payload.slot)}" data-shown="1"`)}
      ${button('accept','Accept and keep private','secondary',`data-slot="${e(c.record.payload.slot)}"`)}</div><p role="alert"></p>`);
}
async function room(data, partner) {
  const client = data.room.client === UI.user.id, {stage} = data.room;
  data.room.signed = {ok:false,title:'The confirmation could not be checked',note:'This browser could not check the signature.'};
  if (stage !== 'accepted' && (client || stage !== 'submitted')) return '';
  try {
    const c = data.room.confirmation;
    const [found] = c.record ? await check({confirmations:[{record:c.record}],clients:[c.client]}) : [];
    data.room.signed = signedFact(c,found,client,partner);
    return await (client ? clientRoom(data,partner,found) : freelancerRoom(data,found));
  }
  catch (error) { return panel('Client confirmation',`<p role="alert">${e(error.message)}</p>`); }
}

/* Your own profile */

let mine;
async function own() {
  try { return await ownSections(); }
  catch (error) {
    return {given:'',work:`<section class="cw-section"><h2>Confirmed by clients</h2><p role="alert">This part could not be opened. ${e(error.message)}</p></section>`};
  }
}
async function ownSections() {
  const [data,{signing}] = await Promise.all([UI.api('/api/confirmations'),UI.api('/api/signing')]);
  const findings = await check(data);
  mine = {...data,findings};
  const waiting = findings.filter(f => f.state === 'offered' && stands(f));
  const kept = findings.filter(f => f.state === 'accepted');
  const toggle = item => `<label class="cw-option"><input type="checkbox" data-cw-show="${e(item.job)}" ${item.shown ? 'checked' : ''}>
    <span>Show on my profile<small>${UI.me.profile.visible ? 'Signed-in members can see it, and so can clients you apply to.' : 'Your profile is private, so only clients you apply to can see it.'}</small></span></label>
    <button type="button" class="plain" data-go="/jobs/${e(item.job)}">Open the job</button>
    <button type="button" class="plain" data-go="/jobs/${e(item.job)}#wallet">Check the payment in Zingo</button>`;
  return {work:`<section class="cw-section" id="confirmed-work">
    <div class="cw-head"><h2>Confirmed by clients</h2>
      ${kept.some(shareable) ? button('share','Share outside Workproof','primary') : ''}</div>
    ${waiting.map(f => `<div class="cw-waiting"><p><b dir="auto">${e(f.record.label)}</b> confirmed “${e(f.record.title)}”.</p>
      <button type="button" class="primary" data-go="/jobs/${e(f.job)}">Read and accept</button></div>`).join('')}
    ${kept.length ? await groups(kept,data.clients,toggle) + scope :
      hint('When a client accepts your work, they can confirm it in their own words. You cannot edit confirmations, and they stay separate from your portfolio.')}
    ${data.keys.length ? button('backup-own','Back up my confirmations') : ''}
  </section>`,given:signing ? await given(signing.client,signing.former) : ''};
}
// A file travels alone, so it needs a list that has not run out.
const shareable = f => f.status === 'active';

async function given(client, former) {
  const {nextUpdate,entries} = client.status.payload, count = entries.filter(x => x.status === 'active').length;
  const over = nextUpdate <= Date.now();
  return `<section class="cw-section cw-given"><h2>Confirmations you gave</h2>
    ${count ? `<p>${count === 1 ? '1 confirmation' : count + ' confirmations'} ${over ? 'stopped counting outside Workproof on' : 'count outside Workproof until'} ${day(nextUpdate)}. Renew to say they still stand.</p>
    ${button('renew','Renew for 30 days','secondary')}` : hint('You have withdrawn every confirmation you gave.')}
    ${former.length ? hint('Confirmations signed with a key you no longer use stay valid, but you cannot withdraw or renew them.') : ''}
    ${await custody(client)}</section>`;
}

function renewDialog() {
  UI.modal('Renew your confirmations',`<p>You say again that everything you have not withdrawn still stands. It then counts for another 30 days, also for people who only have a file.</p>
    <form class="jb-form" data-cw-form="renew">${passphrase(false)}<p role="alert"></p>${submit('Renew')}</form>`);
}
// Shown once after signing in, while there is still time to act.
async function remind() {
  document.querySelector('.cw-renew')?.remove();
  const status = (await UI.api('/api/signing')).signing?.client.status.payload;
  const count = status?.entries.filter(x => x.status === 'active').length;
  if (!count || status.nextUpdate - Date.now() > 10 * 86400000 || document.querySelector('.cw-renew')) return;
  const note = document.createElement('aside');
  note.className = 'cw-renew page';
  note.setAttribute('role','status');
  note.innerHTML = `<p>${count === 1 ? 'A confirmation you gave' : count + ' confirmations you gave'} ${status.nextUpdate <= Date.now() ? 'no longer count' : 'will stop counting'} outside Workproof ${status.nextUpdate <= Date.now() ? 'since' : 'on'} ${day(status.nextUpdate)}.</p>
    ${button('renew','Renew','primary')}${button('later','Later')}`;
  document.getElementById('work').before(note);
}

const copyNote = 'Without a request, the file works as a copy. It shows what clients confirmed, but not that you are the one sending it.';
function shareDialog() {
  const kept = mine.findings.filter(f => f.state === 'accepted' && proven(f));
  UI.modal('Share outside Workproof',`<p>Choose what to include. You get one file that anyone can check without an account.</p>
    <form class="jb-form" data-cw-form="share">
      <fieldset><legend>Confirmations</legend>${kept.map(f => `<label class="cw-option"><input type="checkbox" data-cw-pick="${e(f.job)}" ${shareable(f) ? '' : 'disabled'}>
        <span><b dir="auto">${e(f.record.title)}</b><small>${e(f.record.label)} · ${e(f.record.work)} · ${e(f.record.period)} · ${e(verdict(f))}${f.status === 'stale' ? ' Ask the client to renew it before you share it outside.' : ''}</small></span></label>`).join('')}</fieldset>
      <label>Their request, if they sent you one<textarea data-cw-request rows="3" placeholder="WPR1.…" spellcheck="false"></textarea></label>
      <p data-cw-audience role="status">${copyNote}</p>
      <div data-cw-answer hidden>${passphrase(false)}</div>
      ${hint('The file holds only the confirmations you pick. It also shows how many confirmations each client has given in total, without details.')}
      <p role="alert"></p>${submit('Save one file')}</form>`);
}
function previewRequest(field) {
  const form = field.closest('form'), note = form.querySelector('[data-cw-audience]');
  const empty = !field.value.trim();
  form.querySelector('[data-cw-answer]').hidden = empty;
  if (empty) { note.textContent = copyNote; return; }
  try {
    const request = readRequest(field.value);
    note.textContent = request.expiresAt <= Date.now() ? 'This request has run out. Ask for a new one.' :
      `This request says it is from “${request.audience}”. Anyone can type a name, so make sure you know who sent it. It works until ${new Date(request.expiresAt).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})}.`;
  } catch (error) { note.textContent = error.message; }
}
async function share(form) {
  const jobs = Array.from(form.querySelectorAll('[data-cw-pick]:checked'),x => x.dataset.cwPick);
  if (!jobs.length) throw Error('Choose at least one confirmation.');
  if (jobs.length > 32) throw Error('Choose up to 32 confirmations.');
  // Read everything again, so a withdrawal since the page opened is respected.
  const data = await UI.api('/api/confirmations');
  const chosen = (await check(data)).filter(f => jobs.includes(f.job));
  if (chosen.length !== jobs.length || !chosen.every(shareable)) throw Error('One of these no longer counts. Reload the page and choose again.');
  const records = chosen.map(f => f.signed);
  const issuers = new Set(chosen.map(f => f.record.issuer));
  const clients = data.clients.filter(c => issuers.has(c.pin.issuer));
  const text = form.querySelector('[data-cw-request]').value;
  const request = text.trim() ? readRequest(text) : null;
  const packet = !request ? await present(records) : await presentRecords({records,request,audience:request.audience,confirmed:true,
    vaults:await openKeys(data.keys.filter(k => issuers.has(k.issuer)),readPass(form))});
  const file = makeShare(packet,clients.map(c => c.status),clients.map(c => c.pin));
  const result = await reviewShare(file,{trusted:clients.map(c => c.pin),request});
  if (explain(result).tone !== 'good' || (request && !result.control)) throw Error('The file did not pass its own check. Nothing was saved.');
  download('workproof-confirmations',file);
  const until = Math.min(...clients.map(c => c.status.payload.nextUpdate));
  UI.modal('File saved',`<p>Send <b>workproof-confirmations.json</b> to ${request ? `“${e(request.audience)}”` : 'the person who asked'}. They open it here, without an account.</p>
    <p><code>${e(location.origin)}/proof/check/</code></p>
    <p>${request ? 'It answers their request once. For another check they need to send you a new request.' : 'Anyone who has the file can pass it on.'} On its own it counts until ${day(until)}.</p>
    <button type="button" class="primary" data-close>Done</button>`);
}

function backupDialog() {
  const name = k => mine.clients.find(c => c.pin.issuer === k.issuer)?.pin.label ?? 'A client who has not confirmed yet';
  UI.modal('Back up my confirmations',`<p>Each client has a separate encrypted file. Keep them private. You can open them in the <a href="/proof/studio/">file tools</a>.</p>
    <form class="jb-form" data-cw-form="backup">
      <label>Client<select data-cw-key>${mine.keys.map((k,i) => `<option value="${i}">${e(name(k))}</option>`).join('')}</select></label>
      ${passphrase(false)}<p role="alert"></p>${submit('Download encrypted backup')}</form>`);
}
async function backup(form) {
  const key = mine.keys[Number(form.querySelector('[data-cw-key]').value)], pass = readPass(form);
  const [vault] = await openKeys([key],pass);
  const client = mine.clients.find(c => c.pin.issuer === key.issuer);
  let left = 0;
  for (const f of mine.findings.filter(f => f.state === 'accepted' && f.record.issuer === key.issuer)) {
    await vault.collect({record:f.signed,pins:[client.pin],statuses:[client.status],confirmed:true}).catch(() => { left++; });
  }
  download('workproof-private-backup-' + (client?.pin.label ?? 'client').replace(/[^a-z0-9]+/gi,'-').toLowerCase(),await vault.seal(pass));
  UI.modal('Backup saved',`<p>Keep the file and the passphrase in different places. Without the passphrase nobody can open it.</p>
    ${left ? `<p>${left} withdrawn or outdated confirmation${left > 1 ? 's were' : ' was'} left out.</p>` : ''}
    <button type="button" class="primary" data-close>Done</button>`);
}

/* Actions */

const forms = {
  async contact(form, job) {
    await createContact(job,readPass(form),restarts(form));
    UI.toast('Ready. Your client can confirm this job.');
  },
  compose(form, job) {
    const draft = Object.fromEntries(Array.from(new FormData(form),([k,v]) => [k,v.trim().replace(/\s+/g,' ')]));
    if (Object.values(draft).some(v => !v)) throw Error('Fill in all three lines.');
    const joined = hiddenIn(Object.values(draft).join(' '));
    if (joined) throw Error(`Leave ${joined} out. Signed words cannot hold invisible characters, and some combined emoji contain one.`);
    drafts.set(job,{...draft,review:true});
  },
  async sign(form, id) {
    const money = form.querySelector('[data-cw-money]');
    if (money && !money.checked) throw Error('Change the words, or tick the box if they describe the work itself.');
    const pass = readPass(form), {title,work,period} = drafts.get(id);
    const {job,room:r} = await UI.api(url(id));
    const c = r.confirmation, open = await openSigning(pass,c.issuer,signingName(job),restarts(form));
    const [whole,fraction = ''] = r.amount.split('.');
    // The private terms only identify the job inside the encrypted vault, so one
    // job cannot be confirmed twice. None of them enter the signed words.
    const record = await open.vault.issue({title,work,period,confirmed:true,paid:false,reissue:c.state === 'withdrawn',
      contact:{kind:'workproof.holder.v1',chain:'test',issuer:c.issuer,publicKey:c.contact},
      accepted:{kind:'workproof.acceptance.v1',chain:'test',accepted:true,title:'Workproof job',
        amountZat:BigInt(whole + fraction.padEnd(8,'0')).toString(),memo:'WP1:' + r.locator}});
    const [status] = await open.vault.snapshot();
    await publish(url(id) + '/confirmation',open,pass,status,{record});
    drafts.delete(id);
    UI.toast('Confirmed. Save a backup of your signing key when you can.');
  },
  async withdraw(form, id) {
    const pass = readPass(form), {room:r} = await UI.api(url(id));
    const open = await openSigning(pass);
    const [status] = await open.vault.revoke(r.confirmation.record.payload.issuance,true);
    await publish(url(id) + '/confirmation/withdraw',open,pass,status);
    UI.toast('Confirmation withdrawn.');
  },
  async renew(form) {
    const pass = readPass(form), open = await openSigning(pass);
    const [status] = await open.vault.snapshot();
    await publish('/api/signing/renew',open,pass,status);
    UI.toast('Renewed until ' + day(status.payload.nextUpdate) + '.');
    UI.close();
    await UI.render();
  },
  share, backup
};
async function run(box, work) {
  const page = box.closest('.jb-page'), alert = box.querySelector('[role="alert"]');
  const controls = [...box.querySelectorAll('button')];
  if (page?.hasAttribute('aria-busy') || controls.some(c => c.disabled)) return;
  page?.setAttribute('aria-busy','true');
  alert.textContent = '';
  controls.forEach(c => { c.disabled = true; });
  try {
    await work(page?.dataset.jbId);
    if (page?.isConnected) await Jobs.refresh(page,box);
  } catch (error) { alert.textContent = error.message || 'Something went wrong. Try again.'; }
  finally {
    controls.forEach(c => { c.disabled = false; });
    page?.removeAttribute('aria-busy');
  }
}
document.addEventListener('submit',event => {
  const action = event.target.dataset.cwForm;
  if (!action) return;
  event.preventDefault();
  void run(event.target,job => forms[action](event.target,job));
});
document.addEventListener('click',event => {
  const target = event.target.closest('[data-cw]');
  if (!target) return;
  switch (target.dataset.cw) {
    case 'suggest': return suggest(target);
    case 'forgot': return forgot(target);
    case 'renew': return renewDialog();
    case 'later': return target.closest('.cw-renew').remove();
    case 'share': return shareDialog();
    case 'backup-own': return backupDialog();
    case 'edit': return run(target.closest('form'),job => { drafts.get(job).review = false; });
    case 'backup-client': return UI.api('/api/signing')
      .then(({signing}) => download('workproof-private-signing-backup',signing.vault)).catch(err => UI.toast(err.message));
    case 'accept': return run(target.closest('.cw-panel'),async job => {
      await UI.api(url(job) + '/confirmation/accept',{method:'POST',body:{slot:target.dataset.slot,shown:!!target.dataset.shown}});
      UI.toast('Added to your confirmed work.');
    });
  }
});
document.addEventListener('input',event => {
  if (event.target.matches('[data-cw-request]')) previewRequest(event.target);
});
document.addEventListener('change',async event => {
  const box = event.target;
  if (!box.matches('[data-cw-show]')) return;
  box.disabled = true;
  try {
    await UI.api(url(box.dataset.cwShow) + '/confirmation/show',{method:'POST',body:{shown:box.checked}});
    UI.toast(box.checked ? 'Shown on your profile.' : 'Hidden from your profile.');
  } catch (error) { box.checked = !box.checked; UI.toast(error.message); }
  finally { box.disabled = false; }
});

window.Confirmations = {person,applicant,room,own,deliveryFields,beforeDelivery,remind};
