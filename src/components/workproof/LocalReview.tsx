import React, { useContext, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import routes from "../../constants/routes.json";
import { lifetimeMs, stageRequest } from "./guard";
import { ContextApp } from "../../context/ContextAppState";
import { ipcRenderer } from "../../electronBridge";
import { useI18n } from "../../i18n/i18n";
import type { ValueTransferClass } from "../appstate";
import Button from "../ui/Button";
import { bindingOf, maxBytes, parseImport, reconcile, taz, type Binding, type Request } from "./reconcile";
import styles from "./LocalReview.module.css";

type Props = { transfer?: ValueTransferClass };

function RequestReview({ request }: { request: Request }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { currentWallet, info, readOnly } = useContext(ContextApp);
  const [verified, setVerified] = useState<{ height: number; at: number }>();
  const [pin, setPin] = useState<Binding | undefined>(request.binding);
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const revision = useRef(0);
  useEffect(() => () => { revision.current += 1; }, []);

  async function check() {
    if (busy || changed || (pin && !confirmed)) return;
    const current = ++revision.current;
    setVerified(undefined);
    setStatus("");
    setBusy(true);
    const input = { chain: "test", name: request.name };
    try {
      const result = pin
        ? await ipcRenderer.invoke("workproof:zns-recheck", { ...input, ...pin })
        : await ipcRenderer.invoke("workproof:zns-snapshot", input);
      if (current !== revision.current) return;
      if (result?.ok !== true) {
        if (result?.reason === "changed" || result?.reason === "expired") {
          setChanged(true);
          setConfirmed(false);
        }
        setStatus(t(result?.reason === "changed" ? "workproof.changed" : "workproof.unavailable"));
      } else if (!pin && result.state === "observed" && bindingOf(result)) {
        setPin(bindingOf(result));
      } else if (pin && result.state === "matched" && Number.isSafeInteger(result.syncedHeight) &&
                 result.syncedHeight >= pin.priorHeight && Number.isSafeInteger(result.observedAt) &&
                 result.observedAt <= Date.now() && Date.now() - result.observedAt < 10000) {
        setVerified({ height: result.syncedHeight, at: result.observedAt });
        setStatus(t("workproof.observed", { height: result.syncedHeight, time: new Date(result.observedAt).toLocaleTimeString() }));
      } else {
        setStatus(t("workproof.unavailable"));
      }
    } catch {
      if (current === revision.current) setStatus(t("workproof.unavailable"));
    } finally {
      if (current === revision.current) setBusy(false);
    }
  }

  return (
    <>
      <strong>{request.name}.zcash</strong>
      <p>{t("workproof.privacy")}</p>
      {pin && (
        <>
          <div>{t(request.binding ? "workproof.provided" : "workproof.snapshot")}</div>
          <code>{pin.priorAddress}</code>
          <div>{t("workproof.record", { height: pin.priorHeight })}</div>
          <code>{pin.priorTxid}</code>
          <label>
            <input type="checkbox" checked={confirmed} disabled={busy || changed}
              onChange={(event) => { setConfirmed(event.target.checked); setVerified(undefined); setStatus(""); }} />
            {t("workproof.confirm")}
          </label>
        </>
      )}
      <Button variant="secondary" busy={busy} disabled={changed || (!!pin && !confirmed)} onClick={check}>
        {t(pin ? "workproof.recheck" : "workproof.lookup")}
      </Button>
      <div role="status">{status}</div>
      {verified && confirmed && pin && currentWallet && !readOnly && (
        <Button variant="primary" onClick={() => {
          if (Date.now() - verified.at >= lifetimeMs || Date.now() < verified.at) {
            setVerified(undefined);
            setStatus(t("workproof.expired"));
            return;
          }
          const token = crypto.randomUUID();
          const { id, chain_name, uri, fileName } = currentWallet;
          stageRequest({ request, binding: pin, wallet: { id, chain_name, uri, fileName },
            server: info.serverUri, token, height: verified.height, issuedAt: verified.at });
          navigate(routes.SEND, { state: { workproof: token } });
        }}>{t("workproof.continue")}</Button>
      )}
    </>
  );
}

function LocalReview({ transfer }: Props) {
  const { t } = useI18n();
  const { valueTransfers, info, fetchError } = useContext(ContextApp);
  const [raw, setRaw] = useState("");
  const [version, setVersion] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const revision = useRef(0);
  useEffect(() => () => { revision.current += 1; }, []);

  function replace(value: string, error = false) {
    revision.current += 1;
    setVersion(revision.current);
    setRaw(value);
    setInvalid(error);
  }

  async function read(file: File) {
    replace("");
    if (file.size === 0 || file.size > maxBytes) return replace("", true);
    const current = revision.current;
    try {
      const value = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (current === revision.current) replace(value);
    } catch {
      if (current === revision.current) replace("", true);
    }
  }

  const value = parseImport(raw);
  const valid = value?.kind === (transfer ? "workproof.acceptance.v1" : "workproof.request.v1");
  return (
    <details className={styles.review} onToggle={(event) => { if (!event.currentTarget.open) replace(""); }}>
      <summary>{t(transfer ? "workproof.compare" : "workproof.review")}</summary>
      <div className={styles.body}>
        <p>{t(transfer ? "workproof.local" : "workproof.preflight")}</p>
        <label>
          {t("workproof.choose")}
          <input type="file" accept=".json,application/json" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void read(file);
          }} />
        </label>
        <textarea rows={3} autoComplete="off" spellCheck={false} value={raw}
          aria-label={t("workproof.paste")} placeholder={t("workproof.paste")}
          onKeyDown={(event) => event.stopPropagation()}
          onChange={(event) => replace(event.target.value)} />
        {(invalid || (raw && !valid)) && <div role="alert">{t("workproof.invalid")}</div>}
        {valid && value && (
          <>
            <strong>{value.title} · {taz(value.amountZat)}</strong>
            <code>{value.memo}</code>
            {!transfer && value.kind === "workproof.request.v1" && (
              <RequestReview key={version} request={value} />
            )}
            {transfer && value.kind === "workproof.acceptance.v1" && (
              <div role="status">
                {t("workproof." + (fetchError?.error || info.error ? "unsynced" :
                  reconcile(info.chainName, transfer, valueTransfers, value, info.walletHeight, info.latestBlock)))}
              </div>
            )}
          </>
        )}
        {(raw || invalid) && <Button variant="text" onClick={() => replace("")}>{t("workproof.clear")}</Button>}
      </div>
    </details>
  );
}

/** Never carry an imported file or an outstanding lookup across wallets or transfers. */
export default function WorkproofReview({ transfer }: Props) {
  const { currentWallet, info, discreet } = useContext(ContextApp);
  if (discreet || currentWallet?.chain_name !== "test" || info.chainName !== "test" || info.currencyName !== "TAZ") return null;
  if (transfer && transfer.type !== "received") return null;
  const key = JSON.stringify([currentWallet.id, currentWallet.fileName, currentWallet.uri, info.serverUri, transfer?.txid, transfer?.address]);
  return <LocalReview key={key} transfer={transfer} />;
}
