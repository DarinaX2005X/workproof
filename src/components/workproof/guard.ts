import type { Binding, Request } from "./reconcile";

// The last check of a Zcash name before money moves, for a Workproof request
// and for any recipient an ordinary Send reached by name.
//
// One rule holds throughout. The address paid is the one the name leads to in
// a fresh answer from the registry, asked for after the transaction was built
// and right before it is broadcast. A registry that is late or silent makes the
// wallet wait, for a limited time and in view of the person. Only an answer that
// says something changed ends the matter.

/**
 * How far behind the chain the registry may be at each step.
 *
 * Measured on December 20, 2026. Testnet had a block about every 25 to 30
 * seconds, and its registry was behind the chain tip in 22 of 34 samples, by a
 * block as a rule. Mainnet blocks come every 75 seconds on average, sometimes
 * several at once, and its registry called itself unsynced for 20 to 30 seconds
 * after them. A check that accepts no lag at any step therefore fails most
 * payments for no reason.
 *
 * The final check of a Workproof request accepts none. The registry must be
 * synced and have reached the tip this wallet knew when the check began. That
 * height is fixed for the length of the check, so the wait ends as soon as the
 * registry reads one more block and cannot be outrun by new ones.
 *
 * The earlier steps accept two blocks. Nothing is sent on their word, because
 * the final check repeats them.
 *
 * Ordinary Send also accepts two blocks at its final check, in place of no check
 * at all. A change mined in those blocks goes unseen, as does one mined just
 * after any check, because the payment itself waits for a later block. Accepting
 * none would hold up about a third of mainnet payments by half a minute.
 */
export const LAG_BLOCKS = 2;
/**
 * How long one check waits for the registry: longer than a testnet block and
 * than the longest unsynced spell seen on mainnet. Two such waits also fit in
 * the two minutes for which the device's authorization of a send is valid.
 */
export const WAIT_MS = 40_000;
/** Between two questions. A registry that is behind answers with one small status. */
export const RETRY_MS = 4_000;
/** How long a fee quote waits for this wallet to sync or reconnect. */
export const PAUSE_MS = 120_000;
/** How long terms handed from History to Send wait to be picked up. */
export const lifetimeMs = 120_000;

/** Words for the person: an i18n key and what goes into it. */
export type Notice = { key: string; params?: { [name: string]: string | number } };

/** A payment stopped before anything was broadcast. `final` when the request itself is over. */
export class PaymentStopped extends Error {
  notice: Notice;
  final: boolean;
  constructor(key: string, params: Notice["params"] = {}, final = false) {
    super(key);
    this.name = "PaymentStopped";
    this.notice = { key, params };
    this.final = final;
  }
}

type Output = { address: string; amount: number; memo?: string };
type Wallet = { id: number; chain_name: string; uri: string; fileName: string };

/** What a send asks before it builds the transaction and before it broadcasts it. */
export interface SendGuard {
  /** Ties the device's authorization to one Workproof request. */
  token?: string;
  beforeProposal?: (outputs: Output[], wallet: Wallet | null) => Promise<void>;
  beforeConfirmation: (outputs: Output[], wallet: Wallet | null, fee?: number) => Promise<void>;
}

type Reply = { ok?: boolean; reason?: string; what?: string; observedAt?: number; syncedHeight?: number };
type Clock = { now?: () => number; sleep?: (ms: number) => Promise<unknown> };
type Waits = { onWait?: (notice: Notice | undefined) => void };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The answers worth asking again for, and what the person is told meanwhile. */
const WAITING: { [reason: string]: string } = {
  network: "zns-check.wait-network",
  malformed: "zns-check.wait-network",
  unsynced: "zns-check.wait-unsynced",
  behind: "zns-check.wait-behind",
};

/**
 * Asks until the registry gives a fresh answer at `minHeight` or above, or an
 * answer that waiting does not change. `unavailable` when the time is up.
 */
async function awaitRegistry<T extends Reply>(
  ask: () => Promise<T | undefined>,
  options: Waits & Clock & { minHeight: number; waitMs?: number; alive?: () => void },
): Promise<T | { ok: false; reason: string; what?: string }> {
  const { minHeight, waitMs = WAIT_MS, alive = () => {}, onWait = () => {}, now = Date.now, sleep = pause } = options;
  const began = now();
  let told = false;
  try {
    for (;;) {
      alive();
      const start = now();
      let reply: T | undefined;
      try {
        reply = await ask();
      } catch {
        reply = undefined;
      }
      alive();
      let reason = reply?.reason ?? "network";
      if (reply?.ok === true) {
        const { observedAt = NaN, syncedHeight = NaN } = reply;
        const fresh = Number.isSafeInteger(observedAt) && observedAt >= start && observedAt <= now();
        if (fresh && Number.isSafeInteger(syncedHeight) && syncedHeight >= minHeight) return reply;
        reason = fresh && Number.isSafeInteger(syncedHeight) ? "behind" : "malformed";
      }
      if (!Object.hasOwn(WAITING, reason)) return { ok: false, reason, what: reply?.what };
      if (now() - began + RETRY_MS > waitMs) return { ok: false, reason: "unavailable" };
      told = true;
      onWait({ key: WAITING[reason], params: { height: minHeight } });
      await sleep(RETRY_MS);
    }
  } finally {
    if (told) onWait(undefined);
  }
}

/** What a refused name means for the payment. Real changes are final for a Workproof request. */
function refusal({ reason, what }: Reply, name: string, binding = false): PaymentStopped {
  const params = { name };
  if (reason === "changed" && what === "registration") {
    return new PaymentStopped("workproof.stop-registration", params, binding);
  }
  if (reason === "changed") return new PaymentStopped("zns-check.stop-address", params, binding);
  if (reason === "expired") return new PaymentStopped("zns-check.stop-expired", params, binding);
  if (reason === "not-found") return new PaymentStopped("zns-check.stop-gone", params, binding);
  if (reason === "unpayable") return new PaymentStopped("workproof.stop-unpayable", params, binding);
  if (reason === "ambiguous") return new PaymentStopped("zns-check.stop-unclear", params);
  if (reason === "registry") return new PaymentStopped("zns-check.stop-registry", params);
  if (reason === "too-large") return new PaymentStopped("zns-check.stop-too-large", params);
  return new PaymentStopped("zns-check.stop-unavailable", params);
}

// ---------- Ordinary Send ----------

/** A recipient reached by name, with the address the confirmation shows. */
export interface NamePin {
  /** As shown to the person, "alice.zcash". */
  alias: string;
  /** As registered, "alice". */
  name: string;
  address: string;
  /** The registry did not answer when the confirmation opened, and the confirmation says so. */
  unchecked?: boolean;
}

type Found = { ok: boolean; address?: string; reason?: string };
export type Lookup = Reply & { names?: { [name: string]: Found } };

/**
 * Asks once more, after the transaction is built, where every name in it leads.
 *
 * A different answer stops the payment, and so does no answer for a name that
 * was confirmed a moment ago. A name the person already agreed to pay unchecked
 * is asked about once, without waiting: silence keeps that agreement, and news
 * of a change still stops the payment.
 */
export function createNameGuard(
  pins: NamePin[],
  options: Waits & Clock & { height: number; ask: (names: string[], minHeight: number) => Promise<Lookup> },
): SendGuard {
  return {
    async beforeConfirmation(outputs) {
      const lost = pins.find((pin) => !outputs.some((output) => output.address === pin.address));
      if (lost) throw refusal({ reason: "changed" }, lost.alias);
      const minHeight = Math.max(0, options.height - LAG_BLOCKS);
      const names = [...new Set(pins.map((pin) => pin.name))];
      const checked = pins.filter((pin) => !pin.unchecked);
      const reply = await awaitRegistry(() => options.ask(names, minHeight), {
        ...options,
        minHeight,
        waitMs: checked.length > 0 ? WAIT_MS : 0,
      });
      if (reply.ok !== true) {
        if (checked.length === 0) return;
        throw refusal(reply, checked.map((pin) => pin.alias).join(", "));
      }
      for (const pin of pins) {
        const found = (reply as Lookup).names?.[pin.name];
        if (!found?.ok) throw refusal({ reason: found?.reason }, pin.alias);
        if (found.address !== pin.address) throw refusal({ reason: "changed" }, pin.alias);
      }
    },
  };
}

// ---------- A Workproof request ----------

export interface Handoff {
  request: Request;
  binding: Binding;
  wallet: Wallet;
  server: string;
  height: number;
  issuedAt: number;
  token: string;
}

export interface State {
  wallet: Wallet | null;
  chain: string;
  server: string;
  /** The tip this wallet's server reports. */
  height: number;
  /** What this wallet itself is waiting for, if anything. */
  pause?: Notice;
}

type Resolve = (params: Binding & { chain: "test"; name: string; minHeight: number }) => Promise<Reply | undefined>;

export function sameWallet(a: Wallet, b: Wallet | null) {
  return (
    !!b &&
    a.chain_name === "test" &&
    b.chain_name === "test" &&
    a.id === b.id &&
    a.fileName === b.fileName &&
    a.uri === b.uri
  );
}

/** The same wallet, server and test network the request was reviewed with. */
export function sameSession(handoff: Handoff, state: State) {
  return (
    sameWallet(handoff.wallet, state.wallet) &&
    state.chain === "test" &&
    handoff.request.chain === "test" &&
    !!state.server &&
    handoff.server === state.server
  );
}

export function exactOutput(handoff: Handoff, outputs: Output[]) {
  const [output] = outputs;
  return (
    outputs.length === 1 &&
    Object.keys(output).length === 3 &&
    output.address === handoff.binding.priorAddress &&
    output.address.startsWith("utest1") &&
    output.memo === handoff.request.memo &&
    /^WP1:[a-f0-9]{32}$/.test(output.memo) &&
    Number.isSafeInteger(output.amount) &&
    output.amount > 0 &&
    String(output.amount) === handoff.request.amountZat
  );
}

/** First sight of a name, or its comparison with a record already confirmed, as History asks for it. */
export async function reviewName<T extends Reply>(
  name: string,
  tip: number,
  ask: (minHeight: number) => Promise<T | undefined>,
  options: Waits & Clock & { alive?: () => void } = {},
): Promise<T> {
  const minHeight = Math.max(0, tip - LAG_BLOCKS);
  const reply = await awaitRegistry(() => ask(minHeight), { ...options, minHeight });
  if (reply.ok !== true) throw refusal(reply, name, true);
  return reply as T;
}

/**
 * One request on its way to one payment: a fee quote, then a proposal, then the
 * broadcast, each after its own check. A wait that runs out leaves the request
 * open to try again. A real change closes it, and so does the broadcast, whose
 * result the person must read in History before paying twice.
 */
export function createReview(
  handoff: Handoff,
  state: () => State,
  resolve: Resolve,
  { onWait = () => {}, now = Date.now, sleep = pause }: Waits & Clock = {},
) {
  const { request, binding, wallet: reviewed } = handoff;
  const alias = request.name + ".zcash";
  let highest = Math.max(handoff.height, binding.priorHeight);
  let phase: "review" | "proposal" | "confirmation" = "review";
  let closed: PaymentStopped | undefined;
  // Each quote and each send takes a turn, and a later one ends the earlier.
  let turn = 0;

  const close = (reason: PaymentStopped): never => {
    closed ??= reason;
    throw closed;
  };
  const aliveFor = (mine: number, outputs: Output[], wallet: Wallet | null) => () => {
    if (closed) throw closed;
    if (mine !== turn) throw new PaymentStopped("workproof.stop-replaced");
    if (!sameSession(handoff, state()) || !sameWallet(reviewed, wallet)) {
      close(new PaymentStopped("workproof.stop-switched", {}, true));
    }
    if (!exactOutput(handoff, outputs)) close(new PaymentStopped("workproof.stop-altered", {}, true));
  };

  async function check(alive: () => void, lag: number) {
    alive();
    const minHeight = Math.max(state().height - lag, highest);
    const reply = await awaitRegistry(
      async () => {
        const answer = await resolve({ chain: "test", name: request.name, ...binding, minHeight });
        return answer?.ok === true && (answer as { state?: string }).state !== "matched" ? undefined : answer;
      },
      { minHeight, alive, onWait, now, sleep },
    );
    if (reply.ok !== true) {
      const reason = refusal(reply, alias, true);
      if (reason.final) close(reason);
      throw reason;
    }
    highest = Math.max(highest, (reply as Reply).syncedHeight ?? 0);
  }

  /** A step of a send. Anything short of a closed request goes back to the review. */
  async function step(run: () => Promise<void>) {
    try {
      await run();
    } catch (error) {
      phase = "review";
      throw error;
    }
  }

  return {
    /** Why the request is over, once it is. */
    closed: () => closed,
    close(reason = new PaymentStopped("workproof.expired", {}, true)) {
      closed ??= reason;
    },
    /** Back to the review after a send that did not reach its broadcast. */
    reopen() {
      turn++;
      phase = "review";
    },
    async quote(outputs: Output[]) {
      if (closed) throw closed;
      if (phase !== "review") throw new PaymentStopped("workproof.stop-replaced");
      const alive = aliveFor(++turn, outputs, state().wallet);
      const began = now();
      let notice = state().pause;
      try {
        for (; notice; notice = state().pause) {
          alive();
          if (now() - began >= PAUSE_MS) throw new PaymentStopped("workproof.stop-paused");
          onWait(notice);
          await sleep(1000);
        }
      } finally {
        onWait(undefined);
      }
      await check(alive, LAG_BLOCKS);
    },
    authorize(expectedFee: number): SendGuard {
      if (closed) throw closed;
      if (phase !== "review" || !Number.isSafeInteger(expectedFee) || expectedFee <= 0) {
        throw new PaymentStopped("workproof.stop-replaced");
      }
      phase = "proposal";
      const mine = ++turn;
      return {
        token: handoff.token,
        beforeProposal: (outputs, wallet) =>
          step(async () => {
            const alive = aliveFor(mine, outputs, wallet);
            alive();
            if (phase !== "proposal") throw new PaymentStopped("workproof.stop-replaced");
            await check(alive, LAG_BLOCKS);
            phase = "confirmation";
          }),
        beforeConfirmation: (outputs, wallet, fee) =>
          step(async () => {
            const alive = aliveFor(mine, outputs, wallet);
            alive();
            if (phase !== "confirmation") throw new PaymentStopped("workproof.stop-replaced");
            if (fee !== expectedFee) throw new PaymentStopped("workproof.stop-fee");
            await check(alive, 0);
            closed = new PaymentStopped("workproof.stop-used", {}, true);
          }),
      };
    },
  };
}

// Browser history carries only a random key. Private terms never enter URLs,
// persistent history, the ordinary editable Send draft or the address book.
let pending: Handoff | undefined;
export function stageRequest(handoff: Handoff) {
  pending = handoff;
  setTimeout(() => {
    if (pending === handoff) pending = undefined;
  }, lifetimeMs);
}
export function peekRequest(token: string) {
  return pending?.token === token ? pending : undefined;
}
export function consumeRequest(token: string) {
  if (pending?.token === token) pending = undefined;
}
