// Main process only. URLs select entries from a manifest, never paths on disk.
const { readFile } = require("node:fs/promises");
const { join, extname } = require("node:path");
const { randomUUID } = require("node:crypto");

const origin = "workproof://records";
const start = origin + "/proof/studio/";
const pages = new Set();
const documentPage = url => pages.has(url.replace(/#(?:holder|issuer)$/, ""));
const assets = new Map();
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
for (const [dir, files] of [
  ["studio", ["index.html", "studio.mjs", "studio.css", "issuer.mjs", "holder.mjs", "vault.mjs", "issuer.css", "holder.css"]],
  ["reader", ["index.html", "reader.mjs", "exchange.mjs", "reader.css"]],
]) {
  const prefix = "/proof/" + dir + "/";
  for (const file of files) assets.set(origin + prefix + file, prefix.slice(1) + file);
  assets.set(origin + prefix, prefix.slice(1) + "index.html");
  pages.add(origin + prefix);
  pages.add(origin + prefix + "index.html");
}
assets.set(origin + "/proof/core.mjs", "proof/core.mjs");
for (const file of ["style.css", "controls.css", "art/mark.svg", "fonts/DMSans.woff2",
  ...["latin", "latin-ext", "cyrillic", "cyrillic-ext", "greek"].map((set) => `fonts/commissioner-${set}.woff2`)]) {
  assets.set(origin + "/" + file, "web/" + file);
}

const policy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
  "img-src 'self'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
  "frame-ancestors 'none'", "object-src 'none'", "worker-src 'none'",
].join("; ");

async function serve(request) {
  const file = assets.get(request.url);
  if (file && request.method === "GET") {
    try {
      const data = await readFile(join(__dirname, "..", "workproof", file));
      return new Response(data, { headers: {
        "Content-Type": mime[extname(file)],
        "Content-Security-Policy": policy,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      } });
    } catch {
      // Never expose an installation path or a system error to the renderer.
    }
  }
  return new Response("Unavailable", { status: 404 });
}

function jsonBlob(url) {
  return /^blob:workproof:\/\/records\/[0-9a-f-]{36}$/.test(url);
}

function openWindow({ BrowserWindow, session, dialog }, parent, cancelQuit) {
  const isolated = session.fromPartition("records-" + randomUUID(), { cache: false });
  isolated.protocol.handle("workproof", serve);
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  isolated.webRequest.onBeforeRequest(({ method, url }, answer) => {
    answer({ cancel: method !== "GET" || !(assets.has(url) || jsonBlob(url)) });
  });

  const win = new BrowserWindow({
    parent, show: false, width: 1120, height: 800, minWidth: 560, minHeight: 500,
    title: "Workproof records", autoHideMenuBar: true,
    webPreferences: {
      session: isolated, sandbox: true, contextIsolation: true, webSecurity: true,
      nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
      allowRunningInsecureContent: false, webviewTag: false, devTools: false, spellcheck: false,
    },
  });
  win.setMenu(null);
  const contents = win.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", event => event.preventDefault());
  contents.on("will-redirect", event => event.preventDefault());
  contents.on("will-frame-navigate", event => {
    if (!event.isMainFrame || !documentPage(event.url)) event.preventDefault();
  });
  contents.on("will-prevent-unload", event => {
    const discard = dialog.showMessageBoxSync(win, {
      type: "warning", message: "Leave without saving your records?",
      detail: "Download a copy first if you want to keep your changes.",
      buttons: ["Keep working", "Discard changes"], cancelId: 0, defaultId: 0,
    });
    // Prevent the page's unload veto only after explicit confirmation.
    if (discard === 1) event.preventDefault();
    else cancelQuit();
  });
  isolated.on("will-download", (event, item, source) => {
    // Never set a save path. The user must confirm each generated file in Save As.
    if (source !== contents || contents.isDestroyed() || !documentPage(contents.getURL()) ||
        !jsonBlob(item.getURL()) || item.getMimeType() !== "application/json" ||
        !/^[a-zA-Z0-9 _.-]{1,160}\.json$/.test(item.getFilename())) {
      event.preventDefault();
      return;
    }
    item.setSaveDialogOptions({ title: "Save Workproof JSON", filters: [{ name: "JSON", extensions: ["json"] }] });
  });
  function closeChild() {
    if (!win.isDestroyed()) win.destroy();
  }
  parent.once("closed", closeChild);
  win.once("closed", () => {
    parent.removeListener("closed", closeChild);
    isolated.protocol.unhandle("workproof");
    isolated.webRequest.onBeforeRequest(null);
    isolated.removeAllListeners("will-download");
  });
  return win;
}

// Register once, before app readiness and after the wallet's general IPC guard.
function register(electron, getWalletWindow) {
  electron.protocol.registerSchemesAsPrivileged([{
    scheme: "workproof",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  }]);
  let active, closingWallet;
  electron.ipcMain.handle("workproof:records", async (event, ...args) => {
    const wallet = getWalletWindow();
    if (args.length !== 1 || args[0] !== "test" || !wallet || wallet.isDestroyed() || event.sender !== wallet.webContents ||
        event.senderFrame !== wallet.webContents.mainFrame) return false;
    if (active && !active.isDestroyed()) {
      if (active.isMinimized()) active.restore();
      active.focus();
      return true;
    }
    const win = openWindow(electron, wallet, () => { closingWallet = undefined; });
    active = win;
    win.once("closed", () => {
      if (active !== win) return;
      active = undefined;
      const parent = closingWallet;
      closingWallet = undefined;
      if (parent) setImmediate(() => { if (!parent.isDestroyed()) parent.close(); });
    });
    try {
      await win.loadURL(start);
      if (win.isDestroyed()) return false;
      win.show();
      return true;
    } catch {
      if (!win.isDestroyed()) win.destroy();
      return false;
    }
  });
  // Wallet shutdown uses app.exit. Ask the editor to finish before starting that timeout.
  return function deferWalletClose(wallet) {
    if (!active || active.isDestroyed()) return false;
    if (!closingWallet) {
      closingWallet = wallet;
      active.close();
    }
    return true;
  };
}

module.exports = { register, serve };
