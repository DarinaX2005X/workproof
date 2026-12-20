import type { Binding, Request } from "./reconcile";

type Output = { address: string; amount: number; memo?: string };
type Wallet = { id: number; chain_name: string; uri: string; fileName: string };
export interface Handoff {
  request: Request;
  binding: Binding;
  wallet: Wallet;
  server: string;
  height: number;
  issuedAt: number;
  token: string;
}

interface State {
  wallet: Wallet | null;
  chain: string;
  server: string;
  height: number;
  ready: boolean;
}

export interface SendGuard {
  token: string;
  beforeProposal: (outputs: Output[], wallet: Wallet | null) => Promise<void>;
  beforeConfirmation: (outputs: Output[], wallet: Wallet | null, fee?: number) => Promise<void>;
}

export function sameWallet(a: Wallet, b: Wallet | null) {
  return !!b && a.chain_name === "test" && b.chain_name === "test" &&
    a.id === b.id && a.fileName === b.fileName && a.uri === b.uri;
}

export const lifetimeMs = 120000;

export function live(handoff: Handoff, state: State, now: number) {
  return state.ready && sameWallet(handoff.wallet, state.wallet) && state.chain === "test" &&
    handoff.request.chain === "test" && !!state.server && handoff.server === state.server &&
    Number.isSafeInteger(state.height) && state.height > 0 && state.height >= handoff.binding.priorHeight &&
    now >= handoff.issuedAt && now - handoff.issuedAt < lifetimeMs;
}

export function exactOutput(handoff: Handoff, outputs: Output[]) {
  const [output] = outputs;
  return outputs.length === 1 && Object.keys(output).length === 3 &&
    output.address === handoff.binding.priorAddress && output.address.startsWith("utest1") &&
    output.memo === handoff.request.memo && /^WP1:[a-f0-9]{32}$/.test(output.memo) &&
    Number.isSafeInteger(output.amount) && output.amount > 0 && String(output.amount) === handoff.request.amountZat;
}

/** One handoff, one proposal, one confirmation. Failed checks invalidate this draft. */
export function createReview(
  handoff: Handoff,
  state: () => State,
  resolve: (params: Binding & {chain: "test"; name: string}) => Promise<unknown>,
  now = Date.now,
) {
  let highest = handoff.height;
  let phase: "review" | "proposal" | "confirmation" | "closed" = "review";
  let busy = false;
  const blocked = (): never => {
    phase = "closed";
    throw new Error("Workproof review expired or changed. Return to History and check the request again.");
  };
  async function check(outputs: Output[], wallet: Wallet | null) {
    const valid = () => phase !== "closed" && live(handoff, state(), now()) &&
      sameWallet(handoff.wallet, wallet) && exactOutput(handoff, outputs);
    if (busy || !valid()) return blocked();
    busy = true;
    const start = now();
    try {
      const result = await resolve({chain:"test", name:handoff.request.name, ...handoff.binding}) as
        {ok: boolean; state: string; observedAt: number; syncedHeight: number};
      const end = now();
      if (!valid() || result?.ok !== true || result.state !== "matched" ||
          !Number.isSafeInteger(result.observedAt) || result.observedAt < start || result.observedAt > end ||
          end - start >= 10000 || !Number.isSafeInteger(result.syncedHeight) ||
          result.syncedHeight < highest || result.syncedHeight < state().height) return blocked();
      highest = result.syncedHeight;
    } catch {
      return blocked();
    } finally {
      busy = false;
    }
  }
  return {
    close() { phase = "closed"; },
    async quote(outputs: Output[]) {
      if (phase !== "review") return blocked();
      await check(outputs, state().wallet);
    },
    authorize(expectedFee: number): SendGuard {
      if (busy || phase !== "review" || !Number.isSafeInteger(expectedFee) || expectedFee <= 0) return blocked();
      phase = "proposal";
      return {
        token: handoff.token,
        async beforeProposal(outputs, wallet) {
          if (phase !== "proposal") return blocked();
          await check(outputs, wallet);
          phase = "confirmation";
        },
        async beforeConfirmation(outputs, wallet, fee) {
          if (phase !== "confirmation" || fee !== expectedFee) return blocked();
          await check(outputs, wallet);
          phase = "closed";
        },
      };
    },
  };
}

// Browser history carries only a random key. Private terms never enter URLs,
// persistent history, the ordinary editable Send draft or the address book.
let pending: Handoff | undefined;
export function stageRequest(handoff: Handoff) {
  pending = handoff;
  setTimeout(() => { if (pending === handoff) pending = undefined; }, lifetimeMs);
}
export function peekRequest(token: string) {
  return pending?.token === token ? pending : undefined;
}
export function consumeRequest(token: string) {
  if (pending?.token === token) pending = undefined;
}
