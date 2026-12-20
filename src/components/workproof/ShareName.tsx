import React, { useEffect, useRef, useState } from "react";
import { ipcRenderer, isSandboxed, native } from "../../electronBridge";
import { useI18n } from "../../i18n/i18n";
import { useCopy } from "../common/useCopy";
import Button from "../ui/Button";
import TextField from "../ui/TextField";
import { PaymentStopped, reviewName, type Notice } from "./guard";
import { bindingOf, type Statement } from "./reconcile";
import { useServer } from "./useServer";
import styles from "./LocalReview.module.css";

/** Saves text as a file in the downloads folder, as a QR image is saved. */
function download(text: string, fileName: string) {
  const link = document.createElement("a");
  link.href = `data:application/json;charset=utf-8,${encodeURIComponent(text)}`;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * The freelancer's side of a payment by name. Looks up a name, has this wallet
 * confirm that the address behind it is its own, and writes both into a file a
 * client's review compares with the registry. The file is not signed.
 */
export default function ShareName() {
  const { t } = useI18n();
  const { height } = useServer();
  const { copy } = useCopy();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Notice>();
  const [statement, setStatement] = useState<Statement>();
  const revision = useRef(0);
  useEffect(
    () => () => {
      revision.current += 1;
    },
    [],
  );
  const name = typed
    .trim()
    .toLowerCase()
    .replace(/\.(zcash|zec)$/, "");
  const valid = /^[a-z0-9]{1,62}$/.test(name);

  function edit(value: string) {
    revision.current += 1;
    setTyped(value);
    setBusy(false);
    setStatus(undefined);
    setStatement(undefined);
  }

  async function find() {
    const current = ++revision.current;
    const alive = () => {
      if (current !== revision.current) throw new PaymentStopped("workproof.stop-replaced");
    };
    const tell = (notice?: Notice) => {
      if (current === revision.current) setStatus(notice);
    };
    setBusy(true);
    setStatus(undefined);
    setStatement(undefined);
    try {
      const result = await reviewName(
        name + ".zcash",
        height,
        (minHeight) => ipcRenderer.invoke("workproof:zns-snapshot", { chain: "test", name, minHeight }),
        { alive, onWait: tell },
      );
      const binding = bindingOf(result);
      if (!binding) return tell({ key: "workproof.unavailable" });
      const answer = JSON.parse(await native.check_my_address(binding.priorAddress));
      alive();
      if (answer?.is_wallet_address !== true) return tell({ key: "workproof.name-not-mine", params: { name } });
      setStatement({ kind: "workproof.binding.v1", chain: "test", name, ...binding });
    } catch (error) {
      tell(error instanceof PaymentStopped ? error.notice : { key: "workproof.name-unchecked" });
    } finally {
      if (current === revision.current) setBusy(false);
    }
  }

  const text = statement ? JSON.stringify(statement, null, 2) + "\n" : "";
  return (
    <details
      className={styles.review}
      onToggle={(event) => {
        if (!event.currentTarget.open) edit("");
      }}
    >
      <summary>{t("workproof.name-title")}</summary>
      <div className={styles.body}>
        <p>{t("workproof.name-intro")}</p>
        <TextField
          label={t("workproof.name-field")}
          placeholder="ari.zcash"
          value={typed}
          onChange={(event) => edit(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter" && valid && !busy) void find();
          }}
        />
        <Button variant="secondary" busy={busy} disabled={!valid} onClick={find}>
          {t("workproof.name-find")}
        </Button>
        <div role="status">{status && t(status.key, status.params)}</div>
        {statement && (
          <>
            <div>{t("workproof.name-mine", { name: statement.name })}</div>
            <code>{statement.priorAddress}</code>
            <div>{t("workproof.record", { height: statement.priorHeight })}</div>
            <code>{statement.priorTxid}</code>
            <p>{t("workproof.name-limits")}</p>
            {!isSandboxed && (
              <Button variant="primary" onClick={() => download(text, `workproof-name-${statement.name}.json`)}>
                {t("workproof.name-save")}
              </Button>
            )}
            <Button variant="secondary" onClick={() => copy(text)}>
              {t("workproof.name-copy")}
            </Button>
          </>
        )}
      </div>
    </details>
  );
}
