import React, { useContext, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import routes from "../../constants/routes.json";
import { lifetimeMs, PaymentStopped, reviewName, stageRequest, type Notice } from "./guard";
import { ContextApp } from "../../context/ContextAppState";
import { ipcRenderer } from "../../electronBridge";
import { useI18n } from "../../i18n/i18n";
import type { ValueTransferClass } from "../appstate";
import Button from "../ui/Button";
import {
  bindingOf,
  maxBytes,
  parseImport,
  parseStatement,
  reconcile,
  taz,
  type Acceptance,
  type Binding,
  type Request,
} from "./reconcile";
import ShareName from "./ShareName";
import { useServer } from "./useServer";
import styles from "./LocalReview.module.css";

type Props = { transfer?: ValueTransferClass };

/** A small text file as typed into the box, or nothing when it is not one. */
async function readText(file: File): Promise<string | undefined> {
  if (file.size === 0 || file.size > maxBytes) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return undefined;
  }
}

/** A button for a file that is read at once, so no picker is left saying that nothing was chosen. */
function FileButton({ label, onFile }: { label: string; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button variant="secondary" onClick={() => input.current?.click()}>
        {label}
      </Button>
      <input
        ref={input}
        hidden
        type="file"
        accept=".json,application/json"
        aria-label={label}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}

function RequestReview({ request }: { request: Request }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { currentWallet, readOnly } = useContext(ContextApp);
  const { server, height } = useServer();
  const [verified, setVerified] = useState<{ height: number; at: number }>();
  const [pin, setPin] = useState<Binding | undefined>(request.binding);
  const [source, setSource] = useState<"provided" | "snapshot" | "from-file">("provided");
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const revision = useRef(0);
  useEffect(
    () => () => {
      revision.current += 1;
    },
    [],
  );

  async function check() {
    if (busy || changed || (pin && !confirmed)) return;
    const current = ++revision.current;
    const alive = () => {
      if (current !== revision.current) throw new PaymentStopped("workproof.stop-replaced");
    };
    const onWait = (notice?: Notice) => {
      if (current === revision.current) setStatus(notice);
    };
    setVerified(undefined);
    setStatus(undefined);
    setBusy(true);
    const channel = pin ? "workproof:zns-recheck" : "workproof:zns-snapshot";
    try {
      const result = await reviewName(
        request.name + ".zcash",
        height,
        (minHeight) => ipcRenderer.invoke(channel, { chain: "test", name: request.name, ...pin, minHeight }),
        { alive, onWait },
      );
      if (pin && result.state === "matched") {
        setVerified({ height: result.syncedHeight, at: result.observedAt });
        setStatus({
          key: "workproof.observed",
          params: { height: result.syncedHeight, time: new Date(result.observedAt).toLocaleTimeString() },
        });
      } else if (!pin && result.state === "observed" && bindingOf(result)) {
        setPin(bindingOf(result));
        setSource("snapshot");
      } else {
        setStatus({ key: "workproof.unavailable" });
      }
    } catch (error) {
      if (current !== revision.current) return;
      const stopped = error instanceof PaymentStopped ? error : undefined;
      if (stopped?.final) {
        setChanged(true);
        setConfirmed(false);
      }
      setStatus(stopped?.notice ?? { key: "workproof.unavailable" });
    } finally {
      if (current === revision.current) setBusy(false);
    }
  }

  async function loadStatement(file: File) {
    const current = ++revision.current;
    setBusy(false);
    setStatus(undefined);
    const statement = parseStatement((await readText(file)) ?? "");
    if (current !== revision.current) return;
    if (!statement) return setStatus({ key: "workproof.statement-invalid" });
    if (statement.name !== request.name) {
      return setStatus({ key: "workproof.statement-other", params: { name: statement.name, expected: request.name } });
    }
    setPin(bindingOf(statement));
    setSource("from-file");
    setConfirmed(false);
    setVerified(undefined);
  }

  return (
    <>
      <strong>{request.name}.zcash</strong>
      {!request.binding && !changed && (
        <FileButton label={t("workproof.statement-load")} onFile={(file) => void loadStatement(file)} />
      )}
      <p>{t("workproof.privacy")}</p>
      {pin && (
        <>
          <div>{t("workproof." + source)}</div>
          <code>{pin.priorAddress}</code>
          <div>{t("workproof.record", { height: pin.priorHeight })}</div>
          <code>{pin.priorTxid}</code>
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy || changed}
              onChange={(event) => {
                setConfirmed(event.target.checked);
                setVerified(undefined);
                setStatus(undefined);
              }}
            />
            {t("workproof.confirm")}
          </label>
        </>
      )}
      <Button variant="secondary" busy={busy} disabled={changed || (!!pin && !confirmed)} onClick={check}>
        {t(pin ? "workproof.recheck" : "workproof.lookup")}
      </Button>
      <div role="status">{status && t(status.key, status.params)}</div>
      {verified && confirmed && pin && currentWallet && !readOnly && (
        <Button
          variant="primary"
          onClick={() => {
            if (Date.now() - verified.at >= lifetimeMs || Date.now() < verified.at) {
              setVerified(undefined);
              setStatus({ key: "workproof.old-check" });
              return;
            }
            const token = crypto.randomUUID();
            const { id, chain_name, uri, fileName } = currentWallet;
            stageRequest({
              request,
              binding: pin,
              wallet: { id, chain_name, uri, fileName },
              server,
              token,
              height: verified.height,
              issuedAt: verified.at,
            });
            navigate(routes.SEND, { state: { workproof: token } });
          }}
        >
          {t("workproof.continue")}
        </Button>
      )}
    </>
  );
}

/** What this wallet found, and for a mismatch the value that differs. The answer stays on this screen. */
function Comparison({ transfer, claim }: { transfer: ValueTransferClass; claim: Acceptance }) {
  const { t } = useI18n();
  const { valueTransfers, info, fetchError } = useContext(ContextApp);
  const outcome =
    fetchError?.error || info.error
      ? "unsynced"
      : reconcile(info.chainName, transfer, valueTransfers, claim, info.walletHeight, info.latestBlock);
  const label = transfer.memos?.[0] ?? "";
  const notes: { [outcome: string]: { [name: string]: string | number } } = {
    matched: {},
    unsynced: {},
    ambiguous: {},
    pending: { count: Math.min(2, Math.max(0, transfer.confirmations || 0)) },
    missing: { expected: claim.memo },
    different: { expected: claim.memo, received: label.length > 80 ? label.slice(0, 80) + "…" : label },
    amount: { expected: taz(claim.amountZat), received: taz(String(Math.round(transfer.amount * 1e8))) },
  };
  return (
    <div role="status" className={styles.answer} data-outcome={outcome}>
      <strong>{t("workproof." + outcome)}</strong>
      {notes[outcome] && <p>{t("workproof." + outcome + "-note", notes[outcome])}</p>}
    </div>
  );
}

function LocalReview({ transfer }: Props) {
  const { t } = useI18n();
  const [raw, setRaw] = useState("");
  const [version, setVersion] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const revision = useRef(0);
  useEffect(
    () => () => {
      revision.current += 1;
    },
    [],
  );

  function replace(value: string, error = false) {
    revision.current += 1;
    setVersion(revision.current);
    setRaw(value);
    setInvalid(error);
  }

  async function read(file: File) {
    replace("");
    const current = revision.current;
    const value = await readText(file);
    if (current === revision.current) replace(value ?? "", value === undefined);
  }

  const value = parseImport(raw);
  const valid = value?.kind === (transfer ? "workproof.acceptance.v1" : "workproof.request.v1");
  return (
    <details
      className={styles.review}
      onToggle={(event) => {
        if (!event.currentTarget.open) replace("");
      }}
    >
      <summary>{t(transfer ? "workproof.compare" : "workproof.review")}</summary>
      <div className={styles.body}>
        <p>{t(transfer ? "workproof.local" : "workproof.preflight")}</p>
        <FileButton label={t("workproof.choose")} onFile={(file) => void read(file)} />
        <textarea
          rows={3}
          autoComplete="off"
          spellCheck={false}
          value={raw}
          aria-label={t("workproof.paste")}
          placeholder={t("workproof.paste")}
          onKeyDown={(event) => event.stopPropagation()}
          onChange={(event) => replace(event.target.value)}
        />
        {(invalid || (raw && !valid)) && <div role="alert">{t("workproof.invalid")}</div>}
        {valid && value && (
          <>
            <strong>
              {value.title} · {taz(value.amountZat)}
            </strong>
            <code>{value.memo}</code>
            {!transfer && value.kind === "workproof.request.v1" && <RequestReview key={version} request={value} />}
            {transfer && value.kind === "workproof.acceptance.v1" && (
              <Comparison transfer={transfer} claim={value} />
            )}
          </>
        )}
        {(raw || invalid) && (
          <Button variant="text" onClick={() => replace("")}>
            {t("workproof.clear")}
          </Button>
        )}
      </div>
    </details>
  );
}

/** Never carry an imported file or an outstanding lookup across wallets or transfers. */
export default function WorkproofReview({ transfer }: Props) {
  const { currentWallet, discreet } = useContext(ContextApp);
  const { server, test } = useServer();
  if (discreet || currentWallet?.chain_name !== "test" || !test) return null;
  if (transfer && transfer.type !== "received") return null;
  const key = JSON.stringify([
    currentWallet.id,
    currentWallet.fileName,
    currentWallet.uri,
    server,
    transfer?.txid,
    transfer?.address,
  ]);
  return (
    <>
      <LocalReview key={key} transfer={transfer} />
      {!transfer && <ShareName key={key + "name"} />}
    </>
  );
}
