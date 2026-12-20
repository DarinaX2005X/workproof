import React from "react";
import { act, fireEvent, render, screen, waitFor } from "../../test-utils";
import WorkproofReview from "./LocalReview";
import { peekRequest, RETRY_MS } from "./guard";
import {
  InfoClass,
  ServerChainNameEnum,
  ValueTransferClass,
  ValueTransferKindEnum,
  ValueTransferStatusEnum,
} from "../appstate";

jest.mock("../../electronBridge");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { clipboard, ipcRenderer, native } = require("../../electronBridge");

const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"),
  useNavigate: () => mockNavigate,
}));

const address = "utest1" + "q".repeat(100);
const binding = { priorAddress: address, priorTxid: "a".repeat(64), priorHeight: 90 };
const memo = "WP1:" + "3".repeat(32);
const terms = { chain: "test", title: "Search UI", amountZat: "18000000", memo };
const request = { ...terms, kind: "workproof.request.v1", name: "ari" };
const statement = { kind: "workproof.binding.v1", chain: "test", name: "ari", ...binding };

const infoOf = (patch: Partial<InfoClass> = {}) =>
  Object.assign(new InfoClass(), {
    chainName: "test",
    serverUri: "https://testnet.example:443",
    currencyName: "TAZ",
    latestBlock: 100,
    walletHeight: 100,
    ...patch,
  });
const wallet = { id: 1, fileName: "w", uri: "https://testnet.example:443", chain_name: "test" } as any;
const contextOf = (patch: object = {}) => ({ currentWallet: wallet, info: infoOf(), discreet: false, ...patch }) as any;

type Reply = object | ((input: any) => object);
/** Answers each registry question in turn, then keeps giving the last answer. */
const registry = (...replies: Reply[]) => {
  const asked: { channel: string; input: any }[] = [];
  (ipcRenderer.invoke as jest.Mock).mockImplementation(async (channel: string, input: any) => {
    if (!channel.startsWith("workproof:zns")) return undefined;
    asked.push({ channel, input });
    const reply = replies.length > 1 ? replies.shift()! : replies[0];
    return typeof reply === "function" ? reply(input) : reply;
  });
  return asked;
};
const seen = () => ({ observedAt: Date.now(), syncedHeight: 100 });
const observed = () => ({ ok: true, state: "observed", ...binding, ...seen() });
const matched = () => ({ ok: true, state: "matched", ...seen() });

const paste = (value: unknown) =>
  fireEvent.change(screen.getByLabelText("Or paste Workproof JSON here"), {
    target: { value: typeof value === "string" ? value : JSON.stringify(value) },
  });
const jsonFile = (value: unknown) => {
  const bytes = new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
  const file = new File([bytes], "file.json", { type: "application/json" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes });
  return file;
};
/** Lets the answers already on their way arrive. */
const settle = () => act(async () => void (await Promise.resolve()));
const load = async (label: RegExp, value: unknown) => {
  fireEvent.change(screen.getByLabelText(label, { selector: "input" }), { target: { files: [jsonFile(value)] } });
  await settle();
};
const press = async (name: RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
};
const agree = () => fireEvent.click(screen.getByRole("checkbox"));

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: () => "f".repeat(36) });
});
afterEach(() => jest.useRealTimers());

describe("Reviewing a request in History", () => {
  it("shows the record, waits for a person to confirm it, checks again and hands it to Send", async () => {
    const asked = registry(observed, matched);
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    paste(request);
    await press(/Look up testnet destination/);
    expect(screen.getByText(address)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Recheck confirmed destination/ })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Continue to Send/ })).not.toBeInTheDocument();

    agree();
    await press(/Recheck confirmed destination/);
    expect(screen.getByText(/registry matched at height 100/)).toBeInTheDocument();
    await press(/Continue to Send/);

    expect(asked.map(({ channel }) => channel)).toEqual(["workproof:zns-snapshot", "workproof:zns-recheck"]);
    expect(asked[1].input).toEqual({ chain: "test", name: "ari", ...binding, minHeight: 98 });
    expect(mockNavigate).toHaveBeenCalledWith("/send", { state: { workproof: "f".repeat(36) } });
    expect(peekRequest("f".repeat(36))).toMatchObject({ binding, server: wallet.uri, height: 100 });
  });

  it("starts from the freelancer's wallet file and never shows the registry's first answer as theirs", async () => {
    const asked = registry(matched);
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    paste(request);
    await load(/Load the freelancer's wallet file/, statement);
    expect(screen.getByText("Destination from the freelancer's wallet file")).toBeInTheDocument();
    expect(screen.getByText(address)).toBeInTheDocument();
    agree();
    await press(/Recheck confirmed destination/);
    expect(asked).toHaveLength(1);
    expect(asked[0].input).toMatchObject(binding);
    expect(screen.getByRole("button", { name: /Continue to Send/ })).toBeEnabled();
  });

  it("opens the file picker from a button and loads the request it returns", async () => {
    registry(observed);
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    const opened = jest.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Choose a Workproof JSON file" }));
    expect(opened).toHaveBeenCalledTimes(1);
    opened.mockRestore();
    await load(/Choose a Workproof JSON file/, request);
    expect(screen.getByText("Search UI · 0.18 TAZ")).toBeInTheDocument();
    await load(/Choose a Workproof JSON file/, "x".repeat(9000));
    expect(screen.getByRole("alert")).toHaveTextContent(/Expected a valid testnet Workproof file/);
  });

  it("refuses a wallet file for another name, a request used as one, and a malformed one", async () => {
    registry(observed);
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    paste(request);
    await load(/Load the freelancer's wallet file/, { ...statement, name: "mika" });
    expect(screen.getByText("This file is for mika.zcash, but the request pays ari.zcash.")).toBeInTheDocument();
    for (const wrong of [request, "{", { ...statement, chain: "main" }, { ...statement, note: "x" }]) {
      await load(/Load the freelancer's wallet file/, wrong);
      expect(screen.getByText(/not a testnet name file/)).toBeInTheDocument();
    }
    expect(screen.queryByText(address)).not.toBeInTheDocument();
  });

  it.each([
    ["a changed address", { reason: "changed", what: "address" }, /now leads to a different address/],
    [
      "a transferred or renewed registration",
      { reason: "changed", what: "registration" },
      /registration of ari.zcash changed/,
    ],
    ["an expired name", { reason: "expired" }, /registration of ari.zcash has expired/],
    ["a released name", { reason: "not-found" }, /ari.zcash is no longer registered/],
  ])("closes the request on %s and says so", async (_what, reply, words) => {
    const asked = registry({ ok: false, ...reply });
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    paste({ ...request, ...binding });
    agree();
    await press(/Recheck confirmed destination/);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Recheck confirmed destination/ })).toBeDisabled();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(asked).toHaveLength(1);
  });

  it("waits for a registry one block behind, says so, and then matches", async () => {
    jest.useFakeTimers();
    const asked = registry({ ok: false, reason: "behind", syncedHeight: 97 }, matched);
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    paste({ ...request, ...binding });
    agree();
    await press(/Recheck confirmed destination/);
    expect(screen.getByText("Waiting for the name registry to reach block 98.")).toBeInTheDocument();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(RETRY_MS);
    });
    expect(screen.getByText(/registry matched at height 100/)).toBeInTheDocument();
    expect(asked).toHaveLength(2);
  });

  it.each([
    ["is down", { ok: false, reason: "network" }],
    ["answers nonsense", { ok: true, state: "matched" }],
    ["answers nothing", {}],
  ])("gives up after a limited wait when the registry %s, and can be asked again", async (_what, reply) => {
    jest.useFakeTimers();
    const asked = registry(reply);
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    paste({ ...request, ...binding });
    agree();
    await press(/Recheck confirmed destination/);
    expect(screen.getByText(/not answering. Trying again/)).toBeInTheDocument();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText(/could not confirm ari.zcash in time/)).toBeInTheDocument();
    expect(asked.length).toBeLessThanOrEqual(11);
    expect(screen.getByRole("button", { name: /Recheck confirmed destination/ })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Continue to Send/ })).not.toBeInTheDocument();
  });

  it("does not read a malformed, mainnet or altered file", () => {
    registry(observed);
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    for (const wrong of [
      "{",
      { ...request, chain: "main" },
      { ...request, amountZat: "0.18" },
      { ...request, extra: 1 },
    ]) {
      paste(wrong);
      expect(screen.getByRole("alert")).toHaveTextContent(/Expected a valid testnet Workproof file/);
      expect(screen.queryByRole("button", { name: /Look up testnet destination/ })).not.toBeInTheDocument();
    }
  });

  it("appears only in an open testnet wallet", () => {
    for (const patch of [
      { discreet: true },
      { currentWallet: null },
      { currentWallet: { ...wallet, chain_name: ServerChainNameEnum.mainChainName } },
      { info: infoOf({ chainName: ServerChainNameEnum.mainChainName }) },
    ]) {
      const { unmount } = render(<WorkproofReview />, { contextOverrides: contextOf(patch) });
      expect(screen.queryByText("Workproof · Review a testnet request")).not.toBeInTheDocument();
      unmount();
    }
  });
});

describe("Comparing a received payment", () => {
  const acceptance = { ...terms, kind: "workproof.acceptance.v1", accepted: true };
  const received = (patch: Partial<ValueTransferClass> = {}) =>
    Object.assign(
      {},
      {
        type: ValueTransferKindEnum.received,
        txid: "b".repeat(64),
        amount: 0.18,
        memos: [memo],
        status: ValueTransferStatusEnum.confirmed,
        confirmations: 5,
        blockheight: 96,
        poolsReceived: ["ironwood"],
        ...patch,
      },
    ) as ValueTransferClass;

  const compare = (transfer: ValueTransferClass, value: unknown = acceptance, patch: object = {}) => {
    const view = render(<WorkproofReview transfer={transfer} />, {
      contextOverrides: contextOf({ valueTransfers: [transfer], ...patch }),
    });
    paste(value);
    return view;
  };

  it("matches the exact amount and memo", () => {
    compare(received());
    expect(screen.getByText("Amount and payment label match the terms")).toBeInTheDocument();
    expect(screen.getByText(/Workproof does not learn the answer/)).toBeInTheDocument();
  });

  it("names both amounts when one zatoshi differs, and matches again with the original terms", () => {
    compare(received(), { ...acceptance, amountZat: "18000001" });
    expect(screen.getByText("Expected 0.18000001 TAZ. Received 0.18 TAZ.")).toBeInTheDocument();
    paste(acceptance);
    expect(screen.getByText("Amount and payment label match the terms")).toBeInTheDocument();
    expect(screen.queryByText(/does not match/)).not.toBeInTheDocument();
  });

  it("names the label that was expected and the one that arrived", () => {
    const other = "WP1:" + "4".repeat(32);
    const { unmount } = compare(received({ memos: [other] }));
    expect(screen.getByText(`Expected ${memo}. Received ${other}.`)).toBeInTheDocument();
    unmount();
    compare(received({ memos: [] }));
    expect(screen.getByText("This payment has no label")).toBeInTheDocument();
    expect(screen.getByText(`The terms expect ${memo}.`)).toBeInTheDocument();
  });

  it.each([
    ["one zatoshi more", received(), { ...acceptance, amountZat: "18000001" }, /amount does not match the terms/],
    ["another memo", received({ memos: ["WP1:" + "4".repeat(32)] }), acceptance, /label does not match the terms/],
    ["two confirmations", received({ confirmations: 2 }), acceptance, /has 2 of the 3 confirmations/],
    ["a transparent pool", received({ poolsReceived: ["transparent"] as any }), acceptance, /one shielded pool/],
  ])("refuses %s", (_what, transfer, value, words) => {
    compare(transfer, value);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByText(/label match the terms/)).not.toBeInTheDocument();
  });

  it("asks for a sync when the wallet is behind", () => {
    compare(received(), acceptance, { info: infoOf({ latestBlock: 101 }) });
    expect(screen.getByText(/has not finished syncing/)).toBeInTheDocument();
  });
});

describe("Saving a name file in the freelancer's wallet", () => {
  const find = async (name = "ari.zcash") => {
    fireEvent.change(screen.getByLabelText("Your ZNS name"), { target: { value: name } });
    await press(/Look up my name/);
  };

  it("saves the name, address and registration in the form the client's review reads", async () => {
    registry(observed);
    native.check_my_address.mockResolvedValue(JSON.stringify({ is_wallet_address: true }));
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    await find("Ari.ZCASH ");
    expect(native.check_my_address).toHaveBeenCalledWith(address);
    expect(screen.getByText("ari.zcash leads to an address of this wallet.")).toBeInTheDocument();
    expect(screen.getByText(/It is not signed/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Copy as text/ }));
    expect(JSON.parse(clipboard.writeText.mock.calls[0][0])).toEqual(statement);

    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe("workproof-name-ari.json");
      expect(JSON.parse(decodeURIComponent(this.href.split(",")[1]))).toEqual(statement);
    });
    fireEvent.click(screen.getByRole("button", { name: /Save file/ }));
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it("saves nothing for a name that pays another wallet, or that could not be checked", async () => {
    registry(observed);
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    native.check_my_address.mockResolvedValue(JSON.stringify({ is_wallet_address: false }));
    await find();
    expect(screen.getByText(/not in this wallet, so there is no file/)).toBeInTheDocument();
    native.check_my_address.mockRejectedValue(new Error("no wallet"));
    await find();
    expect(screen.getByText(/could not check the address/)).toBeInTheDocument();
    registry({ ok: false, reason: "not-found" });
    await find();
    expect(screen.getByText(/ari.zcash is no longer registered/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save file/ })).not.toBeInTheDocument();
  });

  it("forgets the result as soon as the name is edited", async () => {
    registry(observed);
    native.check_my_address.mockResolvedValue(JSON.stringify({ is_wallet_address: true }));
    render(<WorkproofReview />, { contextOverrides: contextOf() });
    await find();
    fireEvent.change(screen.getByLabelText("Your ZNS name"), { target: { value: "mika" } });
    await waitFor(() => expect(screen.queryByRole("button", { name: /Save file/ })).not.toBeInTheDocument());
  });
});
