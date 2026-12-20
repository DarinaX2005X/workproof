import React, { useContext, useState } from "react";
import { FilesIcon } from "lucide-react";
import { ContextApp } from "../../context/ContextAppState";
import { ipcRenderer } from "../../electronBridge";
import Button from "../ui/Button";

export default function RecordTools() {
  const { currentWallet, info, discreet } = useContext(ContextApp);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (discreet || currentWallet?.chain_name !== "test" || info.chainName !== "test" || info.currencyName !== "TAZ") {
    return null;
  }

  async function openRecords() {
    setBusy(true);
    setFailed(false);
    try {
      const opened = await ipcRenderer.invoke("workproof:records", info.chainName);
      setFailed(opened !== true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Button variant="secondary" size="small" icon={FilesIcon} busy={busy} onClick={openRecords}
        title="Manage testnet records and verify files offline">
        Workproof records
      </Button>
      {failed && <div role="alert">Couldn’t open the offline record tools.</div>}
    </div>
  );
}
