// Looks a Zcash name up while someone fills in their profile. The browser
// downloads the whole public list and searches it here, so the registry sees
// that a list was requested and never which name. Being on the list does not
// show who owns the name: Zingo checks the address again before a payment.
(() => {
  "use strict";
  const REGISTRY = "https://light.zcash.me/zns-testnet";
  const label = text => String(text).trim().toLowerCase().replace(/\.zcash$/,"");
  let pending;

  async function download() {
    const response = await fetch(REGISTRY,{method:"POST",credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",
      signal:AbortSignal.timeout(8000),headers:{"Content-Type":"application/json"},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"resolve",params:{}})});
    const rows = response.ok && (await response.json()).result;
    if (!Array.isArray(rows)) throw Error("registry");
    const now = Date.now(), names = new Map(), twice = new Set();
    for (const row of rows) {
      if (!/^[a-z0-9]{1,62}$/.test(row?.name) || typeof row.address !== "string") continue;
      const until = Number(row.expires_at) * 1000;
      if (Number.isFinite(until) && until > 0 && until <= now) continue;
      if (names.has(row.name)) twice.add(row.name);
      names.set(row.name,{address:row.address,until:until > 0 ? until : null});
    }
    for (const name of twice) names.delete(name);
    return names;
  }
  const list = () => pending ??= download().catch(error => { pending = null; throw error; });

  function bind(form) {
    const input = form.elements.zns, box = form.querySelector(".id-names");
    const status = box.querySelector("[role=status]"), found = box.querySelector("ul"), file = box.querySelector("input[type=file]");
    let turn = 0, statement = null;
    const pick = name => { input.value = name + ".zcash"; input.dispatchEvent(new Event("input",{bubbles:true})); };
    async function update() {
      const mine = ++turn, name = label(input.value);
      if (statement && statement.name !== name) statement = null;
      if (!name) { status.textContent = ""; found.replaceChildren(); return; }
      let names;
      try { status.textContent = "Looking in the Zcash Names list"; names = await list(); }
      catch {
        if (mine === turn) { status.textContent = "The list of names did not answer. You can save the name and check it later."; found.replaceChildren(); }
        return;
      }
      if (mine !== turn) return;
      const entry = names.get(name);
      const near = entry || name.length < 2 ? [] : [...names.keys()].filter(n => n.includes(name))
        .sort((a,b) => b.startsWith(name) - a.startsWith(name) || a.localeCompare(b)).slice(0,5);
      found.replaceChildren(...near.map(n => {
        const item = document.createElement("li"), button = document.createElement("button");
        button.type = "button"; button.className = "secondary"; button.textContent = n + ".zcash"; button.onclick = () => pick(n);
        item.append(button); return item;
      }));
      status.textContent = entry ? (statement ?
          statement.address === entry.address ? "Registered, and it leads to the address in your wallet’s file" :
            "Registered, but it leads to a different address from the one in your wallet’s file. Do not use it until you know why." :
          "Registered on Zcash Names" + (entry.until ? " until " + new Date(entry.until).toLocaleDateString("en",{month:"short",day:"numeric",year:"numeric"}) : "")) :
        near.length ? "Choose your name, or keep typing" : "Nobody has registered this name on testnet yet, so it cannot be paid.";
    }
    box.querySelector("[data-name-file]").onclick = () => file.click();
    file.onchange = async () => {
      const chosen = file.files[0]; file.value = "";
      if (!chosen) return;
      try {
        if (chosen.size > 8192) throw 0;
        const data = JSON.parse(await chosen.text());
        if (data?.kind !== "workproof.binding.v1" || data.chain !== "test" || !/^[a-z0-9]{1,62}$/.test(data.name) || typeof data.priorAddress !== "string") throw 0;
        statement = {name:data.name,address:data.priorAddress};
        pick(data.name);
      } catch { turn++; found.replaceChildren(); status.textContent = "This is not a name file from Zingo. Save one there under History, Workproof · Save my payment name for a client."; }
    };
    input.addEventListener("focus",() => { list().catch(() => {}); });
    input.addEventListener("input",() => { void update(); });
    if (input.value) void update();
  }
  window.Names = {bind,label};
})();
