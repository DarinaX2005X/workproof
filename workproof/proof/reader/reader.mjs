import { createRequest, verifyPresentation, parseJSON, validatePins, validateStatuses, validatePacket } from "../core.mjs";
import { createExample } from "./exchange.mjs";

const $ = id => document.getElementById(id);
const json = v => JSON.stringify(v, null, 2);
const date = ms => new Date(ms).toISOString().replace("T", " ").slice(0,19) + " UTC";
const storage = "workproof.reader.testnet.v1";
let sample, sampleState, request, pins, busy = false;
function add(parent, tag, text, cls = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  parent.append(el);
  return el;
}
function details(parent, title, value) {
  const box = add(parent, "details", "");
  add(box, "summary", title);
  add(box, "pre", json(value));
}
function save(name, value) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([json(value)], {type:"application/json"}));
  link.download = name + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
function clearResult() {
  for (const id of ["results","downloads"]) {
    $(id).replaceChildren();
    $(id).hidden = true;
  }
  $("error").textContent = "";
}
function run(fn) {
  return async () => {
    if (busy) return;
    busy = true;
    clearResult();
    document.querySelectorAll("button,input,select").forEach(el => el.disabled = true);
    try { await fn(); }
    catch (err) {
      $("error").textContent = err.message || "Could not check this selection.";
      $("error").scrollIntoView({block:"nearest"});
    } finally {
      busy = false;
      document.querySelectorAll("button,input,select").forEach(el => el.disabled = false);
    }
  };
}
function dropPins() {
  pins = [];
  $("consent").checked = false;
  $("trusted").hidden = true;
  $("keys").textContent = "";
}
async function read(id, validate, array = false) {
  const file = $(id).files[0];
  if (!file) {
    if (array) return [];
    throw new Error("Choose the freelancer’s presentation first.");
  }
  const limit = id === "statuses" ? 2 * 1024 * 1024 : 256 * 1024;
  if (file.size > limit) throw new Error(id === "statuses" ?
    "Choose a signed status file up to 2 MiB." : "Choose a JSON file up to 256 KiB.");
  try {
    const raw = parseJSON(new Uint8Array(await file.arrayBuffer()), limit);
    const value = array && !Array.isArray(raw) ? [raw] : raw;
    validate(value);
    return value;
  } catch {
    throw new Error("Invalid " + ({packet:"presentation",pins:"issuer key file",statuses:"status file"})[id] +
      ". Check the file type or ask for an unmodified export.");
  }
}
function selected() {
  return Array.from($("choices").querySelectorAll("input:checked"), el => Number(el.value));
}
function preview() {
  const indexes = selected();
  $("preview").textContent = json(sample.records.filter((_,i) => indexes.includes(i)));
}
function updateRequest() {
  $("pending").hidden = !request;
  $("request").textContent = request ? json(request) : "";
  $("deadline").textContent = request ?
    "For " + request.audience + " until " + date(request.expiresAt) + ". " +
    (sample ? "The sample holder can answer here." : "Send the request file to the freelancer. Keep this tab open and check the returned presentation here.") : "";
  $("create").textContent = request ? "Replace request" : "Create request";
}
function freshRequest() {
  const audience = $("audience").value.trim();
  if (!audience) throw new Error("Enter the name the freelancer should see.");
  request = createRequest(audience);
  updateRequest();
}
async function reset(demo) {
  const next = demo ? await createExample() : null;
  sample = next;
  sampleState = {};
  request = null;
  dropPins();
  for (const id of ["packet","pins","statuses"]) $(id).value = "";
  $("files").setAttribute("aria-pressed", String(!demo));
  $("demo").setAttribute("aria-pressed", String(demo));
  $("sample").hidden = !demo;
  $("real").hidden = demo;
  $("check").textContent = demo ? "Sign and check selection" : "Check presentation";
  $("guide").textContent = demo ?
    "A fresh challenge binds the selected records to this buyer. Each new example check can generate one here." :
    "A copied presentation can show client approvals. To check who controls the holder keys, first create a single-use request.";
  $("clear").textContent = demo ? "New example" : "Clear files";
  $("audience").value = demo ? "Kite Studio" : "";
  $("choices").replaceChildren();
  $("preview").textContent = "";
  $("mode").value = "current";
  $("revoked").hidden = true;
  if (demo) {
    sample.records.forEach(({payload:r}, i) => {
      const label = add($("choices"),"label","","choice");
      const input = add(label,"input","");
      input.type = "checkbox";
      input.value = String(i);
      input.checked = i < 2;
      const title = add(label,"span",r.title + " · " + r.work);
      add(title,"small",r.period + (i === 2 ? " · Same commission as the station poster" : ""));
    });
    preview();
    freshRequest();
  } else updateRequest();
}

async function verify({packet,pins,statuses}) {
  const check = state => verifyPresentation(packet, {pins,statuses,request,state});
  if (sample) {
    const result = await check(sampleState);
    sampleState = result.state;
    return result;
  }
  if (!navigator.locks) throw new Error("Open this reader on localhost in a browser with Web Locks support.");
  return navigator.locks.request(storage, async () => {
    let state;
    try { state = JSON.parse(localStorage.getItem(storage) || "{}"); }
    catch { throw new Error("Cannot read local verification history. Check browser storage permissions."); }
    const result = await check(state);
    try { localStorage.setItem(storage,JSON.stringify(result.state)); }
    catch { throw new Error("Could not save the replay and status history. Check browser storage permissions."); }
    return result;
  });
}

const statuses = {
  active:"Current approval", "unknown-issuer":"Issuer unknown · obtain trusted keys independently",
  "invalid-signature":"Invalid signature · the claim may have changed",
  expired:"Approval expired", "unknown-status":"Status unknown · no usable signed status",
  stale:"Signed, but nothing recent says it still stands. Ask for a newer status file", revoked:"Revoked · ask for different work",
  superseded:"Replaced · request the new record", duplicate:"Duplicate · counted once",
  conflict:"Conflicting records · ask the client to resolve them",
  rollback:"Older or conflicting status · request an updated snapshot",
  future:"Future date · check your clock and request current evidence",
  "issuer-mismatch":"Issuer details differ from the trusted key record"
};
const reasons = {
  "not-requested":"No outstanding request.", "wrong-request":"This response does not match the local request.",
  expired:"The request expired.", replay:"This response was already used.",
  "invalid-response":"The holder response is missing or does not match this selection."
};
function display(result, bundle, challenge) {
  const {findings,repeats,control,reason,valid} = result;
  const root = $("results");
  root.hidden = false;
  const example = sample || findings.some(f => f.record.issuer === "sample-alpine");
  add(root,"h2",!control ? "Holder control unconfirmed" : repeats.length ? "Repeat work confirmed" :
    valid ? "Repeat work unconfirmed" : "No current approvals");
  if (example) add(root,"p","Fictional example · locally generated keys and claims","sample-label");
  if (!control) {
    const missing = reason !== "not-requested" ? null : challenge ? "The presentation has no holder response." :
      bundle.packet.request ? "There is no matching unused request in this tab." : "No outstanding request.";
    add(root,"p",(missing || reasons[reason] || "No matching holder response.") +
      " Ask for a fresh response. You can still inspect individual approvals.","warn");
  } else {
    add(root,"p","All holder keys answered the request for " + challenge.audience +
      " for this selection. Checked " + date(Date.now()) + ".");
    for (const r of repeats) add(root,"p",r.label + " confirms " + r.engagements + " separate commissions for the same holder key.");
    if (!repeats.length && valid) add(root,"p","Two distinct commissions must share a recognized issuer and holder key. Multiple milestones count once.");
  }
  add(root,"p","These are the clients’ own statements. This check cannot establish payment, identity or quality.");
  for (const f of findings) {
    const r = f.record;
    const row = add(root,"article","");
    add(row,"h3",r.title);
    add(row,"p",r.label + " · " + r.work + " · " + r.period);
    add(row,"strong",statuses[f.status] || "Unconfirmed · " + f.status, f.valid ? "" : "warn");
    if (f.asOf) add(row,"p","Not withdrawn as of " + date(f.asOf) + ". Load a newer status file to check again.");
    if (f.valid) {
      const pin = bundle.pins.find(p => p.issuer === r.issuer && p.keyVersion === r.keyVersion);
      add(row,"p","Client statement · “" + r.statement + "”");
      add(row,"p","Issuer key v" + r.keyVersion + " · " + pin.source);
    }
    if (r.name) add(row,"p",r.name + " is a historical label. Current ownership is unchecked. Confirm any contact independently.");
    details(row,"Claim fields",r);
  }
  details(root,"Exact presentation and signatures", bundle.packet);
  details(root,"Status records supplied", bundle.statuses);
  details(root,"Issuer keys used", bundle.pins);
  root.focus();
}

async function check() {
  let bundle;
  if (sample) {
    if (!request || request.expiresAt <= Date.now()) freshRequest();
    const mode = $("mode").value;
    bundle = await sample.respond(request,selected(),mode);
    if (mode === "revoked") $("revoked").hidden = false;
  } else {
    if ($("pins").files.length && !pins.length) throw new Error("Choose a valid key file or clear the files.");
    if (pins.length && !$("consent").checked) throw new Error("Confirm your independent issuer keys before checking.");
    bundle = {packet:await read("packet",validatePacket), pins, statuses:await read("statuses",validateStatuses,true)};
  }
  const challenge = request;
  const result = await verify(bundle);
  if (result.control) {
    request = null;
    updateRequest();
  }
  display(result,bundle,challenge);
  if (sample) {
    const box = $("downloads");
    box.hidden = false;
    add(box,"p","Download fictional examples only. These keys cannot establish a real issuer.");
    for (const [name,data] of Object.entries(bundle)) {
      add(box,"button","Save " + name,"secondary").onclick = () => save("sample-"+name,data);
    }
  }
}

$("files").onclick = () => { if (sample) return run(() => reset(false))(); };
$("demo").onclick = () => { if (!sample) return run(() => reset(true))(); };
$("clear").onclick = run(() => reset(Boolean(sample)));
$("create").onclick = run(freshRequest);
$("audience").oninput = () => { request = null; updateRequest(); clearResult(); };
$("download").onclick = () => { if(request) save("workproof-request",request); };
$("check").onclick = run(check);
$("pins").onchange = run(async () => {
  dropPins();
  pins = await read("pins",validatePins,true);
  $("keys").textContent = json(pins);
  $("trusted").hidden = !pins.length;
});
$("choices").onchange = () => { clearResult(); preview(); };
for (const id of ["mode","packet","statuses","consent"]) $(id).onchange = clearResult;
if (globalThis.crypto?.subtle) {
  await reset(false);
  $("boot").hidden = true;
  $("app").hidden = false;
} else $("boot").textContent = "Use a secure browser context on localhost with Web Crypto enabled.";
