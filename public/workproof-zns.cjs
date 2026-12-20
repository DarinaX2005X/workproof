"use strict";

// Protocol source: zcashme/zns-resolver b5a1ccb78eafe4c3b360f98611906d128496bc08.
const ENDPOINT = "https://light.zcash.me/zns-testnet";
const VIEWING_KEY = "uviewtest1gkq78nsemsvs4qekadrv6qlqdmvcv2cct8k3c8cwycedpk90p8rtkx24qe8q73gg2ark8crqmmaavrerf7cxu0sp50an54crmeaalfxl72aetxnr89ksad4lvxzmnkyejhhwn65euzamt9wsukgfemeayhcesreasarmq600lfeju3qenh05e5e5cz6nhhsw3cfdcd3d08d0nxswxmkkxl2fq0hzv6t5dm3ftnz4y76236a49v3us4uq2tlsewf86tjtfwm6kue348me04rm7dw6uawv8myw7t5tyx2t453clhjz5f55lvh7hnvr8g8zt8lf4sy5rzq23ntp7g5ly6kyz2nkwfek06llhjtuz2fft9rg6cuuwg4n7299vajnmq6swg3sf563r0jjzuwuvfpjhmfmydar9dcu3fkuawt6u8qu08vhg5mthrcggrjuhht6f0perh0tqmdfrtgzvhjymay7h9ymvfxgd4r56uz6zrsf5gnvw5jy";
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 5000;
const NAME = /^[a-z0-9]{1,62}$/;
const UA = /^utest1[023456789acdefghjklmnpqrstuvwxyz]{20,1000}$/;
const TXID = /^[a-f0-9]{64}$/;
const height = (value) => Number.isSafeInteger(value) && value > 0;
const fail = (reason) => ({ ok: false, reason });

async function readJson(response) {
  if (!response.ok || !response.body) throw new Error("Invalid response");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) throw new Error("Response exceeds limit");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function rpc(fetcher, method, signal) {
  const response = await fetcher(ENDPOINT, {
    method: "POST", redirect: "error", cache: "no-store", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }),
  });
  const reply = await readJson(response);
  if (!reply || reply.jsonrpc !== "2.0" || reply.id !== 1 || reply.error || !("result" in reply)) {
    throw new Error("Invalid RPC response");
  }
  return reply.result;
}

function checkStatus(status) {
  if (!status || status.viewing_key !== VIEWING_KEY) return "registry";
  if (status.synced !== true || !height(status.synced_height)) return "unsynced";
  return null;
}

async function check(input, mode, { fetcher = globalThis.fetch, now = Date.now, timeoutMs = TIMEOUT_MS } = {}) {
  if (input?.chain !== "test") return fail("unsupported-chain");
  const { name, priorAddress, priorTxid, priorHeight } = input;
  if (typeof name !== "string" || !NAME.test(name)) return fail("invalid-input");
  if (mode === "matched" && (typeof priorAddress !== "string" || !UA.test(priorAddress) ||
      typeof priorTxid !== "string" || !TXID.test(priorTxid) || !height(priorHeight))) return fail("invalid-input");
  const controller = new AbortController();
  let timer;
  try {
    // All clients request the same full snapshot. Never use a targeted or reverse query.
    const work = async () => {
      const before = await rpc(fetcher, "status", controller.signal);
      const firstError = checkStatus(before);
      if (firstError) return fail(firstError);
      const names = await rpc(fetcher, "resolve", controller.signal);
      const after = await rpc(fetcher, "status", controller.signal);
      const lastError = checkStatus(after);
      if (lastError) return fail(lastError);
      if (before.synced_height !== after.synced_height || (mode === "matched" && after.synced_height < priorHeight)) return fail("unknown-history");
      if (!Array.isArray(names) || names.length > 20000) return fail("registry");
      const seen = new Set();
      let current;
      for (const row of names) {
        if (!row || typeof row.name !== "string" || !NAME.test(row.name) || seen.has(row.name) ||
            typeof row.address !== "string" || !UA.test(row.address) || typeof row.txid !== "string" || !TXID.test(row.txid) ||
            !height(row.height) || row.height > after.synced_height || !/^(none|[0-9]{1,12})$/.test(row.expires_at)) return fail("registry");
        seen.add(row.name);
        if (row.name === name) current = row;
      }
      if (!current) return fail("not-found");
      const observedAt = now();
      if (current.expires_at !== "none" && Number(current.expires_at) * 1000 <= observedAt) return fail("expired");
      // An observation supplies values to independently confirm. It neither
      // establishes holder identity nor authorizes sending anything.
      if (mode === "observed") {
        return { ok: true, state: "observed", priorAddress: current.address, priorTxid: current.txid,
          priorHeight: current.height, observedAt, syncedHeight: after.synced_height };
      }
      if (current.address !== priorAddress || current.txid !== priorTxid || current.height !== priorHeight) return fail("changed");
      return { ok: true, state: "matched", observedAt, syncedHeight: after.synced_height };
    };
    return await Promise.race([work(), new Promise((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve(fail("network")); }, timeoutMs);
    })]);
  } catch {
    return fail("network");
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

const recheck = (input, options) => check(input, "matched", options);
const observe = (input, options) => check(input, "observed", options);

module.exports = { recheck, observe, ENDPOINT, VIEWING_KEY };
