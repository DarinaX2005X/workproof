import { createHolder, unlockVault, parseFile, presentTogether } from "./vault.mjs";

const escape = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const fields = data => `<pre dir="ltr">${escape(JSON.stringify(data,null,2))}</pre>`;
const details = (label, data) => `<details><summary>${label}</summary>${fields(data)}</details>`;
const file = (name, label) => `<label>${label}<input type="file" name="${name}" accept=".json,application/json" required></label>`;
const button = (action,label,style="plain") => `<button type="button" class="${style}" data-action="${action}">${label}</button>`;
const submit = label => `<button type="submit" class="primary">${label}</button>`;
const time = ms => new Date(ms).toISOString().slice(0,19).replace("T"," ") + " UTC";
const password = fresh => `<label>Vault passphrase<input type="password" autocomplete="${fresh ? "new-password" : "current-password"}" name="password" minlength="16" required></label>
  ${fresh ? '<label>Repeat passphrase<input type="password" name="again" autocomplete="new-password" minlength="16" required></label>' : ""}`;
const pinWarning = "Compare the complete issuer and status keys with the client through a channel you already trust.";
const saveWarning = "Use a unique passphrase of at least 16 characters. Keep it separate from your vault. There is no recovery.";
const statuses = {active:"Current",revoked:"Revoked",stale:"Signed, but too old to count. Ask the client for a newer status file",superseded:"Replaced",
  "unknown-status":"Status unknown",expired:"Approval expired",rollback:"Older status",duplicate:"Duplicate",conflict:"Conflicting records"};
function download(name, value) {
  const a = document.createElement("a");
  a.download = name + ".json";
  a.href = URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function work(entry, index) {
  const claim = entry.record.payload;
  const active = entry.status === "active";
  const text = `<span><strong dir="auto">${escape(claim.title)}</strong>
    <span class="hd-meta">${escape(claim.work)} · ${escape(claim.period)}</span>
    <span class="hd-meta${active ? "" : " hd-warn"}">${escape(statuses[entry.status] || entry.status)}${entry.asOf ? " as of " + time(entry.asOf) : ""}</span></span>`;
  return `<div class="hd-item">${index === undefined ? text :
    `<label class="hd-pick"><input type="checkbox" name="chosen" value="${index}" ${active ? "" : "disabled"}>${text}</label>`}
    ${details("Signed fields", entry.record)}</div>`;
}

export function mount(root) {
  const open = [], controller = new AbortController();
  const options = {signal:controller.signal};
  const dirty = () => open.some(item => item.dirty);
  let current, screen = "start", pending, request, rows = [], selection, busy = false;
  const disposed = () => controller.signal.aborted;
  const active = () => current.vault;
  const cancel = () => button("home","Cancel");
  const save = () => button("save","Save encrypted copy",current.dirty ? "primary" : "secondary");
  const home = () => {
    const vault = active();
    return `<div class="hd-head">
      <div><h2>${escape(vault.label)}</h2><p>Issuer ID · ${escape(vault.issuer)}</p></div>
      <div class="hd-actions">${save()}${button("lock","Lock vault")}</div></div>
      ${current.dirty ? '<p class="hd-warn">Changes are in this tab only. Save a new encrypted copy before leaving.</p>' : ""}
      <div class="hd-columns">
        <section>
          <h3>Client confirmations</h3>
          <p>Each one is the client’s own statement. Receipts stay in your wallet.</p>
          ${vault.records.length ? vault.records.map(entry => work(entry)).join("") :
            "<p>Give this client your public contact first. Once they sign, collect their confirmation here.</p>"}
          <div class="hd-actions">${button("add","Add confirmation",current.dirty ? "secondary" : "primary")}
            ${vault.records.length ? button("refresh","Refresh status") : ""}</div>
        </section>
        <section class="hd-paper">
          <h3>Public contact</h3>
          <p>Reuse this contact only with this client. Compare the full key through your original job channel.</p>
          ${details("Contact fields",vault.contact())}
          ${button("contact","Download contact","secondary")}
          <p>Never share the encrypted vault or its passphrase.</p>
        </section>
      </div>`;
  };
  function page() {
    switch (screen) {
      case "start": return `<div class="hd-welcome"><section><h2>Collect your confirmations</h2>
        <p>Keep one encrypted file per client. Open it again for repeat work. You can share selected records across several open vaults.</p>
        <div class="hd-actions">${button("new","Create vault","primary")}${button("open","Open vault","secondary")}</div>
        <p>Never enter your wallet recovery phrase or spending key.</p></section><aside><h3>What to ask your client for</h3><ul><li>Their issuer ID, so you can create a contact key just for them.</li><li>A signed confirmation and a recent status file after payment.</li><li>Both public keys, verified through a channel you already trust.</li></ul></aside></div>`;
      case "new": return `<h2>Create vault</h2>
        <p>Ask the client for their issuer ID. Keep the exact spelling and capitalization. ${saveWarning}</p>
        <form data-task="new"><label>Issuer ID<input type="text" name="issuer" maxlength="80" autocapitalize="none" spellcheck="false" required></label>
        ${password(true)}<div class="hd-actions">${submit("Create and download vault")}${cancel()}</div></form>`;
      case "open": return `<h2>Open vault</h2><p>Use your latest encrypted copy. Older versions may omit withdrawals or recent work.</p>
        <form data-task="open">${file("vault","Encrypted holder vault")}${password(false)}
        <div class="hd-actions">${submit("Unlock vault")}${cancel()}</div></form>`;
      case "home": return home();
      case "save": return `<h2>Save encrypted copy</h2><p>Protect the new copy for ${escape(active().label)}. Older copies keep their original passphrases. ${saveWarning}</p>
        <form data-task="save">${password(true)}<div class="hd-actions">${submit("Download encrypted vault")}${cancel()}</div></form>`;
      case "lock": return `<h2>Unsaved changes</h2><p>Locking now discards changes to ${escape(active().label)} since the last download.</p>
        <div class="hd-actions">${save()}${button("discard","Discard and lock")}${cancel()}</div>`;
      case "add": case "refresh": return `<h2>${screen==="add"?"Add confirmation":"Refresh status"}</h2>
        <p>For ${escape(active().label)}. Obtain current signed status records and trusted keys directly from this client.</p>
        <form data-task="${screen}">${screen==="add" ? file("record","Signed confirmation") : ""}
        ${file("pins","Independently obtained issuer keys")}${file("statuses","Signed status records")}
        <div class="hd-actions">${submit("Review files")}${cancel()}</div></form>`;
      case "confirm": return `<h2>Check issuer keys</h2><p>${pinWarning}</p>
        ${fields(pending.pins)}
        ${pending.record ? `<h3>Claim awaiting verification</h3>${fields(pending.record)}` : ""}
        ${details("Signed status records",pending.statuses)}
        <form data-task="confirm"><label class="hd-pick"><input type="checkbox" required>I independently confirmed these keys for ${escape(active().issuer)}.</label>
        <div class="hd-actions">${submit(pending.record ? "Verify and collect" : "Check status")}${cancel()}</div></form>`;
      case "request": return `<h2>Share selected work</h2>
        <p>Ask the buyer for a fresh request from their independent reader. The buyer needs separate trusted keys and recent signed status records from each client.</p>
        <form data-task="request">${file("request","Buyer request")}
        <div class="hd-actions">${submit("Load buyer request")}${cancel()}</div></form>`;
      case "choose": return `<h2>Choose work for <bdi>${escape(request.audience)}</bdi></h2>
        <p>Request expires ${time(request.expiresAt)}. Confirm the buyer separately. Anyone can type a name.</p>
        ${details("Request fields",request)}
        <form data-task="choose">
        ${open.map(({vault}) => `<fieldset><legend>${escape(vault.label)} · ${escape(vault.issuer)}</legend>
          ${rows.map(({entry,owner},i)=>owner===vault?work(entry,i):"").join("") || "<p>No confirmations.</p>"}</fieldset>`).join("")}
        <p>Only current approvals are selectable. Refresh an old or unknown status before sharing.</p>
        <div class="hd-actions">${submit("Review selection")}${button("request","New request")}${cancel()}</div></form>`;
      case "preview": return `<h2>Share with <bdi>${escape(request.audience)}</bdi>?</h2>
        <p>The presentation contains this request, the records below and a signature from each selected holder key. It includes no other jobs, wallet details or private keys.</p>
        ${details("Buyer request",request)}
        ${selection.map(({entry})=>`<section class="hd-preview"><h3>${escape(entry.record.payload.label)} · ${escape(entry.record.payload.title)}</h3>${fields(entry.record)}</section>`).join("")}
        <p>The buyer can copy these records. Repeated keys and project details can link applications.</p>
        <form data-task="share"><label class="hd-pick"><input type="checkbox" required>I confirmed the buyer independently and agree to disclose these records.</label>
        <div class="hd-actions">${submit("Sign and download")}${button("edit","Change selection")}${cancel()}</div></form>`;
    }
  }
  function render(next, message="") {
    screen = next;
    if (next !== "confirm") pending = null;
    if (!["choose","preview"].includes(next)) { request = null; rows = []; selection = null; }
    root.innerHTML = `<div class="hd">
      ${open.length && screen==="home" ? `<div class="hd-tools">
        <label>Open vaults<select data-vault>${open.map((v,i)=>`<option value="${i}" ${v===current?"selected":""}>${escape(v.vault.label)}${v.dirty ? " · Unsaved":""}</option>`).join("")}</select></label>
        ${button("open","Open another vault")}${button("new","Create vault")}
        ${button("request","Share selected work","secondary")}</div>` : ""}
      <div class="hd-notice" role="status">${escape(message)}</div>
      ${page()}<p role="alert"></p></div>`;
    if (screen==="choose" && selection) {
      for (const field of root.querySelectorAll('[name="chosen"]'))
        field.checked = selection.includes(rows[Number(field.value)]);
    }
    root.focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  function back(message) {
    render(current ? "home":"start",message);
  }
  function lock() {
    current.vault.lock();
    open.splice(open.indexOf(current),1);
    current = open[0];
    back("Vault locked.");
  }
  function assertFresh() {
    if (request.createdAt > Date.now() || request.expiresAt <= Date.now())
      throw new Error("This request is outside its validity period. Ask for a new request.");
  }
  function saveVault(item, encrypted) {
    download("private-"+item.vault.issuer+"-"+Date.now(), encrypted);
    item.dirty = false;
  }
  async function task(form) {
    const action = form.dataset.task;
    const field = key => form.elements.namedItem(key);
    const read = key => parseFile(field(key).files[0],key);
    if (["new","open","save"].includes(action)) {
      const pass = field("password").value;
      if (action !== "open" && pass !== field("again").value) throw new Error("The passphrases differ.");
      if (action === "save") {
        const item = current;
        const encrypted = await item.vault.seal(pass);
        if (disposed()) return;
        saveVault(item, encrypted);
        return back("Vault download requested. Check that the new file is saved before closing.");
      }
      const vault = action==="new" ? await createHolder({issuer:field("issuer").value.trim()}) :
        await unlockVault(await read("vault"),pass);
      try {
        if (disposed()) return;
        if (vault.role !== "holder") throw new Error("Choose a holder vault.");
        if (open.some(item=>item.vault.issuer===vault.issuer)) throw new Error("This issuer already has an open vault. Lock it first.");
        const item = {vault, dirty:action==="new"};
        if (item.dirty) {
          const encrypted = await vault.seal(pass);
          if (disposed()) return;
          saveVault(item,encrypted);
        }
        open.push(item);
        current = item;
        return back(action==="new" ? "Vault download requested. Confirm the file is saved before sending your contact." : "Vault unlocked.");
      } finally {
        if (!open.some(item=>item.vault===vault)) vault.lock();
      }
    }
    if (action==="add" || action==="refresh") {
      const [pins,statuses,record] = await Promise.all([read("pins"),read("statuses"),action==="add" ? read("record") : null]);
      if (disposed()) return;
      pending = {pins,statuses,record};
      return render("confirm");
    }
    if (action==="confirm") {
      const {record,pins,statuses} = pending;
      const item = current;
      const args = {pins,statuses,confirmed:true};
      item.dirty = true;
      try {
        const outcome = record ? await item.vault.collect({...args,record}) : await item.vault.refresh(args);
        if (disposed()) return;
        return back(!record ? "Status checked." : outcome==="duplicate" ? "Already collected. No duplicate added." : "Confirmation collected.");
      } catch (err) {
        if (!disposed()) back("Check failed. Save the updated status history if a withdrawal was received.");
        throw err;
      }
    }
    if (action==="request") {
      const value = await read("request");
      if (disposed()) return;
      request = value;
      assertFresh();
      rows = open.flatMap(({vault})=>vault.records.map(entry=>({owner:vault,entry})));
      selection = null;
      return render("choose");
    }
    if (action==="choose") {
      assertFresh();
      selection = Array.from(form.querySelectorAll('[name="chosen"]:checked'),input=>rows[Number(input.value)]);
      if (!selection.length) throw new Error("Choose at least one current confirmation.");
      if (selection.length>32) throw new Error("Choose up to 32 confirmations.");
      return render("preview");
    }
    if (action==="share") {
      assertFresh();
      const selections = open.map(({vault})=>({vault,issuances:selection.filter(r=>r.owner===vault)
        .map(r=>r.entry.record.payload.issuance)})).filter(v=>v.issuances.length);
      const packet = await presentTogether({selections,request,audience:request.audience,confirmed:true});
      if (disposed()) return;
      assertFresh();
      download("presentation",packet);
      return back("Presentation download requested. Give only presentation.json to the buyer through your agreed channel.");
    }
  }
  function warn(text) {
    const notice = root.querySelector("[role=alert]");
    notice.textContent = text;
    notice.scrollIntoView({block:"nearest"});
  }
  root.addEventListener("submit", async event=>{
    event.preventDefault();
    if (busy) return;
    busy = true;
    const form = event.target;
    root.querySelector("[role=alert]").textContent = "";
    const controls = Array.from(root.querySelectorAll("button, input, select")).filter(control=>!control.disabled);
    controls.forEach(control=>control.disabled=true);
    try { await task(form); }
    catch (err) { if (!disposed()) warn(err.message || "The file could not be processed."); }
    finally {
      busy = false;
      controls.forEach(control=>control.disabled=false);
      form.querySelectorAll('[type="password"]').forEach(input=>input.value="");
    }
  },options);
  root.addEventListener("change", event=>{
    if (busy || !event.target.matches("[data-vault]")) return;
    current = open[Number(event.target.value)];
    back();
  },options);
  root.addEventListener("click", event=>{
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (busy || !action) return;
    switch (action) {
      case "home": return back();
      case "edit": return render("choose");
      case "contact": return download("contact",active().contact());
      case "discard": return lock();
      case "lock": return current.dirty ? render("lock") : lock();
      default: return render(action);
    }
  },options);
  function dispose() {
    controller.abort();
    open.splice(0).forEach(item=>item.vault.lock());
    current = pending = request = selection = null;
    rows = [];
    root.replaceChildren();
  }
  dispose.dirty = ()=>dirty() || busy;
  render("start");
  return dispose;
}
