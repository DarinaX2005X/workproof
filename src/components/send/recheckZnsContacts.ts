import { AddressBookEntryClass, ServerChainNameEnum, ToAddrClass } from "../appstate";
import { extractZnsName, isSameZnsAlias, isZnsAlias, resolveZnsAlias } from "../../utils/zns";
import type { ZnsResolveResult } from "../../utils/zns";
import { LAG_BLOCKS, type NamePin, type Notice } from "../workproof/guard";

/** How long the lookup of one name may hold up opening the confirmation. */
const RECHECK_TIMEOUT_MS = 8000;

/** What the lookup right before a payment found for one recipient. */
export type ZnsCheckType =
  /**
   * The owner pointed the name away from the address the contact holds, or,
   * for a name that is no contact, away from the address the form showed.
   */
  | { kind: "changed"; alias: string; previous: string; typed?: true }
  /** The resolver did not answer: the payment goes to the address shown. */
  | { kind: "unchecked"; alias: string };

export type ZnsRecheckType = {
  /** By recipient id. Recipients the name still points to are absent. */
  checks: { [id: number]: ZnsCheckType };
  /** Recipients whose address has to become the one the name points to now. */
  moved: { id: number; alias: string; address: string }[];
  /** Names nobody holds any more. The payment does not go ahead. */
  gone: string[];
  /** A name whose registration ran out or cannot be read. The payment does not go ahead. */
  stopped?: Notice;
};

/**
 * The contact saved from a ZNS name that this recipient pays: by the address
 * the contact holds, or by the name, once an earlier check moved the
 * recipient to where the name points now.
 */
export const znsContactFor = (
  toaddr: ToAddrClass,
  addressBook: AddressBookEntryClass[],
  chain: ServerChainNameEnum,
): AddressBookEntryClass | undefined =>
  addressBook.find(
    (entry) =>
      entry.chain === chain &&
      !!entry.znsAlias &&
      (entry.address === toaddr.to || (!!toaddr.znsAlias && isSameZnsAlias(entry.znsAlias, toaddr.znsAlias))),
  );

type Named = { toaddr: ToAddrClass; alias: string; contact?: AddressBookEntryClass };

/**
 * The recipients reached by a ZNS name: the one picked in the form, or else
 * the one the contact at this address was saved from.
 */
const namedRecipients = (
  toaddrs: ToAddrClass[],
  addressBook: AddressBookEntryClass[],
  chain: ServerChainNameEnum,
): Named[] =>
  toaddrs.flatMap((toaddr): Named[] => {
    const contact = znsContactFor(toaddr, addressBook, chain);
    const saved = contact?.znsAlias ?? "";
    if (isZnsAlias(toaddr.znsAlias) && !isSameZnsAlias(saved, toaddr.znsAlias)) {
      return [{ toaddr, alias: toaddr.znsAlias }];
    }
    return contact ? [{ toaddr, alias: saved, contact }] : [];
  });

/**
 * What has to hold when the transaction goes out: each name still leads to the
 * address the confirmation shows. Empty when nobody is paid by name.
 */
export const namePins = (
  toaddrs: ToAddrClass[],
  addressBook: AddressBookEntryClass[],
  chain: ServerChainNameEnum,
  checks: ZnsRecheckType["checks"],
): NamePin[] =>
  namedRecipients(toaddrs, addressBook, chain).flatMap(({ toaddr, alias }) => {
    const name = extractZnsName(alias);
    return name ? [{ alias, name, address: toaddr.to, unchecked: checks[toaddr.id]?.kind === "unchecked" }] : [];
  });

/**
 * Resolve again, skipping the cache, the name of every recipient reached by
 * one, and compare it with the address the contact holds or the form shows.
 * Each name is asked once, all at the same time, each bounded.
 *
 * A registry that stopped reading blocks still answers, with what was true
 * then. Once it is further behind `tip` than the check before the broadcast
 * accepts, an unchanged address counts as unchecked: the confirmation says so
 * and the person decides, instead of meeting a refusal after confirming.
 */
export const recheckZnsContacts = async (
  toaddrs: ToAddrClass[],
  addressBook: AddressBookEntryClass[],
  chain: ServerChainNameEnum,
  resolve: (alias: string, chain: ServerChainNameEnum) => Promise<ZnsResolveResult> = (alias, c) =>
    resolveZnsAlias(alias, c, { fresh: true }),
  timeoutMs: number = RECHECK_TIMEOUT_MS,
  tip: number = 0,
): Promise<ZnsRecheckType> => {
  const named = namedRecipients(toaddrs, addressBook, chain);

  const answers = new Map<string, ZnsResolveResult | null>();
  await Promise.all(
    [...new Set(named.map(({ alias }) => alias))].map(async (alias) => {
      const timeout = new Promise<null>((done) => setTimeout(() => done(null), timeoutMs));
      try {
        answers.set(alias, await Promise.race([resolve(alias, chain), timeout]));
      } catch {
        answers.set(alias, null);
      }
    }),
  );

  const result: ZnsRecheckType = { checks: {}, moved: [], gone: [] };
  for (const { toaddr, alias, contact } of named) {
    const answer = answers.get(alias);
    if (answer?.ok) {
      const previous = contact ? contact.address : toaddr.to;
      if (answer.address !== previous) {
        result.checks[toaddr.id] = { kind: "changed", alias, previous, ...(contact ? {} : { typed: true }) };
      } else if (answer.syncedHeight !== undefined && answer.syncedHeight < tip - LAG_BLOCKS) {
        result.checks[toaddr.id] = { kind: "unchecked", alias };
      }
      if (answer.address !== toaddr.to) result.moved.push({ id: toaddr.id, alias, address: answer.address });
    } else if (answer?.reason === "not-found") {
      if (!result.gone.includes(alias)) result.gone.push(alias);
    } else if (answer?.reason === "expired" || answer?.reason === "ambiguous") {
      const why = answer.reason === "expired" ? "expired" : "unclear";
      result.stopped ??= { key: `zns-check.stop-${why}`, params: { name: alias } };
    } else {
      result.checks[toaddr.id] = { kind: "unchecked", alias };
    }
  }
  return result;
};
