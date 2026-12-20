/** Workproof imports are untrusted local hints. They never authorize a spend or establish authorship. */
export interface Binding {
  priorAddress: string;
  priorTxid: string;
  priorHeight: number;
}
interface Terms {
  chain: "test";
  title: string;
  amountZat: string;
  memo: string;
}
/** What a freelancer's wallet says about its own name. Unsigned, so it is worth what its delivery is worth. */
export type Statement = Binding & { kind: "workproof.binding.v1"; chain: "test"; name: string };
export type Request = Terms & { kind: "workproof.request.v1"; name: string; binding?: Binding };
export type Acceptance = Terms & { kind: "workproof.acceptance.v1"; accepted: true };

export const maxBytes = 8192;

export function bindingOf(input: unknown): Binding | undefined {
  if (!input || typeof input !== "object") return;
  const { priorAddress, priorTxid, priorHeight } = input as Partial<Binding>;
  if (
    typeof priorAddress === "string" &&
    /^utest1[023456789acdefghjklmnpqrstuvwxyz]{20,1000}$/.test(priorAddress) &&
    typeof priorTxid === "string" &&
    /^[a-f0-9]{64}$/.test(priorTxid) &&
    typeof priorHeight === "number" &&
    Number.isSafeInteger(priorHeight) &&
    priorHeight > 0
  )
    return { priorAddress, priorTxid, priorHeight };
  return undefined;
}

/** One flat JSON object without repeated or nested keys, or nothing. */
function flat(raw: string): { [key: string]: unknown } | undefined {
  if (raw.length > maxBytes || new TextEncoder().encode(raw).length > maxBytes) return;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const keys = Object.keys(value);
  // After JSON syntax validation count key tokens, skipping escaped quotes in values.
  // A nested key or duplicate member (even with escaped spelling) makes this ambiguous.
  const strings = raw.match(/"(?:[^"\\]|\\.)*"\s*:?/g) ?? [];
  if (strings.filter((s) => s.endsWith(":")).length !== keys.length) return;
  return value;
}

const isName = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9]{1,62}$/.test(value);

export function parseStatement(raw: string): Statement | undefined {
  const value = flat(raw);
  const binding = bindingOf(value);
  if (!value || !binding || Object.keys(value).length !== 6) return;
  const { kind, chain, name } = value;
  if (kind !== "workproof.binding.v1" || chain !== "test" || !isName(name)) return;
  return { kind, chain, name, ...binding };
}

export function parseImport(raw: string): Request | Acceptance | undefined {
  const value = flat(raw);
  if (!value) return;
  const keys = Object.keys(value);
  const { kind, chain, title, amountZat, memo, name, accepted } = value;
  if (
    chain !== "test" ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 120 ||
    /[\p{Cc}\p{Cf}\p{Cs}]/u.test(title) ||
    typeof amountZat !== "string" ||
    !/^[1-9][0-9]{0,15}$/.test(amountZat) ||
    Number(amountZat) > 2100000000000000 ||
    typeof memo !== "string" ||
    !/^WP1:[0-9a-f]{32}$/.test(memo)
  )
    return;
  const terms: Terms = { chain, title, amountZat, memo };
  if (kind === "workproof.acceptance.v1" && keys.length === 6 && accepted === true) return { ...terms, kind, accepted };
  if (kind !== "workproof.request.v1" || !isName(name)) return;
  if (keys.length === 6) return { ...terms, kind, name };
  const binding = bindingOf(value);
  if (keys.length === 9 && binding) return { ...terms, kind, name, binding };
  return undefined;
}

export function taz(zats: string): string {
  const digits = zats.padStart(9, "0");
  return digits.slice(0, -8) + ("." + digits.slice(-8)).replace(/\.?0+$/, "") + " TAZ";
}

interface Transfer {
  txid: string;
  type: string;
  status: string;
  amount: number;
  confirmations: number;
  blockheight: number;
  poolsReceived?: string[];
  memos?: string[];
}

export function reconcile(
  chain: string,
  selected: Transfer,
  history: readonly Transfer[],
  claim: Acceptance,
  walletHeight: number,
  latestBlock: number,
) {
  if (
    chain !== "test" ||
    claim.chain !== "test" ||
    claim.kind !== "workproof.acceptance.v1" ||
    claim.accepted !== true ||
    !/^WP1:[0-9a-f]{32}$/.test(claim.memo)
  )
    return "invalid";
  if (selected.type !== "received") return "direction";
  if (selected.status === "failed") return "failed";
  if (
    selected.status !== "confirmed" ||
    !Number.isSafeInteger(selected.confirmations) ||
    selected.confirmations < 3 ||
    !Number.isSafeInteger(selected.blockheight) ||
    selected.blockheight <= 0
  )
    return "pending";
  if (
    !Number.isSafeInteger(latestBlock) ||
    !Number.isSafeInteger(walletHeight) ||
    latestBlock !== walletHeight ||
    walletHeight - selected.blockheight + 1 < 3
  )
    return "unsynced";
  if (selected.poolsReceived?.length !== 1 || !["orchard", "sapling", "ironwood"].includes(selected.poolsReceived[0]))
    return "pool";
  if (!selected.memos?.length) return "missing";
  if (selected.memos.length !== 1) return "ambiguous";
  if (selected.memos[0] !== claim.memo) return "different";
  if (
    !/^[a-f0-9]{64}$/i.test(selected.txid) ||
    !history.includes(selected) ||
    history.some((row) => row !== selected && (row.txid === selected.txid || row.memos?.includes(claim.memo))) ||
    history.filter((row) => row === selected).length !== 1
  )
    return "ambiguous";
  // Match the exact conversion used by rpc.ts, without rounding a near match.
  if (selected.amount !== Number(claim.amountZat) / 1e8 || !(selected.amount > 0)) return "amount";
  return "matched";
}
