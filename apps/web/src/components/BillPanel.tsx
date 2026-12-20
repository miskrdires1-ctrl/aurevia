'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, apiBlob, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { bpsToPercent, formatDate, formatMinor } from '@/lib/format';
import {
  FINANCE_STATUS_TONE,
  methodLabel,
  newIdempotencyKey,
  PAYMENT_REQUEST_STATUS_LABEL,
  type BillDetail,
  type PaymentRequestRow,
  type PaymentRow,
  type ProviderInfo,
} from '@/lib/finance';
import { label, majorToMinor, minorToMajor, orderTypeLabel } from '@/lib/restaurant';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { ErrorState, Field, SkeletonRows, Spinner } from '@/components/ui';

type Mode = 'detail' | 'pay' | 'discount' | 'split' | 'receive';

function StatusPill({ status }: { status: string }) {
  return <span className={`badge ${FINANCE_STATUS_TONE[status] ?? 'badge-neutral'}`}>{label(status)}</span>;
}

function personName(p: { firstName: string; lastName: string } | null | undefined): string | null {
  return p ? `${p.firstName} ${p.lastName}`.trim() : null;
}

/** Loads a payment proof photo through the authenticated API and shows it as a thumbnail with click-to-zoom. */
function ProofImage({ requestId, caption }: { requestId: string; caption?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    apiBlob(`/payment-requests/${requestId}/proof`)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [requestId]);

  if (failed) return <p className="text-xs" style={{ color: 'var(--danger)' }}>The proof photo could not be loaded.</p>;
  if (!url) {
    return (
      <div className="flex h-24 w-24 items-center justify-center rounded-lg border border-line bg-surface-2">
        <Spinner size={16} />
      </div>
    );
  }
  return (
    <>
      <button type="button" className="block overflow-hidden rounded-lg border border-line" onClick={() => setZoom(true)} aria-label="Enlarge transaction photo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={caption ?? 'Transaction proof photo'} className="h-24 w-24 object-cover" />
      </button>
      {zoom && (
        <div
          className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-3 bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Transaction proof photo"
          onClick={() => setZoom(false)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={caption ?? 'Transaction proof photo'} className="max-h-[80vh] max-w-full rounded-lg object-contain" />
          <div className="flex items-center gap-3">
            {caption && <span className="text-xs text-white/80">{caption}</span>}
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setZoom(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}

interface BillPanelProps {
  orderId: string | null;
  currency: string;
  onClose: () => void;
  /** Called whenever the bill, its payments or the list of bills may have changed. */
  onChanged: () => void;
  onOpenReceipt: (receiptId: string) => void;
}

export function BillPanel({ orderId, currency, onClose, onChanged, onOpenReceipt }: BillPanelProps) {
  const toast = useToast();
  const { hasPermission } = useAuth();
  const canTakePayment = hasPermission('payments:create');
  const canDiscount = hasPermission('pos:discount');

  const [bill, setBill] = useState<BillDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('detail');

  // Payment form
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [method, setMethod] = useState<string>('');
  const [amountInput, setAmountInput] = useState('');
  const [tenderedInput, setTenderedInput] = useState('');
  const [referenceInput, setReferenceInput] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [idemKey, setIdemKey] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [payResult, setPayResult] = useState<PaymentRow | null>(null);

  // Discount form
  const [discountInput, setDiscountInput] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [discounting, setDiscounting] = useState(false);

  // Split form
  const [splitQty, setSplitQty] = useState<Record<string, number>>({});
  const [splitError, setSplitError] = useState<string | null>(null);
  const [splitting, setSplitting] = useState(false);

  // Guest payment requests (Telebirr / BOA / CBE Birr / bank transfer sent to the guest's table)
  const canVerifyPayment = hasPermission('payments:verify');
  const [requests, setRequests] = useState<PaymentRequestRow[] | null>(null);
  const [reqError, setReqError] = useState<string | null>(null);
  const [reqBusy, setReqBusy] = useState<string | null>(null);
  const [reqNote, setReqNote] = useState('');
  const [receiveTarget, setReceiveTarget] = useState<PaymentRequestRow | null>(null);
  const [recvMethod, setRecvMethod] = useState('');
  const [recvRef, setRecvRef] = useState('');
  const [recvNote, setRecvNote] = useState('');
  const [recvError, setRecvError] = useState<string | null>(null);
  const [receiving, setReceiving] = useState(false);

  const loadRequests = useCallback(
    (silent = false) => {
      if (!orderId) return;
      if (!silent) setReqError(null);
      api<{ total: number; rows: PaymentRequestRow[] }>('/payment-requests', { query: { orderId, pageSize: 10 } })
        .then((res) => {
          setRequests(res.rows);
          setReqError(null);
        })
        .catch((err) => {
          if (!silent) setReqError(err instanceof ApiError ? err.message : 'Unable to load payment requests');
        });
    },
    [orderId],
  );

  const load = useCallback(() => {
    if (!orderId) return;
    setLoading(true);
    setError(null);
    api<BillDetail>(`/pos/bills/${orderId}`)
      .then(setBill)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load the bill'))
      .finally(() => setLoading(false));
  }, [orderId]);

  useEffect(() => {
    if (!orderId) return;
    setBill(null);
    setMode('detail');
    setPayResult(null);
    setPayError(null);
    setDiscountError(null);
    setSplitError(null);
    setRequests(null);
    setReqNote('');
    setReceiveTarget(null);
    setRecvError(null);
    load();
    loadRequests();
  }, [orderId, load, loadRequests]);

  // Keep the guest payment state fresh while the bill panel is open (e.g. the waiter uploads the transaction photo).
  useEffect(() => {
    if (!orderId) return;
    const t = setInterval(() => loadRequests(true), 8000);
    return () => clearInterval(t);
  }, [orderId, loadRequests]);

  const reload = useCallback(() => {
    if (!orderId) return;
    api<BillDetail>(`/pos/bills/${orderId}`)
      .then(setBill)
      .catch(() => undefined);
  }, [orderId]);

  // ── Payment ────────────────────────────────────────────────────────────────
  const openPay = async () => {
    if (!bill) return;
    setMode('pay');
    setPayResult(null);
    setPayError(null);
    setIdemKey(newIdempotencyKey());
    setAmountInput(minorToMajor(bill.dueMinor));
    setTenderedInput(minorToMajor(bill.dueMinor));
    setReferenceInput('');
    setPayNotes('');
    if (!providers) {
      setProviderError(null);
      try {
        const list = await api<ProviderInfo[]>('/payments/providers');
        setProviders(list);
        const available = list.filter((p) => p.available);
        setMethod((cur) => cur || (available.find((p) => p.code === 'CASH')?.code ?? available[0]?.code ?? ''));
      } catch (err) {
        setProviderError(err instanceof ApiError ? err.message : 'Unable to load payment methods');
      }
    }
  };

  const reloadProviders = async () => {
    setProviderError(null);
    try {
      const list = await api<ProviderInfo[]>('/payments/providers');
      setProviders(list);
      const available = list.filter((p) => p.available);
      setMethod((cur) => (available.some((p) => p.code === cur) ? cur : (available.find((p) => p.code === 'CASH')?.code ?? available[0]?.code ?? '')));
    } catch (err) {
      setProviderError(err instanceof ApiError ? err.message : 'Unable to load payment methods');
    }
  };

  const availableProviders = useMemo(() => (providers ?? []).filter((p) => p.available), [providers]);
  const selectedProvider = providers?.find((p) => p.code === method) ?? null;

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bill) return;
    setPayError(null);
    if (!method) {
      setPayError('Choose a payment method');
      return;
    }
    const amountMinor = majorToMinor(amountInput);
    if (amountMinor === null || amountMinor <= 0) {
      setPayError('Enter the amount received, e.g. 250.00');
      return;
    }
    if (amountMinor > bill.dueMinor) {
      setPayError(`The amount cannot exceed the outstanding balance of ${formatMinor(bill.dueMinor, bill.currency)}`);
      return;
    }
    const body: Record<string, unknown> = { orderId: bill.id, methodKind: method, amountMinor, idempotencyKey: idemKey };
    if (method === 'CASH') {
      const tenderedMinor = majorToMinor(tenderedInput);
      if (tenderedMinor === null) {
        setPayError('Enter the cash tendered, e.g. 500.00');
        return;
      }
      if (tenderedMinor < amountMinor) {
        setPayError('Cash tendered cannot be less than the amount being paid');
        return;
      }
      body.amountTenderedMinor = tenderedMinor;
    }
    if (referenceInput.trim()) body.reference = referenceInput.trim();
    if (payNotes.trim()) body.notes = payNotes.trim();

    setPaying(true);
    try {
      const payment = await api<PaymentRow>('/payments', { method: 'POST', body, headers: { 'Idempotency-Key': idemKey } });
      setPayResult(payment);
      if (payment.status === 'COMPLETED' || payment.status === 'PARTIALLY_REFUNDED') {
        toast.success(`Payment ${payment.reference} recorded — ${formatMinor(payment.amountMinor, payment.currency)} received`);
      } else if (payment.status === 'PENDING') {
        toast.info(`Payment ${payment.reference} registered as pending`);
      } else {
        toast.info(`Payment ${payment.reference}: ${label(payment.status)}`);
      }
      reload();
      onChanged();
    } catch (err) {
      setPayError(err instanceof ApiError ? err.message : 'Unable to record the payment');
    } finally {
      setPaying(false);
    }
  };

  // ── Discount ───────────────────────────────────────────────────────────────
  const openDiscount = () => {
    if (!bill) return;
    setMode('discount');
    setDiscountError(null);
    setDiscountInput(bill.discountMinor > 0 ? minorToMajor(bill.discountMinor) : '');
    setDiscountReason(bill.discountReason ?? '');
  };

  const submitDiscount = async (amountMinor: number | null, reason?: string) => {
    if (!bill) return;
    setDiscountError(null);
    if (amountMinor === null || amountMinor < 0) {
      setDiscountError('Enter a discount amount such as 50.00, or 0 to remove it');
      return;
    }
    if (amountMinor > 0) {
      if (amountMinor > bill.subtotalMinor) {
        setDiscountError(`A discount cannot exceed the bill subtotal of ${formatMinor(bill.subtotalMinor, bill.currency)}`);
        return;
      }
      if (!reason || reason.trim().length < 3) {
        setDiscountError('Give a short reason for the discount (at least 3 characters)');
        return;
      }
    }
    setDiscounting(true);
    try {
      const updated = await api<BillDetail>(`/pos/bills/${bill.id}/discount`, {
        method: 'POST',
        body: { amountMinor, ...(amountMinor > 0 && reason ? { reason: reason.trim() } : {}) },
      });
      setBill(updated);
      setMode('detail');
      toast.success(amountMinor > 0 ? `Discount of ${formatMinor(updated.discountMinor, updated.currency)} applied — totals recalculated` : 'Discount removed — totals recalculated');
      onChanged();
    } catch (err) {
      setDiscountError(err instanceof ApiError ? err.message : 'Unable to update the discount');
    } finally {
      setDiscounting(false);
    }
  };

  // ── Split ──────────────────────────────────────────────────────────────────
  const openSplit = () => {
    if (!bill) return;
    setMode('split');
    setSplitError(null);
    setSplitQty({});
  };

  const splitSummary = useMemo(() => {
    if (!bill) return { moving: 0, remaining: 0 };
    let moving = 0;
    let remaining = 0;
    for (const item of bill.items) {
      const q = Math.min(splitQty[item.id] ?? 0, item.quantity);
      moving += q;
      remaining += item.quantity - q;
    }
    return { moving, remaining };
  }, [bill, splitQty]);

  const submitSplit = async () => {
    if (!bill) return;
    setSplitError(null);
    const items = bill.items.filter((i) => (splitQty[i.id] ?? 0) > 0).map((i) => ({ orderItemId: i.id, quantity: Math.min(splitQty[i.id], i.quantity) }));
    if (items.length === 0) {
      setSplitError('Choose at least one item to move onto the new bill');
      return;
    }
    if (splitSummary.remaining <= 0) {
      setSplitError('Leave at least one item on the original bill — split off a smaller part of it');
      return;
    }
    setSplitting(true);
    try {
      const res = await api<{ original: BillDetail; split: BillDetail }>(`/pos/bills/${bill.id}/split`, { method: 'POST', body: { items } });
      setBill(res.original);
      setMode('detail');
      toast.success(`Split created: ${res.split.orderNumber} (${formatMinor(res.split.totalMinor, res.split.currency)})`);
      onChanged();
    } catch (err) {
      setSplitError(err instanceof ApiError ? err.message : 'Unable to split the bill');
    } finally {
      setSplitting(false);
    }
  };

  // ── Guest payment requests ─────────────────────────────────────────────────
  const latestRequest = useMemo(() => {
    if (!requests || requests.length === 0) return null;
    return requests.find((r) => r.status !== 'CANCELLED') ?? requests[0];
  }, [requests]);

  const sendGuestRequest = async () => {
    if (!bill) return;
    setReqBusy('send');
    try {
      const created = await api<PaymentRequestRow>('/payment-requests', {
        method: 'POST',
        body: { orderId: bill.id, ...(reqNote.trim() ? { note: reqNote.trim() } : {}) },
      });
      setReqNote('');
      toast.success(`Payment request for ${formatMinor(created.amountMinor, created.currency)} sent to the guest's table`);
      loadRequests();
      onChanged();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to send the payment request');
    } finally {
      setReqBusy(null);
    }
  };

  const cancelGuestRequest = async (id: string) => {
    setReqBusy(`cancel:${id}`);
    try {
      await api(`/payment-requests/${id}/cancel`, { method: 'POST', body: {} });
      toast.info('Payment request cancelled');
      loadRequests();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to cancel the payment request');
    } finally {
      setReqBusy(null);
    }
  };

  const openReceive = (req: PaymentRequestRow) => {
    setReceiveTarget(req);
    setRecvMethod(req.channels[0]?.code ?? '');
    setRecvRef('');
    setRecvNote('');
    setRecvError(null);
    setMode('receive');
  };

  const submitReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bill || !receiveTarget) return;
    setRecvError(null);
    if (!recvMethod) {
      setRecvError('Choose the account the guest paid into');
      return;
    }
    const transactionRef = recvRef.trim();
    if (transactionRef.length < 2) {
      setRecvError('Enter the transaction reference from the guest’s payment confirmation (at least 2 characters)');
      return;
    }
    setReceiving(true);
    try {
      const updated = await api<PaymentRequestRow>(`/payment-requests/${receiveTarget.id}/receive`, {
        method: 'POST',
        body: { methodKind: recvMethod, transactionRef, ...(recvNote.trim() ? { note: recvNote.trim() } : {}) },
      });
      toast.success(`Money received — ${formatMinor(updated.amountMinor, updated.currency)} recorded via ${methodLabel(recvMethod)}${updated.payment ? ` (${updated.payment.reference})` : ''}`);
      setReceiveTarget(null);
      setMode('detail');
      reload();
      loadRequests();
      onChanged();
    } catch (err) {
      setRecvError(err instanceof ApiError ? err.message : 'Unable to mark the money as received');
    } finally {
      setReceiving(false);
    }
  };

  const close = () => {
    onClose();
  };

  const title = !bill
    ? 'Bill'
    : mode === 'pay'
      ? `Take payment · ${bill.orderNumber}`
      : mode === 'receive'
        ? `Mark money received · ${bill.orderNumber}`
        : mode === 'discount'
          ? `Discount · ${bill.orderNumber}`
          : mode === 'split'
            ? `Split bill · ${bill.orderNumber}`
            : `Bill ${bill.orderNumber}`;

  const description = bill
    ? `${orderTypeLabel(bill.type)}${bill.table ? ` · ${bill.table.name}` : ''}${bill.guestName ? ` · ${bill.guestName}` : ''} · ${bill.branch.name}`
    : undefined;

  const footer =
    mode === 'pay' ? (
      <>
        <button type="button" className="btn btn-ghost" onClick={() => (payResult ? close() : setMode('detail'))} disabled={paying}>
          {payResult ? 'Close' : 'Back'}
        </button>
        {!payResult && (
          <button type="submit" form="pos-pay-form" className="btn btn-gold" disabled={paying || !method || !bill}>
            {paying ? <Spinner size={16} /> : null}
            {paying ? 'Recording…' : 'Record payment'}
          </button>
        )}
      </>
    ) : mode === 'receive' ? (
      <>
        <button type="button" className="btn btn-ghost" onClick={() => setMode('detail')} disabled={receiving}>
          Back
        </button>
        <button
          type="submit"
          form="pos-receive-form"
          className="btn btn-gold"
          disabled={receiving || !receiveTarget || !recvMethod || recvRef.trim().length < 2 || (bill ? bill.dueMinor !== receiveTarget.amountMinor : true)}
        >
          {receiving ? <Spinner size={16} /> : null}
          {receiving ? 'Recording…' : 'Confirm money received'}
        </button>
      </>
    ) : mode === 'discount' ? (
      <>
        <button type="button" className="btn btn-ghost" onClick={() => setMode('detail')} disabled={discounting}>
          Back
        </button>
        {bill && bill.discountMinor > 0 && (
          <button type="button" className="btn btn-outline" onClick={() => submitDiscount(0)} disabled={discounting}>
            Remove discount
          </button>
        )}
        <button type="submit" form="pos-discount-form" className="btn btn-gold" disabled={discounting || !bill}>
          {discounting ? <Spinner size={16} /> : null}
          {discounting ? 'Saving…' : 'Apply discount'}
        </button>
      </>
    ) : mode === 'split' ? (
      <>
        <button type="button" className="btn btn-ghost" onClick={() => setMode('detail')} disabled={splitting}>
          Back
        </button>
        <button type="button" className="btn btn-gold" onClick={submitSplit} disabled={splitting || splitSummary.moving <= 0 || !bill}>
          {splitting ? <Spinner size={16} /> : null}
          {splitting ? 'Splitting…' : 'Create split bill'}
        </button>
      </>
    ) : (
      <>
        <button type="button" className="btn btn-outline" onClick={close}>
          Close
        </button>
        {bill && bill.canSplit && (
          <button type="button" className="btn btn-outline" onClick={openSplit}>
            Split bill
          </button>
        )}
        {bill && bill.canDiscount && canDiscount && (
          <button type="button" className="btn btn-outline" onClick={openDiscount}>
            {bill.discountMinor > 0 ? 'Edit discount' : 'Discount'}
          </button>
        )}
        {bill && bill.dueMinor > 0 && bill.status !== 'CANCELLED' && canTakePayment && (
          <button type="button" className="btn btn-gold" onClick={openPay}>
            Take payment · {formatMinor(bill.dueMinor, bill.currency)}
          </button>
        )}
      </>
    );

  return (
    <Modal open={!!orderId} onClose={close} title={title} description={description} wide footer={bill ? footer : undefined}>
      {loading && !bill ? (
        <SkeletonRows rows={8} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !bill ? null : mode === 'pay' ? (
        payResult ? (
          <div className="space-y-4">
            <div className="card p-5 text-center">
              <span className={`badge ${FINANCE_STATUS_TONE[payResult.status] ?? 'badge-neutral'}`}>{label(payResult.status)}</span>
              <p className="mt-3 text-2xl font-extrabold tabular">{formatMinor(payResult.amountMinor, payResult.currency)}</p>
              <p className="mt-1 text-sm text-ink-2">
                {payResult.reference} · {methodLabel(payResult.methodKind)}
                {payResult.changeMinor !== null ? ` · change ${formatMinor(payResult.changeMinor, payResult.currency)}` : ''}
              </p>
              {payResult.status === 'PENDING' && (
                <p className="mx-auto mt-3 max-w-md rounded-lg border border-line bg-surface-2 px-3 py-2 text-left text-xs text-ink-2">
                  {typeof payResult.metadata?.pendingHint === 'string' ? payResult.metadata.pendingHint : 'This payment stays pending until it is verified.'}
                </p>
              )}
              {payResult.status === 'COMPLETED' && (
                <p className="mt-3 text-xs text-ink-2">The payment is recorded in the ledger and a receipt has been issued.</p>
              )}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {payResult.receipts && payResult.receipts.length > 0 && (
                <button type="button" className="btn btn-gold btn-sm" onClick={() => onOpenReceipt(payResult.receipts![0].id)}>
                  View / print receipt
                </button>
              )}
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setMode('detail')}>
                Back to bill
              </button>
            </div>
          </div>
        ) : (
          <form id="pos-pay-form" onSubmit={submitPayment} className="space-y-4">
            {bill.dueMinor <= 0 ? (
              <div className="card p-5 text-center text-sm text-ink-2">This bill is fully paid. Nothing left to collect.</div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-3 rounded-xl border border-line bg-surface-2 p-3 text-center">
                  <div>
                    <p className="label !mb-0">Bill total</p>
                    <p className="tabular font-bold">{formatMinor(bill.totalMinor, bill.currency)}</p>
                  </div>
                  <div>
                    <p className="label !mb-0">Paid so far</p>
                    <p className="tabular font-bold">{formatMinor(bill.paidMinor, bill.currency)}</p>
                  </div>
                  <div>
                    <p className="label !mb-0">Balance due</p>
                    <p className="tabular text-lg font-extrabold" style={{ color: 'var(--gold)' }}>
                      {formatMinor(bill.dueMinor, bill.currency)}
                    </p>
                  </div>
                </div>

                {providerError ? (
                  <div role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
                    {providerError}{' '}
                    <button type="button" className="link" onClick={reloadProviders}>
                      Retry
                    </button>
                  </div>
                ) : !providers ? (
                  <div className="flex items-center gap-2 text-sm text-ink-2">
                    <Spinner size={16} /> Loading payment methods…
                  </div>
                ) : availableProviders.length === 0 ? (
                  <div className="card p-4 text-sm text-ink-2">
                    No payment method is available for this business yet. A finance manager can enable one under Finance → Payment methods.
                  </div>
                ) : (
                  <>
                    <Field label="Payment method" htmlFor="pay-method">
                      <div className="grid gap-2 sm:grid-cols-3">
                        {availableProviders.map((p) => (
                          <button
                            key={p.code}
                            type="button"
                            onClick={() => {
                              setMethod(p.code);
                              setPayError(null);
                            }}
                            aria-pressed={method === p.code}
                            className={`rounded-xl border px-3 py-2.5 text-left text-sm transition ${
                              method === p.code ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_12%,transparent)]' : 'border-line hover:border-[var(--gold)]'
                            }`}
                          >
                            <span className="block font-semibold">{p.label}</span>
                            <span className="block text-[11px] text-ink-2">{p.mode === 'CASH' ? 'Completes immediately' : p.mode === 'MANUAL' ? 'Verified against the bank statement' : 'Confirmed by provider webhook'}</span>
                          </button>
                        ))}
                      </div>
                      {selectedProvider?.pendingHint && method !== 'CASH' && <p className="mt-1.5 text-xs text-ink-2">{selectedProvider.pendingHint}</p>}
                    </Field>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label={`Amount received (${bill.currency})`} htmlFor="pay-amount" hint={`Up to the balance due of ${formatMinor(bill.dueMinor, bill.currency)} — enter less for a partial payment`}>
                        <input
                          id="pay-amount"
                          className="input tabular"
                          inputMode="decimal"
                          autoComplete="off"
                          value={amountInput}
                          onChange={(e) => {
                            setAmountInput(e.target.value);
                            if (method === 'CASH' && tenderedInput === minorToMajor(majorToMinor(amountInput) ?? 0)) setTenderedInput(e.target.value);
                          }}
                        />
                      </Field>
                      {method === 'CASH' ? (
                        <Field label={`Cash tendered (${bill.currency})`} htmlFor="pay-tendered" hint="Used to work out the change to give back">
                          <input id="pay-tendered" className="input tabular" inputMode="decimal" autoComplete="off" value={tenderedInput} onChange={(e) => setTenderedInput(e.target.value)} />
                        </Field>
                      ) : (
                        <Field
                          label={method === 'BANK_TRANSFER' ? 'Bank slip reference' : 'Customer reference'}
                          htmlFor="pay-reference"
                          hint={method === 'BANK_TRANSFER' ? 'Printed on the bank slip or statement line' : 'Phone number or transaction reference from the guest (optional)'}
                        >
                          <input id="pay-reference" className="input" autoComplete="off" maxLength={120} value={referenceInput} onChange={(e) => setReferenceInput(e.target.value)} />
                        </Field>
                      )}
                    </div>

                    {method !== 'CASH' && (
                      <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
                        This payment will be recorded as <strong>Pending</strong>. The bill is only marked as paid once the payment is verified — a bank transfer by a verifier against the bank statement, or a mobile-money / card payment by the provider&apos;s signed webhook.
                      </p>
                    )}

                    <Field label="Note (optional)" htmlFor="pay-notes">
                      <input id="pay-notes" className="input" maxLength={240} autoComplete="off" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
                    </Field>
                  </>
                )}
              </>
            )}

            {payError && (
              <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
                {payError}
              </p>
            )}
          </form>
        )
      ) : mode === 'receive' && receiveTarget ? (
        <form id="pos-receive-form" onSubmit={submitReceive} className="space-y-4">
          <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink-2">Requested amount</span>
              <span className="tabular text-lg font-extrabold">{formatMinor(receiveTarget.amountMinor, receiveTarget.currency)}</span>
            </div>
            <p className="mt-1 text-xs text-ink-2">
              Sent {formatDate(receiveTarget.sentAt, true)}
              {receiveTarget.requestedBy ? ` by ${personName(receiveTarget.requestedBy)}` : ''}. Confirm only after the money is visible in the account below.
            </p>
            {receiveTarget.note && <p className="mt-1 text-xs italic text-ink-2">Note to guest: “{receiveTarget.note}”</p>}
          </div>

          {bill.dueMinor !== receiveTarget.amountMinor && (
            <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--gold)' }}>
              The balance due on this bill is now {formatMinor(bill.dueMinor, bill.currency)} but the guest was asked for{' '}
              {formatMinor(receiveTarget.amountMinor, receiveTarget.currency)}. Go back and send a new payment request for the current balance.
            </p>
          )}

          <Field label="Where the guest sent the money" htmlFor="recv-method">
            {receiveTarget.channels.length === 0 ? (
              <p className="text-sm text-ink-2">This request has no payment accounts attached.</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2" id="recv-method">
                {receiveTarget.channels.map((ch) => (
                  <button
                    key={ch.code}
                    type="button"
                    onClick={() => {
                      setRecvMethod(ch.code);
                      setRecvError(null);
                    }}
                    aria-pressed={recvMethod === ch.code}
                    className={`rounded-xl border px-3 py-2.5 text-left text-sm transition ${
                      recvMethod === ch.code ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_12%,transparent)]' : 'border-line hover:border-[var(--gold)]'
                    }`}
                  >
                    <span className="block font-semibold">{ch.bankName ?? ch.label}</span>
                    <span className="block font-mono text-xs">{ch.accountNumber}</span>
                    <span className="block text-[11px] text-ink-2">{ch.label}</span>
                  </button>
                ))}
              </div>
            )}
          </Field>

          <Field label="Transaction reference" htmlFor="recv-ref" hint="From the guest's confirmation SMS or bank slip — recorded on the payment for auditing.">
            <input id="recv-ref" className="input" autoComplete="off" maxLength={120} value={recvRef} onChange={(e) => setRecvRef(e.target.value)} placeholder="e.g. Telebirr TX 1234567890" disabled={receiving} />
          </Field>
          <Field label="Note (optional)" htmlFor="recv-note">
            <input id="recv-note" className="input" autoComplete="off" maxLength={240} value={recvNote} onChange={(e) => setRecvNote(e.target.value)} disabled={receiving} />
          </Field>
          <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
            Marking the money received records a real payment for{' '}
            <strong className="tabular">{formatMinor(receiveTarget.amountMinor, receiveTarget.currency)}</strong> and issues a receipt. Your waiter will then photograph the guest&apos;s transaction and send it to you as proof.
          </p>
          {recvError && (
            <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
              {recvError}
            </p>
          )}
        </form>
      ) : mode === 'discount' ? (
        <form
          id="pos-discount-form"
          onSubmit={(e) => {
            e.preventDefault();
            submitDiscount(majorToMinor(discountInput.trim() === '' ? '0' : discountInput.trim()) ?? null, discountReason);
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface-2 p-3 text-sm sm:grid-cols-4">
            <div>
              <p className="label !mb-0">Subtotal</p>
              <p className="tabular font-bold">{formatMinor(bill.subtotalMinor, bill.currency)}</p>
            </div>
            <div>
              <p className="label !mb-0">Current discount</p>
              <p className="tabular font-bold">{formatMinor(bill.discountMinor, bill.currency)}</p>
            </div>
            <div>
              <p className="label !mb-0">Tax</p>
              <p className="tabular font-bold">{formatMinor(bill.taxMinor, bill.currency)}</p>
            </div>
            <div>
              <p className="label !mb-0">Bill total</p>
              <p className="tabular font-bold">{formatMinor(bill.totalMinor, bill.currency)}</p>
            </div>
          </div>
          <Field label={`Discount amount (${bill.currency})`} htmlFor="discount-amount" hint={`A flat amount taken off the subtotal, up to ${formatMinor(bill.subtotalMinor, bill.currency)}. Enter 0 to clear an existing discount. Tax and any service charge are recalculated by the server.`}>
            <input id="discount-amount" className="input tabular" inputMode="decimal" autoComplete="off" value={discountInput} onChange={(e) => setDiscountInput(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Reason" htmlFor="discount-reason" hint="Required when a discount is applied; recorded in the audit log.">
            <input id="discount-reason" className="input" maxLength={240} autoComplete="off" value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} placeholder="e.g. Loyalty regular, service delay" />
          </Field>
          {bill.discountReason && bill.discountMinor > 0 && <p className="text-xs text-ink-2">Current discount reason: “{bill.discountReason}”</p>}
          {discountError && (
            <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
              {discountError}
            </p>
          )}
        </form>
      ) : mode === 'split' ? (
        <div className="space-y-4">
          <p className="text-sm text-ink-2">
            Choose how many of each item move onto a new bill. The new bill is created unpaid, at the same table and branch, with its own order number. Tax is recalculated on both bills.
          </p>
          <div className="table-wrap rounded-xl border border-line">
            <table className="table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="text-right">Unit price</th>
                  <th className="text-center">On bill</th>
                  <th className="text-center">Move to new bill</th>
                </tr>
              </thead>
              <tbody>
                {bill.items.map((item) => {
                  const qty = splitQty[item.id] ?? 0;
                  return (
                    <tr key={item.id}>
                      <td>
                        <span className="font-medium">{item.nameSnapshot}</span>
                        {item.variantNameSnapshot && <span className="block text-xs text-ink-2">{item.variantNameSnapshot}</span>}
                      </td>
                      <td className="tabular text-right">{formatMinor(item.unitPriceMinor, bill.currency)}</td>
                      <td className="tabular text-center">{item.quantity}</td>
                      <td className="text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button type="button" className="btn btn-outline btn-sm px-2" aria-label={`Move one fewer ${item.nameSnapshot}`} onClick={() => setSplitQty((s) => ({ ...s, [item.id]: Math.max(0, (s[item.id] ?? 0) - 1) }))} disabled={qty <= 0}>
                            −
                          </button>
                          <span className="tabular w-6 text-center font-semibold" aria-live="polite">
                            {qty}
                          </span>
                          <button type="button" className="btn btn-outline btn-sm px-2" aria-label={`Move one more ${item.nameSnapshot}`} onClick={() => setSplitQty((s) => ({ ...s, [item.id]: Math.min(item.quantity, (s[item.id] ?? 0) + 1) }))} disabled={qty >= item.quantity}>
                            +
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm">
            <span>
              Moving <strong className="tabular">{splitSummary.moving}</strong> item{splitSummary.moving === 1 ? '' : 's'} to the new bill
            </span>
            <span className="text-ink-2">
              Remaining on {bill.orderNumber}: <strong className="tabular">{splitSummary.remaining}</strong>
            </span>
          </div>
          {splitError && (
            <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
              {splitError}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-5 text-sm">
          {/* Header badges */}
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={bill.status === 'COMPLETED' && bill.isSettled ? 'COMPLETED' : bill.status} />
            {bill.isSettled ? <span className="badge badge-success">Settled</span> : <span className="badge badge-warning">Balance due {formatMinor(bill.dueMinor, bill.currency)}</span>}
            <span className="badge badge-neutral">{label(bill.source)}</span>
            <span className="ml-auto text-xs text-ink-2">Opened {formatDate(bill.createdAt, true)}</span>
          </div>
          {bill.notes && <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">Note: {bill.notes}</p>}

          {/* Items */}
          <div className="table-wrap rounded-xl border border-line">
            <table className="table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="text-center">Qty</th>
                  <th className="text-right">Unit</th>
                  <th className="text-right">Subtotal</th>
                  <th className="hidden text-right sm:table-cell">Tax</th>
                  <th className="text-right">Line total</th>
                </tr>
              </thead>
              <tbody>
                {bill.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <span className="font-medium">{item.nameSnapshot}</span>
                      {item.variantNameSnapshot && <span className="text-ink-2"> · {item.variantNameSnapshot}</span>}
                      {item.modifiersSnapshot && item.modifiersSnapshot.length > 0 && (
                        <span className="block text-xs text-ink-2">{item.modifiersSnapshot.map((m) => m.name).join(', ')}</span>
                      )}
                      {item.specialInstructions && <span className="block text-xs italic text-ink-2">“{item.specialInstructions}”</span>}
                    </td>
                    <td className="tabular text-center">{item.quantity}</td>
                    <td className="tabular text-right">{formatMinor(item.unitPriceMinor + item.modifiersTotalMinor, bill.currency)}</td>
                    <td className="tabular text-right">{formatMinor(item.lineSubtotalMinor, bill.currency)}</td>
                    <td className="hidden text-right sm:table-cell">
                      <span className="tabular">{formatMinor(item.taxMinor, bill.currency)}</span>
                      <span className="block text-[11px] text-ink-2">{bpsToPercent(item.taxRateBps)}%</span>
                    </td>
                    <td className="tabular text-right font-medium">{formatMinor(item.lineTotalMinor, bill.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Totals */}
          <div className="ml-auto max-w-sm space-y-1.5 rounded-xl border border-line bg-surface-2 p-4">
            <div className="flex justify-between">
              <span className="text-ink-2">Subtotal</span>
              <span className="tabular">{formatMinor(bill.subtotalMinor, bill.currency)}</span>
            </div>
            {bill.discountMinor > 0 && (
              <div className="flex justify-between" style={{ color: 'var(--success)' }}>
                <span>
                  Discount{bill.discountReason ? <span className="text-ink-2"> · {bill.discountReason}</span> : null}
                </span>
                <span className="tabular">−{formatMinor(bill.discountMinor, bill.currency)}</span>
              </div>
            )}
            {bill.serviceChargeMinor > 0 && (
              <div className="flex justify-between">
                <span className="text-ink-2">Service charge</span>
                <span className="tabular">{formatMinor(bill.serviceChargeMinor, bill.currency)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-ink-2">Tax</span>
              <span className="tabular">{formatMinor(bill.taxMinor, bill.currency)}</span>
            </div>
            <div className="flex justify-between border-t border-line pt-1.5 text-base font-extrabold">
              <span>Total</span>
              <span className="tabular">{formatMinor(bill.totalMinor, bill.currency)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-2">Paid</span>
              <span className="tabular">{formatMinor(bill.paidMinor, bill.currency)}</span>
            </div>
            {bill.refundedMinor > 0 && (
              <div className="flex justify-between">
                <span className="text-ink-2">Refunded</span>
                <span className="tabular">{formatMinor(bill.refundedMinor, bill.currency)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold">
              <span>Due</span>
              <span className="tabular" style={{ color: bill.dueMinor > 0 ? 'var(--gold)' : undefined }}>
                {formatMinor(bill.dueMinor, bill.currency)}
              </span>
            </div>
          </div>

          {/* Guest payment request (Telebirr / BOA / CBE Birr / bank transfer) */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Guest payment request</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => loadRequests()} disabled={reqBusy !== null}>
                Refresh
              </button>
            </div>
            {reqError ? (
              <p role="alert" className="rounded-xl border px-3 py-2 text-xs" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
                {reqError}{' '}
                <button type="button" className="link" onClick={() => loadRequests()}>
                  Retry
                </button>
              </p>
            ) : requests === null ? (
              <div className="flex items-center gap-2 rounded-xl border border-dashed border-line px-4 py-4 text-xs text-ink-2">
                <Spinner size={14} /> Loading payment requests…
              </div>
            ) : (
              <div className="space-y-3">
                {latestRequest ? (
                  <div className="rounded-xl border border-line p-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular text-base font-extrabold">{formatMinor(latestRequest.amountMinor, latestRequest.currency)}</span>
                      <span className={`badge ${FINANCE_STATUS_TONE[latestRequest.status] ?? 'badge-neutral'}`}>{PAYMENT_REQUEST_STATUS_LABEL[latestRequest.status]}</span>
                      <span className="ml-auto text-xs text-ink-2">
                        Sent {formatDate(latestRequest.sentAt, true)}
                        {latestRequest.requestedBy ? ` · ${personName(latestRequest.requestedBy)}` : ''}
                      </span>
                    </div>

                    {(latestRequest.status === 'SENT' || latestRequest.status === 'PROOF_SUBMITTED') && (
                      <>
                        <p className="mt-2 text-xs text-ink-2">The guest can see these account numbers on their phone:</p>
                        {latestRequest.channels.length === 0 ? (
                          <p className="mt-1.5 rounded-lg border border-dashed border-line px-3 py-2 text-xs text-ink-2">No Telebirr, BOA, CBE Birr or bank account numbers are configured yet.</p>
                        ) : (
                          <ul className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                            {latestRequest.channels.map((ch) => (
                              <li key={ch.code} className="rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs">
                                <span className="block font-semibold">{ch.bankName ?? ch.label}</span>
                                <span className="block font-mono text-sm font-bold">{ch.accountNumber}</span>
                                <span className="block text-ink-2">
                                  {ch.label}
                                  {ch.accountName ? ` · ${ch.accountName}` : ''}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {latestRequest.note && <p className="mt-1.5 text-xs italic text-ink-2">Note to guest: “{latestRequest.note}”</p>}
                        {latestRequest.status === 'PROOF_SUBMITTED' && (
                          <div className="mt-2.5 flex items-start gap-3">
                            <ProofImage requestId={latestRequest.id} caption="Transaction photo from the waiter" />
                            <p className="text-xs text-ink-2">
                              The waiter photographed the guest&apos;s transaction. Check the photo against the account, then confirm the money was received.
                            </p>
                          </div>
                        )}
                        <div className="mt-3 flex flex-wrap gap-2">
                          {canVerifyPayment && (
                            <button type="button" className="btn btn-gold btn-sm" onClick={() => openReceive(latestRequest)}>
                              Mark money received
                            </button>
                          )}
                          {canTakePayment && (
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => cancelGuestRequest(latestRequest.id)} disabled={reqBusy !== null}>
                              {reqBusy === `cancel:${latestRequest.id}` ? 'Cancelling…' : 'Cancel request'}
                            </button>
                          )}
                          {!canVerifyPayment && !canTakePayment && (
                            <p className="text-xs text-ink-2">A cashier sends payment requests and marks the money received; the waiter sends the transaction photo from the AUREVIA mobile app.</p>
                          )}
                        </div>
                      </>
                    )}

                    {latestRequest.status === 'RECEIVED' && (
                      <>
                        <p className="mt-2 text-xs text-ink-2">
                          Money marked received
                          {latestRequest.receivedBy ? ` by ${personName(latestRequest.receivedBy)}` : ''}
                          {latestRequest.receivedAt ? ` at ${formatDate(latestRequest.receivedAt, true)}` : ''}.
                          {latestRequest.payment
                            ? ` Payment ${latestRequest.payment.reference} · ${methodLabel(latestRequest.payment.methodKind)}${latestRequest.payment.providerReference ? ` · ref ${latestRequest.payment.providerReference}` : ''}.`
                            : ''}
                        </p>
                        {latestRequest.receiveNote && <p className="mt-1 text-xs italic text-ink-2">“{latestRequest.receiveNote}”</p>}
                        <p className="mt-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs text-ink-2">
                          Waiting for the waiter to photograph the guest&apos;s transaction and send it as proof.
                        </p>
                        {latestRequest.hasProof && (
                          <div className="mt-2.5">
                            <ProofImage requestId={latestRequest.id} caption="Transaction photo from the waiter" />
                          </div>
                        )}
                      </>
                    )}

                    {latestRequest.status === 'COMPLETED' && (
                      <>
                        <p className="mt-2 text-xs text-ink-2">
                          {latestRequest.payment
                            ? `${methodLabel(latestRequest.payment.methodKind)} payment ${latestRequest.payment.reference}${latestRequest.payment.providerReference ? ` · ref ${latestRequest.payment.providerReference}` : ''}`
                            : 'Payment recorded'}
                          {latestRequest.receivedBy ? ` · received by ${personName(latestRequest.receivedBy)}` : ''}
                          {latestRequest.receivedAt ? ` · ${formatDate(latestRequest.receivedAt, true)}` : ''}.
                        </p>
                        {latestRequest.receiveNote && <p className="mt-1 text-xs italic text-ink-2">“{latestRequest.receiveNote}”</p>}
                        {latestRequest.hasProof ? (
                          <div className="mt-2.5 flex items-start gap-3">
                            <ProofImage requestId={latestRequest.id} caption="Transaction photo from the waiter" />
                            <p className="text-xs text-ink-2">
                              Transaction photo sent by the waiter
                              {latestRequest.proofUploadedBy ? ` (${personName(latestRequest.proofUploadedBy)})` : ''}
                              {latestRequest.proofUploadedAt ? ` on ${formatDate(latestRequest.proofUploadedAt, true)}` : ''}. Tap the photo to enlarge.
                            </p>
                          </div>
                        ) : (
                          <p className="mt-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs text-ink-2">No transaction photo is on file for this request.</p>
                        )}
                      </>
                    )}

                    {latestRequest.status === 'CANCELLED' && (
                      <p className="mt-2 text-xs text-ink-2">
                        This request was cancelled{latestRequest.cancelReason ? ` — ${latestRequest.cancelReason}` : ''}.{bill.dueMinor > 0 ? ' Send a new request for the current balance.' : ''}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-line px-4 py-5 text-center text-xs text-ink-2">
                    No payment request has been sent to the guest yet.
                    {bill.dueMinor > 0 && !canTakePayment ? ' A cashier sends the bill with the Telebirr, BOA, CBE Birr or bank account numbers to the guest.' : ''}
                  </p>
                )}

                {bill.dueMinor > 0 && bill.status !== 'CANCELLED' && canTakePayment && latestRequest?.status !== 'SENT' && latestRequest?.status !== 'PROOF_SUBMITTED' && (
                  <div className="rounded-xl border border-line bg-surface-2 p-3.5">
                    <p className="text-sm font-semibold">Send the bill to the guest — {formatMinor(bill.dueMinor, bill.currency)}</p>
                    <p className="mt-0.5 text-xs text-ink-2">
                      The guest sees your Telebirr, BOA, CBE Birr and bank account numbers on their phone with this exact amount, and can pay right away.
                    </p>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                      <input
                        className="input flex-1"
                        maxLength={240}
                        placeholder="Note for the guest (optional)"
                        aria-label="Note for the guest"
                        value={reqNote}
                        onChange={(e) => setReqNote(e.target.value)}
                        disabled={reqBusy !== null}
                      />
                      <button type="button" className="btn btn-gold shrink-0" onClick={sendGuestRequest} disabled={reqBusy !== null}>
                        {reqBusy === 'send' ? <Spinner size={16} /> : null}
                        {reqBusy === 'send' ? 'Sending…' : 'Send payment request'}
                      </button>
                    </div>
                  </div>
                )}

                {requests.length > 1 && (
                  <div>
                    <p className="mb-1 text-xs font-semibold text-ink-2">Earlier requests</p>
                    <ul className="space-y-1.5">
                      {requests
                        .filter((r) => r.id !== latestRequest?.id)
                        .map((r) => (
                          <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-xs">
                            <span className="tabular font-semibold">{formatMinor(r.amountMinor, r.currency)}</span>
                            <span className={`badge ${FINANCE_STATUS_TONE[r.status] ?? 'badge-neutral'}`}>{PAYMENT_REQUEST_STATUS_LABEL[r.status]}</span>
                            <span className="text-ink-2">Sent {formatDate(r.sentAt, true)}</span>
                            {r.hasProof && (
                              <span className="ml-auto">
                                <ProofImage requestId={r.id} />
                              </span>
                            )}
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Payments */}
          <div>
            <h3 className="mb-2 text-sm font-bold">Payments</h3>
            {bill.payments.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-5 text-center text-xs text-ink-2">No payments recorded yet.</p>
            ) : (
              <ul className="space-y-2">
                {bill.payments.map((p) => (
                  <li key={p.id} className="rounded-xl border border-line p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold">{p.reference}</span>
                      <span className="badge badge-neutral">{methodLabel(p.methodKind)}</span>
                      <StatusPill status={p.status} />
                      <span className="tabular ml-auto font-bold">{formatMinor(p.amountMinor, p.currency)}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
                      <span>{formatDate(p.createdAt, true)}</span>
                      {p.changeMinor !== null && <span>Change {formatMinor(p.changeMinor, p.currency)}</span>}
                      {p.refundedMinor > 0 && <span>Refunded {formatMinor(p.refundedMinor, p.currency)}</span>}
                      {p.providerReference && <span>Provider ref {p.providerReference}</span>}
                      {p.verifiedSource && <span>Verified by {p.verifiedSource.replace(/_/g, ' ')}</span>}
                      {p.failureReason && <span style={{ color: 'var(--danger)' }}>{p.failureReason}</span>}
                    </div>
                    {typeof p.metadata?.pendingHint === 'string' && p.status === 'PENDING' && <p className="mt-1.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs text-ink-2">{p.metadata.pendingHint}</p>}
                    {p.receipts && p.receipts.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {p.receipts.map((r) => (
                          <button key={r.id} type="button" className="btn btn-outline btn-sm" onClick={() => onOpenReceipt(r.id)}>
                            {r.type === 'REFUND' ? 'Refund receipt' : 'Receipt'} {r.receiptNumber}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Receipts */}
          {bill.receipts.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-bold">Receipts issued for this bill</h3>
              <div className="flex flex-wrap gap-2">
                {bill.receipts.map((r) => (
                  <button key={r.id} type="button" className="btn btn-outline btn-sm" onClick={() => onOpenReceipt(r.id)}>
                    {r.type === 'REFUND' ? 'Refund' : 'Payment'} {r.receiptNumber} · {formatMinor(r.totalMinor, bill.currency)} · {formatDate(r.issuedAt, true)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {bill.dueMinor <= 0 && bill.status !== 'CANCELLED' && bill.totalMinor > 0 && (
            <p className="text-center text-xs text-ink-2">This bill is settled. Receipts are immutable — use Finance → Refunds if money has to be returned to the guest.</p>
          )}
        </div>
      )}
    </Modal>
  );
}

export default BillPanel;
