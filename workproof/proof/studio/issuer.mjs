import {createIssuer, unlockVault, parseFile} from './vault.mjs';
import {PAID_STATEMENT, WORK_STATEMENT} from '../core.mjs';

const escape = v => String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const button = (name,label,style='plain',id='') =>
  `<button type="button" class="${style}" data-ic="${name}" data-id="${escape(id)}">${label}</button>`;
const file = (name,label) => `<label>${label}<input type="file" name="${name}" accept=".json,application/json" required></label>`;
const field = (name,label,max,value='') => `<label>${label}<input type="text" name="${name}" value="${escape(value)}" maxlength="${max}" required></label>`;
const check = label => `<label class="ic-check"><input type="checkbox" required><span>${label}</span></label>`;
const submit = label => `<button class="primary" type="submit">${label}</button>`;
const key = text => `<code>${escape(text)}</code>`;
const date = timestamp => new Date(timestamp).toLocaleString('en',{dateStyle:'medium',timeStyle:'short'});
const password = fresh => `<label>Vault passphrase<input required type="password" name="secret" minlength="16" maxlength="512" autocomplete="${fresh?'new':'current'}-password"></label>`;
const amount = zats => {
  const digits = String(zats).padStart(9,'0');
  return digits.slice(0,-8) + '.' + digits.slice(-8);
};
function download(name, data) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  link.download = name+'.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

export function mount(root) {
  let vault, secret='', contact, accepted, draft, status, recent;
  let dirty=false, busy=false, disposed=false;
  const host = document.createElement('div');
  host.lang='en';
  host.className='ic-studio';
  root.replaceChildren(host);
  function forget() {
    vault?.lock();
    vault=contact=accepted=draft=status=recent=null;
    secret='';
    dirty=false;
  }
  function dispose() {
    disposed=true;
    forget();
    host.remove();
  }
  dispose.dirty=()=>dirty || busy;
  function page(title,content) {
    if (disposed) return;
    host.innerHTML=`<header><div><h2 tabindex="-1">${escape(title)}</h2>
      ${vault?`<p>${escape(vault.label)} · ${escape(vault.issuer)} · Testnet</p>`:''}</div>
      ${vault?button('lock','Lock vault'):''}</header>
      <p class="ic-error" role="alert" tabindex="-1"></p>${content}`;
    if(dirty) {
      for (const control of host.querySelectorAll('button[data-ic]')) {
        if (['begin','record','status','refresh','withdraw'].includes(control.dataset.ic)) control.disabled=true;
      }
    }
    host.querySelector('h2').focus({preventScroll:true});
    if(host.getBoundingClientRect().top<0) host.scrollIntoView({block:'start'});
  }
  function start(create=false) {
    page(create?'Create a client vault':'Open a client vault',`
      <div class="ic-columns"><form data-task="${create?'create':'open'}" autocomplete="off">
        ${create?field('label','Public client name',100)+field('issuer','Issuer ID',80)+
          '<small>Choose a stable ID using letters A–Z, numbers, underscores or hyphens. Send this ID to your freelancer.</small>'
          :file('vault','Latest encrypted client vault')}
        ${password(create)}
        ${create?`<small>At least 16 characters. Use a unique passphrase and store it separately. There is no reset.</small>
          <label>Repeat passphrase<input required type="password" name="repeat" autocomplete="new-password"></label>`:''}
        <div class="ic-actions">${submit(create?'Create vault':'Unlock vault')}
          ${button(create?'open':'create',create?'Open existing vault':'Create a vault')}</div>
      </form>
      <aside><h3>Confirm finished work</h3>
        <p>As the client, you can give a freelancer a signed record of a job you accepted. You can also state that you paid on the testnet.</p>
        <p>Keep your encrypted vault on this device and use its newest copy in one tab at a time. An older copy can lose past decisions.</p>
        <p>Use a separate signing identity here. Never enter wallet keys, a recovery phrase or a wallet password.</p>
      </aside></div>`);
  }
  function downloads() {
    return `<section class="ic-backup"><h3>${dirty?'Keep this vault update':'Your encrypted vault'}</h3>
      <p>Revision ${vault.revision}. Keep this file private. Check your download and confirm you saved the latest copy before sharing.</p>
      <div class="ic-actions">${button('backup','Download encrypted vault',dirty?'primary':'secondary')}
      <span data-saved></span></div></section>`;
  }
  function records() {
    const items = [...vault.records].reverse();
    return items.map(({record,status:state})=>{
      const p=record.payload;
      return `<details class="ic-item"><summary>${escape(p.title)} · ${escape(p.period)} · ${escape(state)}</summary>
        <p>${escape(p.work)} · Signed ${date(p.issuedAt)} · Expires ${date(p.expiresAt)}</p>
        <p>Holder key ${key(p.holder)}</p><p>Record ID ${key(p.issuance)}</p>
        ${state==='active'?`<div class="ic-actions">${button('record','Download acceptance','secondary',p.issuance)}
          ${button('withdraw','Revoke record','plain',p.issuance)}</div>`:''}</details>`;
    }).join('');
  }
  function desk(message='') {
    accepted=contact=draft=null;
    const [pin]=vault.pins();
    page('Client records',`${message?`<p role="status">${escape(message)}</p>`:''}
      ${dirty?downloads():''}
      <div class="ic-columns"><section><h3>Confirm a job</h3>
        <p>Use the accepted terms from your workroom and the freelancer’s contact file for this issuer.</p>
        ${button('begin','New confirmation','primary')}
        <h3>Public keys</h3><p>Give these pins directly to the freelancer and reviewers. They must verify your ID, name and both keys through a separate trusted channel.</p>
        ${button('pins','Download issuer pins','secondary')}
        <details><summary>Compare public keys</summary><p>Signing key ${key(pin.publicKey)}</p>
          <p>Status key ${key(pin.statusKey)}</p></details>
      </section><section>
        ${recent?`<h3>Signed acceptance</h3><p>Give “${escape(recent.payload.title)}” to the freelancer. Send the current status file separately.</p>
          ${button('record','Download acceptance','primary',recent.payload.issuance)}`:''}
        <h3>Record status</h3>
        <p>Reviewers need a recent signed list. It contains status identifiers for all records, without project details.</p>
        ${status?`<p>Revision ${vault.revision} · Signed ${date(status[0].payload.issuedAt)}. It counts until ${date(status[0].payload.nextUpdate)}. Sign a new one before then.</p>
          ${button('status','Download status','secondary')}`:''}
        ${vault.records.length?button('refresh','Refresh status'):''}
        ${!dirty?downloads():''}
      </section></div>
      ${vault.records.length?`<section><h3>Issued records</h3>${records()}</section>`:''}`);
  }
  function begin() {
    page('Import the job files',`<form data-task="import" class="ic-narrow">
      ${file('accepted','Accepted terms from the workroom')}
      <small>The unsigned testnet export contains a private title, amount and memo. Keep it between the parties.</small>
      ${file('contact','Freelancer’s contact file')}
      <small>Use a contact made for issuer ${escape(vault.issuer)}. A matching ID alone cannot identify your freelancer.</small>
      <div class="ic-actions">${submit('Inspect files')}${button('desk','Cancel')}</div></form>`);
  }
  function privateTerms() {
    return `<aside><h3>Private job details</h3>
      <p>${escape(accepted.title)}</p><p>${amount(accepted.amountZat)} testnet ZEC</p>
      <p>Payment memo ${key(accepted.memo)}</p>
      <p>Check these details against the completed transfer in Zingo. This unsigned file cannot establish payment.</p></aside>`;
  }
  function compose() {
    const prior=vault.records.filter(item=>item.record.payload.holder===contact.publicKey && item.status==='active');
    page('Describe the public work',`<form data-task="compose" autocomplete="off">
      <div class="ic-columns"><div>${privateTerms()}
        <h3>Check the holder key</h3>
        <p>Ask the freelancer to confirm this full key and demonstrate control through your original job channel.</p>
        ${key(contact.publicKey)}
        ${field('compare','Paste the key from that trusted channel',100)}
      </div><div>
        <h3>Public record</h3>
        <p>Use wording the freelancer can share. Omit fees, payment memos, addresses and confidential details.</p>
        ${field('title','Public project title',140,draft?.title)}
        ${field('work','Work accepted',240,draft?.work)}
        ${field('period','Work period',80,draft?.period)}
        ${prior.length?`<label>Commission<select name="sameAs"><option value="">Separate commission</option>${prior.map(({record:{payload:p}})=>
          `<option value="${escape(p.issuance)}" ${draft?.sameAs===p.issuance?'selected':''}>Milestone of ${escape(p.title)} · ${escape(p.period)} · ${escape(p.issuance.slice(-6))}</option>`).join('')}</select></label>
          <small>Group milestones of the same job so they count as one commission.</small>`:''}
        <div class="ic-actions">${submit('Review confirmation')}${button('begin','Change files')}${button('desk','Cancel')}</div>
      </div></div></form>`);
  }
  function review() {
    const prior = draft.sameAs && findRecord(draft.sameAs);
    page('Review before signing',`<form data-task="sign">
      <div class="ic-columns">${privateTerms()}<section>
        <h3>Public acceptance</h3>
        <p><strong>${escape(draft.title)}</strong></p><p>${escape(draft.work)} · ${escape(draft.period)}</p>
        <p>${WORK_STATEMENT}</p>
        <p>${prior?'Milestone of '+escape(prior.payload.title):'Separate commission'}</p>
        <p>Holder key ${key(contact.publicKey)}</p>
        <p>Includes your client name and ID, key version, dates, signature and record identifiers. These can link jobs. Recipients can keep copies.</p>
      </section></div>
      ${check('I independently verified that the freelancer controls this holder key.')}
      ${check('I accepted this work.')}
      <label class="ic-check"><input type="checkbox" name="paid"><span>Optional. I checked the matching testnet payment in Zingo. Sign “${PAID_STATEMENT}” instead.</span></label>
      ${check('The public text is safe to share and omits private terms.')}
      <div class="ic-actions">${submit('Sign acceptance')}${button('compose','Edit public text')}${button('desk','Cancel')}</div>
    </form>`);
  }
  function findRecord(id) {
    return vault.records.find(item=>item.status==='active' && item.record.payload.issuance===id)?.record;
  }
  function withdrawal(id) {
    const p=findRecord(id).payload;
    page('Revoke this record?',`<form class="ic-narrow" data-task="revoke" data-id="${escape(id)}">
      <h3>${escape(p.title)}</h3><p>${escape(p.work)} · ${escape(p.period)}</p>
      <p>Holder key ${key(p.holder)}</p><p>Record ID ${key(p.issuance)}</p>
      <p>Revocation is permanent. Send the updated status to reviewers yourself. Previous copies remain with their recipients, who may still have an older status file.</p>
      ${check('I understand this withdrawal cannot be undone.')}
      <div class="ic-actions">${submit('Revoke permanently')}${button('desk','Cancel')}</div></form>`);
  }
  function error(message) {
    if (disposed) return;
    const box = host.querySelector('[role=alert]');
    box.textContent=message;
    box.focus();
  }
  // Only fixed UI messages reach the page. Imported values and errors may be private.
  async function run(task) {
    if (busy || disposed) return;
    busy=true;
    const controls = [...host.querySelectorAll('button,input,select')].filter(c=>!c.disabled);
    controls.forEach(c=>{c.disabled=true;});
    host.setAttribute('aria-busy','true');
    host.querySelector('[role=alert]').textContent='';
    try { await task(); }
    catch {
      if (dirty && !disposed && vault) desk('Save your updated vault before continuing. If status is missing, refresh it after saving.');
      error('Could not complete the operation. Check the selected vault and files, then try again.');
    } finally {
      if (disposed) forget();
      busy=false;
      controls.forEach(c=>{c.disabled=false;});
      host.removeAttribute('aria-busy');
    }
  }
  async function submitForm(form, data) {
    const read = name => String(data.get(name) || '').trim();
    const task = form.dataset.task;
    if (task==='create' || task==='open') {
      const pass = data.get('secret');
      if ([...pass].length<16 || new TextEncoder().encode(pass).length>512)
        return error('Use at least 16 characters and no more than 512 UTF-8 bytes.');
      let next;
      if (task==='create') {
        if (!read('label') || !/^[a-zA-Z0-9_-]{1,80}$/.test(read('issuer'))) return error('Check the public name and issuer ID.');
        if (data.get('repeat')!==pass) return error('The passphrases do not match.');
        next=await createIssuer({issuer:read('issuer'),label:read('label')});
      } else {
        try { next=await unlockVault(await parseFile(data.get('vault'),'vault'),pass); }
        catch { return error('Unable to unlock this file. Check the encrypted vault and its passphrase.'); }
      }
      if (disposed || next.role!=='issuer') {
        next.lock();
        return error('Use a client vault for this task.');
      }
      vault=next;
      secret=pass;
      dirty=task==='create';
      form.reset();
      return desk();
    }
    if (task==='import') {
      try { accepted=await parseFile(data.get('accepted'),'accepted'); }
      catch { return error('Use the original six-field testnet acceptance exported from your workroom.'); }
      try { contact=await parseFile(data.get('contact'),'contact'); }
      catch { return error('Choose a valid freelancer contact file for this issuer.'); }
      if (disposed) return;
      const [pin]=vault.pins();
      if (contact.issuer!==vault.issuer || [pin.publicKey,pin.statusKey].includes(contact.publicKey))
        return error('Ask for a separate freelancer key created for this client ID.');
      draft=null;
      return compose();
    }
    if (task==='compose') {
      if (read('compare')!==contact.publicKey) return error('The holder keys differ. Check the full key with the freelancer before proceeding.');
      const fields=['title','work','period'].map(read);
      if (fields.some(v=>!v)) return error('Enter a project title, work description and period.');
      const fee = amount(accepted.amountZat).replace(/0+$/,"").replace(/\.$/,"");
      const includesFee = value => [...value.matchAll(/\d+(?:[.,]\d+)?/g)].some(([n])=>{
        const number = n.replace(",",".");
        return number === accepted.amountZat || Number(number) === Number(fee);
      });
      if (fields.some(v=>/WP1:/i.test(v) || includesFee(v)))
        return error('Keep payment amounts and memos out of public fields.');
      const [title,work,period]=fields;
      draft={title,work,period};
      if (read('sameAs')) draft.sameAs=read('sameAs');
      return review();
    }
    if (task==='sign') {
      try { recent=await vault.issue({accepted,contact,...draft,confirmed:true,paid:data.get('paid')==='on'}); }
      catch { return error('Signing failed. Check public wording, contact and payment reference. A withdrawn record or a reference used with different terms cannot be signed again.'); }
      dirty=true;
      status=null;
      status=await vault.snapshot();
      return desk('Acceptance signed. Save your updated vault before distributing the public files.');
    }
    if (task==='revoke') {
      status=await vault.revoke(form.dataset.id,true);
      recent=null;
      dirty=true;
      return desk('Record revoked. Save the vault, then distribute the new status file.');
    }
  }
  async function click(target) {
    const {ic:action,id}=target.dataset;
    switch (action) {
      case 'open': return start();
      case 'create': return start(true);
      case 'desk': return desk();
      case 'begin': return begin();
      case 'compose': return compose();
      case 'withdraw': return withdrawal(id);
      case 'lock':
        if (dirty) {
          page("Discard this vault update?", `<p>The latest changes exist only in this tab. Locking without saving can lose your signing keys or record history.</p>
            <div class="ic-actions">${button("desk","Keep editing","primary")}${button("discard","Discard and lock","secondary")}</div>`);
          host.querySelector('button[data-ic="lock"]')?.remove();
          return;
        }
        forget();
        return start();
      case 'discard':
        forget();
        return start();
      case 'backup': {
        const sealed=await vault.seal(secret);
        if (disposed) return;
        download(vault.issuer+'-private-vault-'+vault.revision,sealed);
        const savedArea=host.querySelector('[data-saved]');
        savedArea.innerHTML=dirty?
          button('saved','I saved this copy','secondary'):'Download requested. Check your files.';
        savedArea.querySelector('button')?.focus();
        return;
      }
      case 'saved':
        dirty=false;
        return desk('Use this latest vault next time.');
      case 'pins': return download(vault.issuer+'-pins',vault.pins());
      case 'record': return download(vault.issuer+'-acceptance-'+id,findRecord(id));
      case 'status': return download(vault.issuer+'-status-'+vault.revision,status);
      case 'refresh':
        status=await vault.snapshot();
        dirty=true;
        return desk('Status refreshed. Save your updated vault.');
    }
  }
  host.addEventListener('submit',event=>{
    event.preventDefault();
    const form=event.target;
    const data=new FormData(form);
    run(()=>submitForm(form,data));
  });
  host.addEventListener('click',event=>{
    const target=event.target.closest('button[data-ic]');
    if (!target || target.disabled) return;

    run(()=>click(target));
  });
  start();
  return dispose;
}
