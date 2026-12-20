"use strict";

// Every Zcash name this wallet looks up, for Workproof and for ordinary Send,
// is looked up here, in the registry's full list of names.
//
// The list is the same request from every wallet, so the registry never learns
// which name is being paid. Never add a query for one name or one address.
//
// Protocol source: zcashme/zns-resolver b5a1ccb78eafe4c3b360f98611906d128496bc08.
const NETWORKS = {
  test: {
    endpoint: "https://light.zcash.me/zns-testnet",
    viewingKey:
      "uviewtest1gkq78nsemsvs4qekadrv6qlqdmvcv2cct8k3c8cwycedpk90p8rtkx24qe8q73gg2ark8crqmmaavrerf7cxu0sp50an54crmeaalfxl72aetxnr89ksad4lvxzmnkyejhhwn65euzamt9wsukgfemeayhcesreasarmq600lfeju3qenh05e5e5cz6nhhsw3cfdcd3d08d0nxswxmkkxl2fq0hzv6t5dm3ftnz4y76236a49v3us4uq2tlsewf86tjtfwm6kue348me04rm7dw6uawv8myw7t5tyx2t453clhjz5f55lvh7hnvr8g8zt8lf4sy5rzq23ntp7g5ly6kyz2nkwfek06llhjtuz2fft9rg6cuuwg4n7299vajnmq6swg3sf563r0jjzuwuvfpjhmfmydar9dcu3fkuawt6u8qu08vhg5mthrcggrjuhht6f0perh0tqmdfrtgzvhjymay7h9ymvfxgd4r56uz6zrsf5gnvw5jy",
    address: /^utest1[023456789acdefghjklmnpqrstuvwxyz]{20,1000}$/,
  },
  main: {
    endpoint: "https://light.zcash.me/zns-mainnet",
    viewingKey:
      "uview1209ld9y4fr2sel9q87kfjg7xm2sy53e3qf7dvcw3w8jwhhjpldl8z0vk0a6hveg4jk7xcn0rc9mr8yg77djfpc0uxrm5pqzt8q7ul4w0nvs3x5q9vmk9nm2crywtqaealek4mp47ur7ywu7g4g4xcdlwv6gnqzvu5panv5je2ps6rxmx4856unlt5wde8fpz8uhrqchmwhn2j252h3cyx5phad877xezerm6ex8l5kcfjw02ll7m0nspfufamh3ae9ea48395elptspnv6vvc70j2gcjrdze9syt8kpr2kc67flvg8687thdkpha7lpt9r4p9wjty90q2v2yjanqsr2zrecrqs7lfx9cpkmshf7jyh2vvwfqnyzwtpuy7p72hm2mjhperdafvm9u5rwa6s6urcy0uw30f687e3jnmas45qfqtwyz39kf6kxklfrdn7t4hkz56jegmlr8s8hwmt9wa8vz8zlmm76lrmzyj82nzpeqfu572njq",
    address: /^u1[023456789acdefghjklmnpqrstuvwxyz]{20,1000}$/,
  },
};

// A name takes about 320 bytes of the list. On December 20, 2026 mainnet had
// 439 names (140 KB) and testnet 31. The resolver refuses to send more than
// 4 MiB, so twice that never cuts off a list it can serve, about 25,000 names,
// and still bounds the memory a broken or hostile server could take.
const MAX_BYTES = 8 * 1024 * 1024;
// JSON-RPC code of the resolver for a list over its own limit.
const TOO_LARGE = -32008;
// All three requests together. The mainnet list takes about a second.
const TIMEOUT_MS = 15000;
const MAX_NAMES = 100;
const NAME = /^[a-z0-9]{1,62}$/;
const TXID = /^[a-f0-9]{64}$/;
const height = (value) => Number.isSafeInteger(value) && value > 0;
const fail = (reason, more) => ({ ok: false, reason, ...more });

/** An answer that stops the reading, as opposed to a connection that failed. */
class Refused extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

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
      if (size > MAX_BYTES) throw new Refused("too-large");
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new Refused("malformed");
  }
}

async function rpc(fetcher, endpoint, method, signal) {
  const response = await fetcher(endpoint, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }),
  });
  const reply = await readJson(response);
  if (reply?.error?.code === TOO_LARGE) throw new Refused("too-large");
  if (!reply || reply.jsonrpc !== "2.0" || reply.id !== 1 || reply.error || !("result" in reply)) {
    throw new Refused("malformed");
  }
  return reply.result;
}

/**
 * The full list, with the height it is at least as new as.
 *
 * That height is the one the registry reported before it sent the list, so a
 * block arriving while the list downloads makes the list newer than claimed and
 * never older. The second status only has to show that the registry did not go
 * backwards meanwhile, as it would after a reorganisation.
 *
 * `synced` is the registry saying it has read every block it knows of. It turns
 * false for a while after each block. `minHeight` is compared here, never sent.
 */
async function snapshot(
  chain,
  { synced = false, minHeight = 0 } = {},
  { fetcher = globalThis.fetch, now = Date.now, timeoutMs = TIMEOUT_MS } = {},
) {
  const network = NETWORKS[chain];
  const controller = new AbortController();
  const ask = (method) => rpc(fetcher, network.endpoint, method, controller.signal);
  let timer;
  try {
    const work = async () => {
      const observedAt = now();
      const before = await ask("status");
      if (!before || before.viewing_key !== network.viewingKey) return fail("registry");
      if (!height(before.synced_height)) return fail("unsynced");
      const syncedHeight = before.synced_height;
      if (synced && before.synced !== true) return fail("unsynced", { syncedHeight });
      if (syncedHeight < minHeight) return fail("behind", { syncedHeight });
      const rows = await ask("resolve");
      const after = await ask("status");
      if (!after || after.viewing_key !== network.viewingKey) return fail("registry");
      if (!height(after.synced_height) || after.synced_height < syncedHeight) return fail("unsynced");
      if (!Array.isArray(rows)) return fail("malformed");
      return { ok: true, chain, rows, observedAt, syncedHeight, newest: after.synced_height };
    };
    return await Promise.race([
      work(),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fail("network")), timeoutMs);
      }),
    ]);
  } catch (error) {
    return fail(error instanceof Refused ? error.reason : "network");
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/** How a label would read if it were typed into the wallet. */
const typed = (label) =>
  label
    .normalize("NFKC")
    .replace(/[\s\p{C}]/gu, "")
    .toLowerCase()
    .replace(/\.(zcash|zec)$/, "");

/**
 * The one record of `name` in the list.
 *
 * A record of another name cannot change where this name leads, so an unusual
 * one is passed over, whatever is wrong with it. Anything that could be about
 * this name must be exactly one record that reads correctly: a second record,
 * the same name spelled another way, a field the wallet does not know, or a
 * missing name beside records whose names cannot be read are all "ambiguous".
 */
function find({ chain, rows, newest }, name, at) {
  let row;
  let unreadable = false;
  for (const item of rows) {
    const label = item?.name;
    if (typeof label !== "string") {
      unreadable = true;
    } else if (label === name) {
      if (row) return fail("ambiguous");
      row = item;
    } else if (!NAME.test(label) && typed(label) === name) {
      return fail("ambiguous");
    }
  }
  if (!row) return fail(unreadable ? "ambiguous" : "not-found");
  if (
    typeof row.address !== "string" ||
    !NETWORKS[chain].address.test(row.address) ||
    typeof row.txid !== "string" ||
    !TXID.test(row.txid) ||
    !height(row.height) ||
    row.height > newest ||
    typeof row.expires_at !== "string" ||
    !/^(none|[0-9]{1,12})$/.test(row.expires_at)
  ) {
    return fail("ambiguous");
  }
  if (row.expires_at !== "none" && Number(row.expires_at) * 1000 <= at) return fail("expired");
  return { ok: true, address: row.address, txid: row.txid, height: row.height };
}

const now = (options) => (options?.now ?? Date.now)();
const floor = (value) => (height(value) ? value : 0);

/**
 * A testnet name's current record, for a person to confirm. It neither
 * establishes who holds the name nor authorizes sending anything.
 */
async function observe(input, options) {
  if (input?.chain !== "test") return fail("unsupported-chain");
  if (typeof input.name !== "string" || !NAME.test(input.name)) return fail("invalid-input");
  const list = await snapshot("test", { synced: true, minHeight: floor(input.minHeight) }, options);
  if (!list.ok) return list;
  const found = find(list, input.name, now(options));
  if (!found.ok) return found;
  const { observedAt, syncedHeight } = list;
  return {
    ok: true,
    state: "observed",
    priorAddress: found.address,
    priorTxid: found.txid,
    priorHeight: found.height,
    observedAt,
    syncedHeight,
  };
}

/** Whether a testnet name still has exactly the record confirmed earlier. */
async function recheck(input, options) {
  if (input?.chain !== "test") return fail("unsupported-chain");
  const { name, priorAddress, priorTxid, priorHeight, minHeight } = input;
  if (
    typeof name !== "string" ||
    !NAME.test(name) ||
    typeof priorAddress !== "string" ||
    !NETWORKS.test.address.test(priorAddress) ||
    typeof priorTxid !== "string" ||
    !TXID.test(priorTxid) ||
    !height(priorHeight)
  ) {
    return fail("invalid-input");
  }
  // A registry that has not reached the registration cannot speak about it.
  const list = await snapshot("test", { synced: true, minHeight: Math.max(floor(minHeight), priorHeight) }, options);
  if (!list.ok) return list;
  const found = find(list, name, now(options));
  if (!found.ok) return found;
  if (found.address !== priorAddress) return fail("changed", { what: "address" });
  if (found.txid !== priorTxid || found.height !== priorHeight) return fail("changed", { what: "registration" });
  return { ok: true, state: "matched", observedAt: list.observedAt, syncedHeight: list.syncedHeight };
}

/** Where several names lead right now, from one fresh list no older than `minHeight`. */
async function lookup(input, options) {
  if (!Object.hasOwn(NETWORKS, input?.chain)) return fail("unsupported-chain");
  const { chain, names, minHeight } = input;
  if (
    !Array.isArray(names) ||
    names.length === 0 ||
    names.length > MAX_NAMES ||
    !names.every((name) => typeof name === "string" && NAME.test(name))
  ) {
    return fail("invalid-input");
  }
  const list = await snapshot(chain, { minHeight: floor(minHeight) }, options);
  if (!list.ok) return list;
  const at = now(options);
  const found = Object.fromEntries(
    names.map((name) => {
      const { ok, address, reason } = find(list, name, at);
      return [name, ok ? { ok, address } : { ok, reason }];
    }),
  );
  return { ok: true, observedAt: list.observedAt, syncedHeight: list.syncedHeight, names: found };
}

// Names looked up while someone types share a list for a minute. A lookup that
// asks for a fresh one shares only a download that has just begun, so paying
// several names at once downloads the list once.
const LIST_MS = 60 * 1000;
const FRESH_MS = 1000;

/** Looks up single names as they are typed or reviewed. */
function createResolver(options) {
  const held = new Map();
  return async function resolve(name, chain, fresh = false) {
    if (typeof name !== "string" || !NAME.test(name)) return fail("invalid-name");
    if (!Object.hasOwn(NETWORKS, chain)) return fail("unsupported-chain");
    let entry = held.get(chain);
    const age = entry ? now(options) - entry.at : -1;
    if (age < 0 || age >= (fresh ? FRESH_MS : LIST_MS)) {
      entry = { at: now(options), list: snapshot(chain, {}, options) };
      held.set(chain, entry);
    }
    const list = await entry.list;
    if (!list.ok) {
      if (held.get(chain) === entry) held.delete(chain);
      return fail("network");
    }
    const found = find(list, name, now(options));
    return found.ok ? { ok: true, address: found.address, syncedHeight: list.syncedHeight } : found;
  };
}

module.exports = { observe, recheck, lookup, createResolver, NETWORKS, MAX_BYTES };
