import { useContext, useRef } from "react";
import { ContextApp } from "../../context/ContextAppState";

/**
 * What this wallet's server last said about itself.
 *
 * A server that does not answer leaves `info` at its defaults, which read as
 * another network. Taken at face value, one lost connection would look like a
 * change of network and end a review for good, so the last answer stands and
 * `answered` says that there is no current one.
 */
export function useServer() {
  const { info, currentWallet } = useContext(ContextApp);
  const wallet = JSON.stringify([currentWallet?.id, currentWallet?.fileName, currentWallet?.uri]);
  const last = useRef({ wallet: "", chain: "", server: "", currency: "", height: 0 });
  const answered = !info.error && !!info.serverUri;
  if (answered) {
    last.current = {
      wallet,
      chain: info.chainName,
      server: info.serverUri,
      currency: info.currencyName,
      height: Math.max(info.latestBlock, info.walletHeight),
    };
  }
  const { chain, server, currency, height } =
    last.current.wallet === wallet ? last.current : { chain: "", server: "", currency: "", height: 0 };
  return { answered, server, height, test: chain === "test" && currency === "TAZ", chain };
}
