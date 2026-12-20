import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { register, serve } from "../../public/workproof-records.cjs";

const host = "workproof://records";
const start = host + "/proof/studio/";
const reader = host + "/proof/reader/";

test("manifest serves the packaged offline graph with a restrictive policy", async () => {
  const files = [
    "/proof/studio/", "/proof/reader/", "/proof/core.mjs", "/style.css", "/controls.css", "/art/mark.svg",
    ...["DMSans","commissioner-latin","commissioner-latin-ext","commissioner-cyrillic","commissioner-cyrillic-ext","commissioner-greek"].map(f => "/fonts/" + f + ".woff2"),
    ...["index.html","reader.mjs","reader.css","exchange.mjs"].map(f => "/proof/reader/" + f),
    ...["index.html","studio.mjs","studio.css","issuer.mjs","issuer.css","holder.mjs","holder.css","vault.mjs"]
      .map(f => "/proof/studio/" + f)
  ];
  for (const path of files) {
    const res = await serve({url:host+path,method:"GET"});
    assert.equal(res.status,200,path);
    assert.ok((await res.arrayBuffer()).byteLength > 0);
    const csp = res.headers.get("content-security-policy");
    assert.match(csp,/connect-src 'none'/);
    assert.doesNotMatch(csp,/unsafe/);
    if (path.endsWith(".mjs")) assert.match(res.headers.get("content-type"),/javascript/);
  }
  for (const url of [host+"/",host+"/proof/core.test.mjs",start+"../../server/main.mjs",
    start+"%2e%2e/core.mjs",start+"?file=wallet",host+"/app.js","file:///etc/hosts",
    "https://records/proof/studio/","workproof://records@other/proof/studio/"]) {
    assert.equal((await serve({url,method:"GET"})).status,404);
  }
  assert.equal((await serve({url:start,method:"POST"})).status,404);
});

function harness() {
  const wallet = new EventEmitter();
  wallet.isDestroyed = () => false;
  wallet.webContents = {mainFrame:{}};
  wallet.close = () => { wallet.closed = true; };
  const event = {sender:wallet.webContents,senderFrame:wallet.webContents.mainFrame};
  const store = new EventEmitter();
  store.protocol = {
    handle(scheme,fn) { assert.equal(scheme,"workproof"); assert.equal(fn,serve); },
    unhandle() { store.removed = true; },
  };
  store.webRequest = { onBeforeRequest(fn) { store.request = fn; } };
  store.setPermissionCheckHandler = fn => { store.check = fn; };
  store.setPermissionRequestHandler = fn => { store.permission = fn; };
  const state = {wallet,event,store,windows:[],discard:0};
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new EventEmitter();
      this.webContents.isDestroyed = () => this.isDestroyed();
      this.webContents.setWindowOpenHandler = fn => { this.popup = fn; };
      this.webContents.getURL = () => this.url;
      state.windows.push(this);
    }
    isDestroyed() { return !!this.destroyed; }
    isMinimized() { return false; }
    destroy() { this.destroyed = true; this.emit("closed"); }
    close() {
      if (!this.dirty || prevented(this.webContents,"will-prevent-unload")) this.destroy();
    }
    setMenu() {}
    show() {}
    focus() { this.focused = true; }
    async loadURL(url) { this.url = url; }
  }
  state.defer = register({
    BrowserWindow,
    dialog:{showMessageBoxSync:() => state.discard},
    ipcMain:{handle(name, fn) { assert.equal(name,"workproof:records"); state.invoke = fn; }},
    protocol:{registerSchemesAsPrivileged([entry]) {
      assert.equal(entry.scheme,"workproof");
      assert.equal(entry.privileges.standard,true);
      assert.equal(entry.privileges.secure,true);
      assert.ok(!entry.privileges.bypassCSP);
    }},
    session:{fromPartition(partition,options) {
      assert.ok(!partition.startsWith("persist:"));
      assert.equal(options.cache,false);
      return store;
    }}
  }, () => wallet);
  return state;
}
function prevented(target, name, args = {}, ...rest) {
  let blocked = false;
  target.emit(name,{...args,preventDefault() { blocked = true; }},...rest);
  return blocked;
}

test("only the wallet's top frame can open a single sandboxed testnet window", async () => {
  const {invoke,event,windows,store} = harness();
  for (const args of [[],["main"],["test","file:///"]]) assert.equal(await invoke(event,...args),false);
  assert.equal(await invoke({...event,sender:{}}, "test"),false);
  assert.equal(await invoke({...event,senderFrame:{}}, "test"),false);
  assert.equal(windows.length,0);
  assert.ok(await invoke(event,"test"));
  assert.ok(await invoke(event,"test"));
  assert.equal(windows.length,1);
  const [win] = windows;
  const prefs = win.options.webPreferences;
  assert.ok(prefs.sandbox && prefs.contextIsolation && prefs.webSecurity);
  assert.ok(!prefs.nodeIntegration && !prefs.preload && !prefs.webviewTag && !prefs.devTools);
  assert.equal(prefs.session,store);
  assert.equal(win.url,start);
  assert.equal(win.popup().action,"deny");
  assert.equal(store.check(),false);
  store.permission(null,"camera",value => assert.equal(value,false));
  for (const url of [reader,start+"#issuer",host+"/proof/core.mjs","file:///secret","https://outside.test/"]) {
    assert.equal(prevented(win.webContents,"will-frame-navigate",{url,isMainFrame:true}),![reader,start+"#issuer"].includes(url));
    assert.ok(prevented(win.webContents,"will-frame-navigate",{url,isMainFrame:false}));
    store.request({url,method:"GET"},({cancel}) => assert.equal(cancel,![reader,host+"/proof/core.mjs"].includes(url)));
  }
});

test("only locally generated JSON reaches Save As, and dirty edits can veto shutdown", async () => {
  const h = harness();
  await h.invoke(h.event,"test");
  const [win] = h.windows;
  win.url = start + "#holder";
  const item = {
    getURL:() => "blob:" + host + "/" + randomUUID(),
    getMimeType:() => "application/json", getFilename:() => "vault.json",
    setSaveDialogOptions(o) { assert.equal(o.defaultPath,undefined); this.prompt = true; }
  };
  assert.equal(prevented(h.store,"will-download",{},item,win.webContents),false);
  assert.ok(item.prompt);
  for (const extra of [{getURL:() => "https://other/"},{getFilename:() => "../vault.json"},
    {getFilename:() => "x.exe"},{getMimeType:() => "text/html"}]) {
    assert.ok(prevented(h.store,"will-download",{},{...item,...extra},win.webContents));
  }
  assert.ok(prevented(h.store,"will-download",{},item,h.wallet.webContents));
  win.dirty = true;
  assert.ok(h.defer(h.wallet));
  assert.ok(!h.wallet.closed && !win.isDestroyed());
  h.discard = 1;
  assert.ok(h.defer(h.wallet));
  await setImmediate();
  assert.ok(h.wallet.closed && win.isDestroyed() && h.store.removed);
  assert.equal(h.defer(h.wallet),false);
});
