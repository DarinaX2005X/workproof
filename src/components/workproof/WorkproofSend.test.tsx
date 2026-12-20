import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ContextApp, defaultAppState } from "../../context/ContextAppState";
import { StaticI18n } from "../../i18n/i18n";
import WorkproofSend from "./WorkproofSend";
import { RETRY_MS, stageRequest, type SendGuard } from "./guard";
import { InfoClass, TotalBalanceClass } from "../appstate";

jest.mock("../../electronBridge");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ipcRenderer, native } = require("../../electronBridge");

const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"),
  useNavigate: () => mockNavigate,
}));

const token = "f".repeat(36);
const address = "utest1" + "q".repeat(100);
const binding = { priorAddress: address, priorTxid: "a".repeat(64), priorHeight: 90 };
const memo = "WP1:" + "3".repeat(32);
const request = {
  kind: "workproof.request.v1" as const,
  chain: "test" as const,
  title: "Search UI",
  amountZat: "18000000",
  memo,
  name: "ari",
};
const wallet = { id: 1, fileName: "w", uri: "https://testnet.example:443", chain_name: "test" } as any;
const output = [{ address, amount: 18000000, memo }];

const infoOf = (patch: object = {}) =>
  Object.assign(new InfoClass(), {
    chainName: "test",
    serverUri: wallet.uri,
    currencyName: "TAZ",
    latestBlock: 100,
    walletHeight: 100,
    ...patch,
  });
const baseContext = {
  ...defaultAppState,
  currentWallet: wallet,
  info: infoOf(),
  discreet: false,
  readOnly: false,
  valueTransfers: [],
  totalBalance: Object.assign(new TotalBalanceClass(), {
    totalSpendableBalance: 1,
    confirmedIronwoodBalance: 1,
  }),
  mixnetView: { ...defaultAppState.mixnetView, sendBlocked: false, statusKey: "mixnet.status.off" },
} as any;

type Reply = object | (() => object);
let replies: Reply[];
let asked: any[];
const matched = () => ({ ok: true, state: "matched", observedAt: Date.now(), syncedHeight: 100 });

beforeAll(() => {
  const root = document.createElement("div");
  root.id = "root";
  document.body.appendChild(root);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("react-modal").setAppElement("#root");
});

/** The main process: the registry in turn, then an authorizing device. */
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  replies = [matched];
  asked = [];
  ipcRenderer.invoke.mockImplementation(async (channel: string, input: any) => {
    if (channel === "spend:authorize") return true;
    if (channel !== "workproof:zns-recheck") return undefined;
    asked.push(input);
    const reply = replies.length > 1 ? replies.shift()! : replies[0];
    return typeof reply === "function" ? (reply as () => object)() : reply;
  });
  native.parse_address.mockResolvedValue(
    JSON.stringify({
      status: "success",
      chain_name: "test",
      address_kind: "unified",
      receivers_available: ["orchard"],
    }),
  );
  native.get_spendable_balance_with_address.mockResolvedValue(JSON.stringify({ spendable_balance: 10 ** 8 }));
  native.send.mockResolvedValue(JSON.stringify({ fee: 2000 }));
  native.clear_proposal.mockResolvedValue("");
  native.status_sync = jest.fn().mockResolvedValue("{}");
});
afterEach(() => jest.useRealTimers());

/** Sends as rpc.ts does, with the fee the proposal reports. */
const sending = (fee = 2000) =>
  jest.fn(async (outputs: any, guard: SendGuard) => {
    await guard.beforeProposal!(outputs, wallet);
    await guard.beforeConfirmation(outputs, wallet, fee);
    return "c".repeat(64);
  });

const open = async (sendTransaction: jest.Mock = sending() as jest.Mock, staged = true) => {
  if (staged) {
    stageRequest({ request, binding, wallet, server: wallet.uri, token, height: 98, issuedAt: Date.now() });
  }
  const tree = (patch: object) => (
    <StaticI18n>
      <MemoryRouter>
        <ContextApp.Provider value={{ ...baseContext, ...patch }}>
          <WorkproofSend token={token} sendTransaction={sendTransaction} />
        </ContextApp.Provider>
      </MemoryRouter>
    </StaticI18n>
  );
  const view = render(tree({}));
  await pass(1500);
  const change = async (patch: object) => {
    view.rerender(tree(patch));
    await pass(1);
  };
  return { sendTransaction, change };
};
/** In short steps, so React renders between one timer and the next as it does on screen. */
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 250) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(Math.min(left, 250));
    });
  }
};
const button = (name: RegExp) => screen.getByRole("button", { name });
const press = async (name: RegExp) => {
  fireEvent.click(button(name));
  await pass(1);
};
const confirm = async () => {
  fireEvent.click(screen.getByRole("checkbox"));
  await press(/Review & send/);
  await press(/Confirm & send/);
};

describe("A reviewed Workproof payment", () => {
  it("fixes the recipient, amount and memo, and sends after three matching checks", async () => {
    const { sendTransaction } = await open();
    expect(screen.getByText(address)).toBeInTheDocument();
    expect(screen.getByText(memo)).toBeInTheDocument();
    expect(screen.getByText(/0.18 TAZ · 18000000 zats/)).toBeInTheDocument();
    expect(screen.getByText(/0.00002 TAZ/)).toBeInTheDocument();
    expect(button(/Review & send/)).toBeDisabled();

    await confirm();
    expect(ipcRenderer.invoke).toHaveBeenCalledWith("spend:authorize", token, JSON.stringify(output));
    expect(sendTransaction).toHaveBeenCalledWith(output, expect.objectContaining({ token }));
    expect(asked.map((input) => input.minHeight)).toEqual([98, 100, 100]);
    expect(asked.every((input) => input.name === "ari" && input.priorAddress === address)).toBe(true);
  });

  it("reports no problem behind the confirmation once the payment is out and the balance fell", async () => {
    const { change } = await open();
    await confirm();
    native.get_spendable_balance_with_address.mockResolvedValue(JSON.stringify({ spendable_balance: 1000 }));
    await change({ totalBalance: Object.assign(new TotalBalanceClass(), { totalSpendableBalance: 0.00001 }) });
    await pass(1500);
    await change({ totalBalance: baseContext.totalBalance });
    await pass(1500);
    expect(screen.queryByRole("button", { name: /Check again/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/already handed to the network/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Exceeds/i)).not.toBeInTheDocument();
    await press(/View in History/);
    expect(mockNavigate).toHaveBeenCalledWith("/history");
  });

  it("stays open when a block arrives, and waits for the wallet to read it", async () => {
    const { change } = await open();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button(/Review & send/)).toBeEnabled();
    await change({ info: infoOf({ latestBlock: 101 }) });
    expect(screen.getByText("Waiting for your wallet to reach block 101.")).toBeInTheDocument();
    expect(button(/Review & send/)).toBeDisabled();
    await change({ info: infoOf({ latestBlock: 101, walletHeight: 101 }) });
    expect(button(/Review & send/)).toBeEnabled();
  });

  it("stays open when the server does not answer for a while", async () => {
    const { change } = await open();
    await change({ info: new InfoClass("Error: offline") });
    expect(screen.getByText("Waiting for your wallet's server to answer.")).toBeInTheDocument();
    await change({});
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(address)).toBeInTheDocument();
  });

  it("waits for a late registry before the fee, then prices the payment", async () => {
    replies = [{ ok: false, reason: "behind", syncedHeight: 97 }, matched];
    await open();
    expect(screen.getByText("Waiting for the name registry to reach block 98.")).toBeInTheDocument();
    expect(screen.queryByText(/0.00002 TAZ/)).not.toBeInTheDocument();
    await pass(RETRY_MS);
    expect(screen.getByText(/0.00002 TAZ/)).toBeInTheDocument();
  });

  it("waits for the registry during the send, in view, and then goes on", async () => {
    replies = [matched, matched, { ok: false, reason: "behind", syncedHeight: 99 }, matched];
    const { sendTransaction } = await open();
    await confirm();
    expect(screen.getByText("Checking the name once more")).toBeInTheDocument();
    expect(screen.getByText("Waiting for the name registry to reach block 100.")).toBeInTheDocument();
    expect(screen.getByText("Nothing has been sent yet.")).toBeInTheDocument();
    await pass(RETRY_MS);
    expect(screen.queryByText("Checking the name once more")).not.toBeInTheDocument();
    await expect(sendTransaction.mock.results[0].value).resolves.toBe("c".repeat(64));
  });

  it("gives up on a registry that is down, sends nothing, and can try again", async () => {
    replies = [{ ok: false, reason: "network" }];
    const { sendTransaction } = await open();
    expect(screen.getByText("The name registry is not answering. Trying again.")).toBeInTheDocument();
    await pass(60_000);
    expect(screen.getByText(/could not confirm ari.zcash in time/)).toBeInTheDocument();
    expect(button(/Review & send/)).toBeDisabled();
    replies = [matched];
    await press(/Check again/);
    await pass(1500);
    expect(screen.getByText(/0.00002 TAZ/)).toBeInTheDocument();
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ["a changed address", { reason: "changed", what: "address" }, /now leads to a different address/],
    ["a transferred registration", { reason: "changed", what: "registration" }, /registration of ari.zcash changed/],
    ["an expired name", { reason: "expired" }, /registration of ari.zcash has expired/],
    ["a released name", { reason: "not-found" }, /ari.zcash is no longer registered/],
  ])("stops right before the broadcast on %s, and closes the request", async (_what, reply, words) => {
    replies = [matched, matched, { ok: false, ...reply }];
    const { sendTransaction } = await open();
    await confirm();
    await expect(sendTransaction.mock.results[0].value).rejects.toMatchObject({ name: "PaymentStopped" });
    expect(screen.getByRole("alert")).toHaveTextContent(words);
    expect(screen.getByText("Nothing was sent.")).toBeInTheDocument();
    await press(/Back to Send/);
    expect(screen.getByRole("alert")).toHaveTextContent(words);
    expect(screen.queryByRole("button", { name: /Review & send/ })).not.toBeInTheDocument();
  });

  it("closes at once when the first check finds a change", async () => {
    replies = [{ ok: false, reason: "changed", what: "address" }];
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(/now leads to a different address/);
    expect(native.send).not.toHaveBeenCalled();
  });

  it("stops when the address itself can no longer receive the memo", async () => {
    await open();
    native.parse_address.mockResolvedValue(JSON.stringify({ status: "success", chain_name: "main" }));
    await confirm();
    expect(screen.getByRole("alert")).toHaveTextContent(/cannot receive this payment any more/);
  });

  it("returns to the review when the network fee changed, and asks for the new one to be read", async () => {
    await open(sending(3000) as jest.Mock);
    await confirm();
    expect(screen.getByRole("alert")).toHaveTextContent(/network fee changed/);
    await press(/Back to Send/);
    await pass(1500);
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(button(/Review & send/)).toBeDisabled();
  });

  it("refuses another amount than the one reviewed", async () => {
    const tampered = jest.fn(async (outputs: any, guard: SendGuard) => {
      await guard.beforeProposal!([{ ...outputs[0], amount: 18000001 }], wallet);
      return "never";
    });
    await open(tampered as jest.Mock);
    await confirm();
    expect(screen.getByRole("alert")).toHaveTextContent(/amount or memo no longer matches/);
  });

  it.each([
    ["another wallet", { currentWallet: { ...wallet, id: 2 } }],
    ["another server", { info: infoOf({ serverUri: "https://other.example:443" }) }],
    ["another network", { info: infoOf({ chainName: "main" }) }],
    ["a wallet that can only view", { readOnly: true }],
  ])("closes for good with %s", async (_what, patch) => {
    const { change } = await open();
    await change(patch);
    expect(screen.getByRole("alert")).toHaveTextContent(/wallet, its server or the network changed/);
    await change({});
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(address)).not.toBeInTheDocument();
  });

  it("refuses a request whose memo is already in history", async () => {
    const { change } = await open();
    await change({ valueTransfers: [{ memos: [memo] }] });
    expect(screen.getByRole("alert")).toHaveTextContent(/already in wallet history/);
  });

  it("hides the request in discreet mode and keeps it open", async () => {
    const { change } = await open();
    await change({ discreet: true });
    expect(screen.getByText(/Turn off discreet mode/)).toBeInTheDocument();
    expect(screen.queryByText(address)).not.toBeInTheDocument();
    await change({});
    expect(screen.getByText(address)).toBeInTheDocument();
  });

  it("does not reopen from a link alone, or twice from one review", async () => {
    await open(undefined, false);
    expect(screen.getByRole("alert")).toHaveTextContent(/no longer open/);
    await waitFor(() => expect(native.send).not.toHaveBeenCalled());
  });
});
