import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ContextApp } from "../../context/ContextAppState";
import routes from "../../constants/routes.json";
import { ipcRenderer } from "../../electronBridge";
import { useI18n } from "../../i18n/i18n";
import { SendPageStateClass, ServerChainNameEnum } from "../appstate";
import SendConfirmModal from "../send/components/SendConfirmModal";
import type SendManyJsonType from "../send/components/SendManyJSONType";
import type RecipientStatusType from "../send/components/RecipientStatusType";
import { recipientVerdict } from "../send/recipientVerdict";
import { toZats, useSendFlow } from "../send/useSendFlow";
import Screen from "../ui/Screen";
import Button from "../ui/Button";
import { Card } from "../ui/Card";
import { consumeRequest, peekRequest, createReview, live, lifetimeMs, sameWallet, type SendGuard, type Handoff } from "./guard";
import { taz } from "./reconcile";
import styles from "./LocalReview.module.css";

interface Props {
  token: string;
  sendTransaction: (outputs: SendManyJsonType[], guard: SendGuard) => Promise<string>;
}

export default function WorkproofSend({ token, sendTransaction }: Props) {
  const [draft] = useState(() => peekRequest(token));
  const [expired, setExpired] = useState(false);
  const [started, setStarted] = useState(false);
  const { currentWallet, info, discreet, readOnly, fetchError, mixnetView, valueTransfers } = useContext(ContextApp);
  const { t } = useI18n();
  const navigate = useNavigate();
  const cancel = () => navigate(routes.HISTORY, { replace: true });
  const state = {
    chain: info.chainName, server: info.serverUri, height: info.latestBlock, wallet: currentWallet,
    ready: !discreet && !readOnly && !fetchError?.error && !info.error && info.currencyName === "TAZ" &&
      !mixnetView.sendBlocked && info.latestBlock === info.walletHeight,
  };
  const usable = draft && !expired && live(draft, state, Date.now());
  const duplicate = draft && valueTransfers.some((transfer) => transfer.memos?.includes(draft.request.memo));
  // Keep upstream progress visible when the new transfer enters history. The
  // guard still fails closed on any stale state before native confirmation.
  const showProgress = started && draft && sameWallet(draft.wallet, currentWallet) &&
    !discreet && info.serverUri === draft.server && info.chainName === "test";
  useLayoutEffect(() => {
    consumeRequest(token);
    if (!usable || duplicate) setExpired(true);
  }, [token, usable, duplicate]);
  useEffect(() => {
    if (!draft) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, draft.issuedAt + lifetimeMs - Date.now()));
    return () => clearTimeout(timer);
  }, [draft]);
  return (
    <Screen title={t("send.title")}>
      {draft && ((usable && !duplicate) || showProgress) ? (
        <LockedSend draft={draft} state={{ ...state, ready: !!usable && !duplicate }} cancel={cancel}
          sendTransaction={(outputs, guard) => {
            setStarted(true);
            return sendTransaction(outputs, guard);
          }} />
      ) : (
        <Card>
          <p role="alert">{t(duplicate ? "workproof.duplicate" : "workproof.expired")}</p>
          <Button variant="secondary" onClick={cancel}>{t("history.title")}</Button>
        </Card>
      )}
    </Screen>
  );
}

type LockedProps = Pick<Props, "sendTransaction"> & {
  draft: Handoff;
  state: Parameters<typeof live>[1];
  cancel: () => void;
};

function LockedSend({ draft, state, cancel, sendTransaction }: LockedProps) {
  const { info, totalBalance } = useContext(ContextApp);
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [reviewedFee, setReviewedFee] = useState<number>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState<RecipientStatusType>({valid:false});
  const latest = useRef(state);
  const mounted = useRef(false);
  useLayoutEffect(() => { latest.current = state; mounted.current = true; return () => { mounted.current = false; }; }, [state]);
  const [review] = useState(() => createReview(
    draft,
    () => ({ ...latest.current, ready: mounted.current && latest.current.ready }),
    async (params) => {
      const result = await ipcRenderer.invoke("workproof:zns-recheck", params);
      if (result?.ok !== true) return result;
      // The UA can expire independently of the name registration while a
      // device prompt is open. Repeat Send's receiver check at the fresh tip.
      const receiver = await recipientVerdict({
        to: draft.binding.priorAddress, amount: 0, fromAmount: 0, memo: draft.request.memo,
        chain: ServerChainNameEnum.testChainName, tip: result.syncedHeight,
      });
      return receiver.valid && receiver.memoAllowed ? result : undefined;
    },
  ));
  const [page] = useState(() => {
    const next = new SendPageStateClass();
    Object.assign(next.toaddrs[0], {
      to: draft.binding.priorAddress, amount: Number(draft.request.amountZat) / 1e8,
      memo: draft.request.memo, label: draft.request.name + ".zcash",
    });
    return next;
  });
  const row = page.toaddrs[0];
  const flow = useSendFlow({
    rows: page.toaddrs, rowStatuses: { [row.id]: status },
    // This draft never follows a contact, rewrites the destination, or uses the editable form's submit handler.
    replaceRows: review.close, followZnsAlias: review.close,
    sendTransaction: async () => { throw new Error(t("workproof.expired")); },
    beforeQuote: review.quote,
  });
  useEffect(() => {
    let cancelled = false;
    void recipientVerdict({
      to: row.to, amount: row.amount, memo: row.memo, fromAmount: flow.totalAmountAvailable,
      chain: ServerChainNameEnum.testChainName, tip: state.height,
    }).then((verdict) => {
      if (cancelled) return;
      setStatus({ ...verdict, valid: verdict.valid && verdict.memoAllowed });
      setError(verdict.addressError || (!verdict.memoAllowed ? "workproof.expired" : verdict.amountError || verdict.memoError || ""));
    }).catch(() => {
      if (!cancelled) { setStatus({valid:false}); setError("workproof.expired"); }
    });
    return () => { cancelled = true; };
  }, [row, flow.totalAmountAvailable, state.height]);

  const fee = toZats(flow.sendFee);
  const enough = fee > 0 && flow.totalZats + fee <= toZats(totalBalance.totalSpendableBalance);
  const ready = reviewedFee === fee && flow.canReview && enough && !error;
  const currentFee = useRef<number | undefined>(undefined);
  useLayoutEffect(() => { currentFee.current = ready ? fee : undefined; }, [ready, fee]);
  return (
    <Card>
      <div className={styles.body}>
        <strong>{draft.request.title} · {draft.request.name}.zcash</strong>
        <code>{row.to}</code>
        <div>{t("history.tx-memo")}</div>
        <code>{row.memo}</code>
        <strong>{taz(draft.request.amountZat)} · {draft.request.amountZat} zats</strong>
        {flow.priced && <div>{t("send.network-fee")} · {taz(String(fee))}</div>}
        <p>{t("workproof.locked")}</p>
        <p>{t("workproof.privacy")}</p>
        <div role="status">{flow.batchError || (error ? t(error) : flow.priced && !enough ? t("sendscreen.over-spendable") : "")}</div>
        <label>
          <input type="checkbox" disabled={!flow.priced} checked={reviewedFee === fee}
            onChange={(event) => setReviewedFee(event.target.checked ? fee : undefined)} />
          {t("workproof.reviewed")}
        </label>
        <Button variant="primary" disabled={!ready} busy={flow.pricing} onClick={() => setOpen(true)}>
          {t("sendscreen.review-send")}
        </Button>
        <Button variant="quiet" onClick={cancel}>{t("cancel")}</Button>
      </div>
      {open && <SendConfirmModal
        sendPageState={page} totalBalance={totalBalance} info={info} sendFee={flow.sendFee}
        currencyName={info.currencyName} modalIsOpen={open} closeModal={cancel}
        workproofToken={draft.token}
        workproofBlocked={!ready}
        clearToAddrs={review.close}
        sendTransaction={(outputs) => {
          if (!ready || !mounted.current || currentFee.current !== fee) throw new Error(t("workproof.expired"));
          return sendTransaction(outputs, review.authorize(fee));
        }}
      />}
    </Card>
  );
}
