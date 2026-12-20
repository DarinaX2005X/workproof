import { namePins, recheckZnsContacts } from "./recheckZnsContacts";
import { AddressBookEntryClass, ServerChainNameEnum, ToAddrClass, ZEC_SWAP_CHAIN } from "../appstate";

jest.mock("../../electronBridge");

const MAIN = ServerChainNameEnum.mainChainName;

const row = (to: string, znsAlias = ""): ToAddrClass => {
  const toaddr = new ToAddrClass();
  toaddr.to = to;
  toaddr.znsAlias = znsAlias;
  return toaddr;
};

const pepe = new AddressBookEntryClass("Pepe", "u1old", MAIN, ZEC_SWAP_CHAIN, "pepe.zec");
const bob = new AddressBookEntryClass("Bob", "u1bob", MAIN, ZEC_SWAP_CHAIN);

describe("recheckZnsContacts", () => {
  it("moves a payment to where the name points now, and says it changed", async () => {
    const toaddr = row("u1old");
    const resolve = jest.fn(async () => ({ ok: true as const, address: "u1new" }));

    const result = await recheckZnsContacts([toaddr], [pepe], MAIN, resolve);

    expect(resolve).toHaveBeenCalledWith("pepe.zec", MAIN);
    expect(result.checks[toaddr.id]).toEqual({ kind: "changed", alias: "pepe.zec", previous: "u1old" });
    expect(result.moved).toEqual([{ id: toaddr.id, alias: "pepe.zec", address: "u1new" }]);
    expect(result.gone).toEqual([]);
  });

  it("says nothing when the name still points to the saved address", async () => {
    const toaddr = row("u1old");
    const result = await recheckZnsContacts([toaddr], [pepe], MAIN, async () => ({ ok: true, address: "u1old" }));
    expect(result).toEqual({ checks: {}, moved: [], gone: [] });
  });

  it("finds the contact by its name once an earlier check moved the payment", async () => {
    const toaddr = row("u1new", "pepe.zec");
    const result = await recheckZnsContacts([toaddr], [pepe], MAIN, async () => ({ ok: true, address: "u1new" }));
    expect(result.checks[toaddr.id]).toEqual({ kind: "changed", alias: "pepe.zec", previous: "u1old" });
    expect(result.moved).toEqual([]);
  });

  it("stops the payment when nobody holds the name any more", async () => {
    const result = await recheckZnsContacts([row("u1old")], [pepe], MAIN, async () => ({
      ok: false,
      reason: "not-found",
    }));
    expect(result.gone).toEqual(["pepe.zec"]);
  });

  it("pays the saved address, and says so, when the resolver does not answer", async () => {
    const toaddr = row("u1old");
    const slow = () => new Promise<never>(() => undefined);
    const result = await recheckZnsContacts([toaddr], [pepe], MAIN, slow, 10);
    expect(result.checks[toaddr.id]).toEqual({ kind: "unchecked", alias: "pepe.zec" });
    expect(result.moved).toEqual([]);
  });

  it("asks nothing for recipients that are not contacts saved from a name", async () => {
    const resolve = jest.fn();
    await recheckZnsContacts(
      [row("u1bob"), row("u1stranger")],
      [bob, pepe],
      ServerChainNameEnum.testChainName,
      resolve,
    );
    await recheckZnsContacts([row("u1bob"), row("u1stranger")], [bob, pepe], MAIN, resolve);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("asks each name once however many recipients pay it", async () => {
    const resolve = jest.fn(async () => ({ ok: true as const, address: "u1old" }));
    await recheckZnsContacts([row("u1old"), row("u1old")], [pepe], MAIN, resolve);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("looks a name typed in the form up again, though it is no contact", async () => {
    const toaddr = row("u1shown", "alice.zcash");
    const result = await recheckZnsContacts([toaddr], [], MAIN, async () => ({ ok: true, address: "u1now" }));
    expect(result.checks[toaddr.id]).toEqual({
      kind: "changed",
      alias: "alice.zcash",
      previous: "u1shown",
      typed: true,
    });
    expect(result.moved).toEqual([{ id: toaddr.id, alias: "alice.zcash", address: "u1now" }]);
  });

  it("calls an answer from a stalled registry unchecked, and still shows a change it knows of", async () => {
    const at = (syncedHeight: number, address = "u1old") =>
      recheckZnsContacts([row("u1old")], [pepe], MAIN, async () => ({ ok: true, address, syncedHeight }), 10, 100);
    expect(Object.values((await at(98)).checks)).toEqual([]);
    expect(Object.values((await at(97)).checks)).toEqual([{ kind: "unchecked", alias: "pepe.zec" }]);
    expect(Object.values((await at(97, "u1new")).checks)).toMatchObject([{ kind: "changed" }]);
  });

  it("stops the payment for an expired name and for an unclear record", async () => {
    for (const [reason, key] of [
      ["expired", "zns-check.stop-expired"],
      ["ambiguous", "zns-check.stop-unclear"],
    ] as const) {
      const result = await recheckZnsContacts([row("u1old")], [pepe], MAIN, async () => ({ ok: false, reason }));
      expect(result.stopped).toEqual({ key, params: { name: "pepe.zec" } });
    }
  });
});

describe("namePins", () => {
  it("pins every recipient reached by name to the address shown, and no plain address", () => {
    const contact = row("u1old");
    const typed = row("u1shown", "Alice.zcash");
    const moved = row("u1new", "pepe.zcash");
    const pins = namePins([contact, typed, moved, row("u1bob"), row("u1plain")], [pepe, bob], MAIN, {
      [typed.id]: { kind: "unchecked", alias: "Alice.zcash" },
    });
    expect(pins).toEqual([
      { alias: "pepe.zec", name: "pepe", address: "u1old", unchecked: false },
      { alias: "Alice.zcash", name: "alice", address: "u1shown", unchecked: true },
      { alias: "pepe.zec", name: "pepe", address: "u1new", unchecked: false },
    ]);
  });
});
