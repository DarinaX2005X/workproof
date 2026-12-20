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
import {
  consumeRequest,
  createReview,
  peekRequest,
  sameSession,
  type Handoff,
  type Notice,
  type SendGuard,
  type State,
} from "./guard";
import { taz } from "./reconcile";
import { useServer } from "./useServer";
import styles from "./LocalReview.module.css";

interface Props {
  token: string;
  sendTransaction: (outputs: SendManyJsonType[], guard: SendGuard) => Promise<string>;
}

/**
 * One reviewed request, with its recipient, amount and memo fixed. The screen
 * waits out whatever passes by itself, and closes only when the request can no
 * longer be what was reviewed.
 */
export default function WorkproofSend({ token, sendTransaction }: Props) {
  const [draft] = useState(() => peekRequest(token));
  const [over, setOver] = useState<Notice | undefined>(draft ? undefined : { key: "workproof.expired" });
  const [sending, setSending] = useState(false);
  const { currentWallet, info, discreet, readOnly, mixnetView, valueTransfers } = useContext(ContextApp);
  const server = useServer();
  const { t } = useI18n();
  const navigate = useNavigate();
  const cancel = () => navigate(routes.HISTORY, { replace: true });

  let pause: Notice | undefined;
  if (discreet) pause = { key: "workproof.wait-discreet" };
  else if (!server.answered) pause = { key: "workproof.wait-offline" };
  else if (info.latestBlock > info.walletHeight) {
    pause = { key: "workproof.wait-wallet", params: { height: info.latestBlock } };
  } else if (mixnetView.sendBlocked) pause = { key: "workproof.wait-nym" };
  const state: State = {
    wallet: currentWallet,
    chain: server.server ? server.chain : "test",
    server: server.server || (draft?.server ?? ""),
    height: server.height || (draft?.height ?? 0),
    pause,
  };

  const switched = !!draft && (readOnly || !sameSession(draft, state));
  const duplicate = !!draft && valueTransfers.some((transfer) => transfer.memos?.includes(draft.request.memo));
  // A send under way keeps its progress on screen. Its own transfer appears in
  // history then, and the guard still refuses any other wallet or server.
  const ended: Notice | undefined = switched
    ? { key: "workproof.stop-switched" }
    : duplicate
      ? { key: "workproof.duplicate" }
      : undefined;
  const endedKey = sending ? undefined : ended?.key;
  useLayoutEffect(() => {
    consumeRequest(token);
    if (endedKey) setOver((before) => before ?? { key: endedKey });
  }, [token, endedKey]);

  const closing = over ?? (sending ? undefined : ended);
  return (
    <Screen title={t("send.title")}>
      {draft && !closing ? (
        <LockedSend
          draft={draft}
          state={state}
          cancel={cancel}
          onOver={setOver}
          onSending={setSending}
          sendTransaction={sendTransaction}
        />
      ) : (
        <Card>
          <p role="alert">{closing && t(closing.key, closing.params)}</p>
          <Button variant="secondary" onClick={cancel}>
            {t("history.title")}
          </Button>
        </Card>
      )}
    </Screen>
  );
}

type LockedProps = Pick<Props, "sendTransaction"> & {
  draft: Handoff;
  state: State;
  cancel: () => void;
  onOver: (notice: Notice) => void;
  onSending: (sending: boolean) => void;
};

function LockedSend({ draft, state, cancel, onOver, onSending, sendTransaction }: LockedProps) {
  const { info, totalBalance, discreet } = useContext(ContextApp);
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState<Notice>();
  const [reviewedFee, setReviewedFee] = useState<number>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState<RecipientStatusType>({ valid: false });
  const latest = useRef(state);
  const mounted = useRef(false);
  const confirming = useRef(false);
  useLayoutEffect(() => {
    latest.current = state;
    confirming.current = open;
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [state, open]);
  const [review] = useState(() =>
    createReview(
      draft,
      // A screen that is gone has no wallet, so nothing goes on without it.
      () => (mounted.current ? latest.current : { ...latest.current, wallet: null }),
      async (params) => {
        const result = await ipcRenderer.invoke("workproof:zns-recheck", params);
        if (result?.ok !== true) return result;
        // The address can expire independently of the name registration while a
        // device prompt is open. Repeat Send's receiver check at the fresh tip.
        const receiver = await recipientVerdict({
          to: draft.binding.priorAddress,
          amount: 0,
          fromAmount: 0,
          memo: draft.request.memo,
          chain: ServerChainNameEnum.testChainName,
          tip: result.syncedHeight,
        });
        return receiver.valid && receiver.memoAllowed ? result : { ok: false, reason: "unpayable" };
      },
      { onWait: (notice) => mounted.current && setWaiting(notice) },
    ),
  );
  const [page] = useState(() => {
    const next = new SendPageStateClass();
    Object.assign(next.toaddrs[0], {
      to: draft.binding.priorAddress,
      amount: Number(draft.request.amountZat) / 1e8,
      memo: draft.request.memo,
      label: draft.request.name + ".zcash",
    });
    return next;
  });
  const row = page.toaddrs[0];
  // A closed request leaves this screen, unless the confirmation is still
  // saying why: then it leaves once that is dismissed.
  const [quote] = useState(() => async (outputs: SendManyJsonType[]) => {
    try {
      await review.quote(outputs);
    } catch (reason) {
      const closed = review.closed();
      if (closed && mounted.current && !confirming.current) onOver(closed.notice);
      throw reason;
    }
  });
  const flow = useSendFlow({
    rows: page.toaddrs,
    rowStatuses: { [row.id]: status },
    // This draft never follows a contact, rewrites the destination, or uses the editable form's submit handler.
    replaceRows: () => review.close(),
    followZnsAlias: () => review.close(),
    sendTransaction: async () => {
      throw new Error(t("workproof.expired"));
    },
    beforeQuote: quote,
    quoteAttempt: attempt,
  });
  useEffect(() => {
    let cancelled = false;
    void recipientVerdict({
      to: row.to,
      amount: row.amount,
      memo: row.memo,
      fromAmount: flow.totalAmountAvailable,
      chain: ServerChainNameEnum.testChainName,
      tip: state.height,
    })
      .then((verdict) => {
        if (cancelled) return;
        setStatus({ ...verdict, valid: verdict.valid && verdict.memoAllowed });
        setError(
          verdict.addressError ||
            (!verdict.memoAllowed ? "workproof.stop-unpayable" : verdict.amountError || verdict.memoError || ""),
        );
      })
      .catch(() => {
        if (!cancelled) {
          setStatus({ valid: false });
          setError("workproof.stop-unpayable");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [row, flow.totalAmountAvailable, state.height]);

  const name = draft.request.name + ".zcash";
  const fee = toZats(flow.sendFee);
  const enough = fee > 0 && flow.totalZats + fee <= toZats(totalBalance.totalSpendableBalance);
  const ready = reviewedFee === fee && flow.canReview && enough && !error && !state.pause;
  const currentFee = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    currentFee.current = ready ? fee : undefined;
  }, [ready, fee]);

  // The confirmation speaks for itself while it is open. A payment that went out
  // lowers the balance and ends the request, and neither is a problem to solve.
  const notice = open ? undefined : (state.pause ?? waiting);
  const problem = open
    ? ""
    : flow.batchError || (error ? t(error, { name }) : flow.priced && !enough ? t("sendscreen.over-spendable") : "");

  // Back from the confirmation. A payment that went out ends in History, and a
  // closed request says why. Anything else is checked and priced again.
  const leave = () => {
    const closed = review.closed();
    if (sent) return cancel();
    onSending(false);
    if (closed) return onOver(closed.notice);
    review.reopen();
    setOpen(false);
    setReviewedFee(undefined);
    setAttempt((n) => n + 1);
  };

  if (discreet && !open) {
    return (
      <Card>
        <p role="status">{t("workproof.wait-discreet")}</p>
        <Button variant="quiet" onClick={cancel}>
          {t("cancel")}
        </Button>
      </Card>
    );
  }
  return (
    <Card>
      <div className={styles.body}>
        <strong>
          {draft.request.title} · {name}
        </strong>
        <code>{row.to}</code>
        <div>{t("history.tx-memo")}</div>
        <code>{row.memo}</code>
        <strong>
          {taz(draft.request.amountZat)} · {draft.request.amountZat} zats
        </strong>
        {flow.priced && (
          <div>
            {t("send.network-fee")} · {taz(String(fee))}
          </div>
        )}
        <p>{t("workproof.locked")}</p>
        <p>{t("workproof.privacy")}</p>
        <div role="status">{notice ? t(notice.key, notice.params) : problem}</div>
        {!!flow.batchError && !notice && !open && (
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            {t("workproof.try-again")}
          </Button>
        )}
        <label>
          <input
            type="checkbox"
            disabled={!flow.priced}
            checked={flow.priced && reviewedFee === fee}
            onChange={(event) => setReviewedFee(event.target.checked ? fee : undefined)}
          />
          {t("workproof.reviewed")}
        </label>
        <Button variant="primary" disabled={!ready} busy={flow.pricing} onClick={() => setOpen(true)}>
          {t("sendscreen.review-send")}
        </Button>
        <Button variant="quiet" onClick={cancel}>
          {t("cancel")}
        </Button>
      </div>
      {open && (
        <SendConfirmModal
          sendPageState={page}
          totalBalance={totalBalance}
          info={info}
          sendFee={flow.sendFee}
          currencyName={info.currencyName}
          modalIsOpen={open}
          closeModal={leave}
          workproofToken={draft.token}
          hold={state.pause ?? (ready ? undefined : { key: "workproof.stop-fee" })}
          nameWait={waiting}
          clearToAddrs={() => setSent(true)}
          sendTransaction={async (outputs) => {
            if (!ready || !mounted.current || currentFee.current !== fee) throw new Error(t("workproof.expired"));
            onSending(true);
            return sendTransaction(outputs, review.authorize(fee));
          }}
        />
      )}
    </Card>
  );
}
