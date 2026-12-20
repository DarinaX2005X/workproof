import React from "react";
import { act, fireEvent, render, screen } from "../../test-utils";
import RecordTools from "./RecordTools";
import { InfoClass } from "../appstate";

jest.mock("../../electronBridge");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ipcRenderer } = require("../../electronBridge");

const info = Object.assign(new InfoClass(), { chainName: "test", serverUri: "x", currencyName: "TAZ" });
const testnet = { currentWallet: { id: 1, chain_name: "test" } as any, info, discreet: false };
const press = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Workproof records" }));
  await act(async () => void (await Promise.resolve()));
};

describe("Workproof records button", () => {
  it("opens the offline window for this network", async () => {
    ipcRenderer.invoke.mockResolvedValue(true);
    render(<RecordTools />, { contextOverrides: testnet });
    await press();
    expect(ipcRenderer.invoke).toHaveBeenCalledWith("workproof:records", "test");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says so when the window does not open", async () => {
    render(<RecordTools />, { contextOverrides: testnet });
    ipcRenderer.invoke.mockResolvedValue(false);
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent("The offline record tools could not be opened.");
    ipcRenderer.invoke.mockRejectedValue(new Error("no window"));
    await press();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("is absent on mainnet and in discreet mode", () => {
    for (const patch of [{ discreet: true }, { currentWallet: { id: 1, chain_name: "main" } as any }]) {
      const { unmount } = render(<RecordTools />, { contextOverrides: { ...testnet, ...patch } });
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      unmount();
    }
  });
});
