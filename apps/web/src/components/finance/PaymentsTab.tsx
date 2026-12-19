'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatDate, formatMinor } from '@/lib/format';
import {
  methodLabel,
  PAYMENT_METHODS,
  type PaymentMethod,
  type PaymentRow,
  type ReceiptSummary,
} from '@/lib/finance';
import type { Paginated } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { ReceiptModal } from '@/components/ReceiptView';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, Field, SkeletonRows, Spinner } from '@/components/ui';
import { RequestRefundModal } from './RequestRefundModal';
import { BranchScopeToggle, FinanceBadge, Pager, staffName, type BranchScope } from './shared';

const PAGE_SIZE = 10;

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'PENDING,PROCESSING', label: 'Pending / processing' },
  { value: 'PARTIALLY_REFUNDED', label: 'Partially refunded' },
  { value: 'REFUNDED', label: 'Refunded' },
  { value: 'FAILED,CANCELLED', label: 'Failed / cancelled' },
];

function pendingHint(p: PaymentRow): string | null {
  const hint = p.metadata?.pendingHint;
  return typeof hint === 'string' && hint ? hint : null;
}

// ── Payment detail ───────────────────────────────────────────────────────────

function PaymentDetailModal({
  paymentId,
  currency,
  onClose,
  onChanged,
}: {
  paymentId: string | null;
  currency: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const { hasPermission } = useAuth();
  const open = paymentId !== null;
  const [payment, setPayment] = useState<PaymentRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [providerReference, setProviderReference] = useState('');
  const [verifyNote, setVerifyNote] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'verify' | 'cancel' | null>(null);
  const [refundFor, setRefundFor] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptSummary | null>(null);

  const load = useCallback(() => {
    if (!paymentId) return;
    setLoading(true);
    setLoadError(null);
    api<PaymentRow>(`/payments/${paymentId}`)
      .then(setPayment)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'Unable to load the payment'))
      .finally(() => setLoading(false));
  }, [paymentId]);

  useEffect(() => {
    if (!open) return;
    setPayment(null);
    setError(null);
    setProviderReference('');
    setVerifyNote('');
    setCancelReason('');
    load();
  }, [open, load]);

  const runAction = async (kind: 'verify' | 'cancel') => {
    if (!payment) return;
    setError(null);
    if (kind === 'verify' && providerReference.trim().length < 2) {
      setError('Enter the bank transfer reference from the bank statement (at least 2 characters)');
      return;
    }
    setBusy(kind);
    try {
      const updated = await api<PaymentRow>(`/payments/${payment.id}/${kind}`, {
        method: 'POST',
        body:
          kind === 'verify'
            ? { providerReference: providerReference.trim(), ...(verifyNote.trim() ? { note: verifyNote.trim() } : {}) }
            : { ...(cancelReason.trim() ? { reason: cancelReason.trim() } : {}) },
      });
      setPayment(updated);
      setProviderReference('');
      setVerifyNote('');
      setCancelReason('');
      toast.success(kind === 'verify' ? 'Payment verified and marked completed' : 'Payment cancelled');
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The action failed');
    } finally {
      setBusy(null);
    }
  };

  const canVerify = hasPermission('payments:verify');
  const canCancel = hasPermission('payments:create');
  const canRefund = hasPermission('pos:refund');
  const isOpenStatus = payment ? payment.status === 'PENDING' || payment.status === 'PROCESSING' : false;
  const refundable = payment ? Math.max(0, payment.amountMinor - (payment.refundedMinor ?? 0)) : 0;
  const hint = payment ? pendingHint(payment) : null;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        wide
        title={payment ? `Payment ${payment.reference}` : 'Payment'}
        description={payment ? `${methodLabel(payment.methodKind)} · ${formatDate(payment.createdAt, true)}` : undefined}
        footer={
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        }
      >
        {loading && !payment ? (
          <SkeletonRows rows={6} />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : !payment ? null : (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="label !mb-0">Amount</p>
                <p className="tabular text-2xl font-extrabold">{formatMinor(payment.amountMinor, payment.currency || currency)}</p>
              </div>
              <div className="flex flex-col items-end gap-1">
                <FinanceBadge status={payment.status} />
                {payment.refundedMinor > 0 && <span className="text-xs text-ink-2 tabular">Refunded / reversing: {formatMinor(payment.refundedMinor, payment.currency || currency)}</span>}
              </div>
            </div>

            {hint && isOpenStatus && (
              <p className="rounded-lg border px-3 py-2 text-xs" style={{ borderColor: 'var(--warning)' }}>
                {hint}
              </p>
            )}
            {payment.failureReason && <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)' }}>Failure reason: {payment.failureReason}</p>}

            <dl className="grid gap-x-4 gap-y-3 rounded-xl border border-line bg-surface-2 p-4 sm:grid-cols-3">
              <div>
                <dt className="label !mb-0">Method</dt>
                <dd className="font-semibold">{methodLabel(payment.methodKind)}</dd>
              </div>
              <div>
                <dt className="label !mb-0">Reference</dt>
                <dd className="font-mono">{payment.reference}</dd>
              </div>
              <div>
                <dt className="label !mb-0">Recorded by</dt>
                <dd>{staffName(payment.createdBy)}</dd>
              </div>
              {payment.order && (
                <div>
                  <dt className="label !mb-0">Bill</dt>
                  <dd className="font-mono font-semibold">{payment.order.orderNumber}</dd>
                  <dd className="text-xs text-ink-2 tabular">
                    Total {formatMinor(payment.order.totalMinor, payment.currency || currency)} · paid {formatMinor(payment.order.paidMinor, payment.currency || currency)}
                    {payment.order.refundedMinor ? ` · refunded ${formatMinor(payment.order.refundedMinor, payment.currency || currency)}` : ''}
                  </dd>
                </div>
              )}
              {payment.order?.table && (
                <div>
                  <dt className="label !mb-0">Table</dt>
                  <dd>{payment.order.table.name}</dd>
                </div>
              )}
              {payment.methodKind === 'CASH' && (
                <>
                  <div>
                    <dt className="label !mb-0">Cash tendered</dt>
                    <dd className="tabular">{payment.amountTenderedMinor !== null ? formatMinor(payment.amountTenderedMinor, payment.currency || currency) : '—'}</dd>
                  </div>
                  <div>
                    <dt className="label !mb-0">Change given</dt>
                    <dd className="tabular">{payment.changeMinor !== null ? formatMinor(payment.changeMinor, payment.currency || currency) : '—'}</dd>
                  </div>
                </>
              )}
              {payment.providerReference && (
                <div>
                  <dt className="label !mb-0">Provider reference</dt>
                  <dd className="break-all font-mono">{payment.providerReference}</dd>
                </div>
              )}
              {payment.providerTransactionId && (
                <div>
                  <dt className="label !mb-0">Provider transaction</dt>
                  <dd className="break-all font-mono">{payment.providerTransactionId}</dd>
                </div>
              )}
              {payment.verifiedAt && (
                <div>
                  <dt className="label !mb-0">Verified</dt>
                  <dd>
                    {formatDate(payment.verifiedAt, true)}
                    {payment.verifiedSource ? <span className="block text-xs text-ink-2">Source: {payment.verifiedSource}</span> : null}
                  </dd>
                </div>
              )}
            </dl>

            {/* Actions */}
            {error && (
              <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
                {error}
              </p>
            )}

            {isOpenStatus && payment.methodKind === 'BANK_TRANSFER' && canVerify && (
              <div className="rounded-xl border border-line p-4">
                <h3 className="font-bold">Verify bank transfer</h3>
                <p className="mt-0.5 text-xs text-ink-2">
                  Check the business bank statement, confirm the transfer arrived, then record its reference. Verifying marks the payment completed; it does not credit the bill twice.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label="Bank reference" htmlFor="pay-verify-ref">
                    <input id="pay-verify-ref" className="input font-mono" maxLength={120} autoComplete="off" placeholder="e.g. FT2612345678" value={providerReference} onChange={(e) => setProviderReference(e.target.value)} />
                  </Field>
                  <Field label="Note (optional)" htmlFor="pay-verify-note">
                    <input id="pay-verify-note" className="input" maxLength={240} autoComplete="off" value={verifyNote} onChange={(e) => setVerifyNote(e.target.value)} />
                  </Field>
                </div>
                <div className="mt-3">
                  <button type="button" className="btn btn-gold" disabled={busy !== null} onClick={() => runAction('verify')}>
                    {busy === 'verify' ? <Spinner size={16} /> : null}
                    {busy === 'verify' ? 'Verifying…' : 'Verify & mark completed'}
                  </button>
                </div>
              </div>
            )}

            {isOpenStatus && payment.methodKind !== 'BANK_TRANSFER' && payment.methodKind !== 'CASH' && (
              <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
                {methodLabel(payment.methodKind)} payments are completed only by a signed provider webhook. They cannot be confirmed manually — if the customer did not complete the payment, cancel it.
              </p>
            )}

            {isOpenStatus && canCancel && (
              <div className="rounded-xl border border-line p-4">
                <h3 className="font-bold">Cancel payment</h3>
                <p className="mt-0.5 text-xs text-ink-2">Cancels this pending payment so the balance can be paid with another method. The payment record is kept for the audit trail.</p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                  <Field label="Reason (optional)" htmlFor="pay-cancel-reason" className="flex-1">
                    <input id="pay-cancel-reason" className="input" maxLength={240} autoComplete="off" placeholder="e.g. Customer paid by cash instead" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
                  </Field>
                  <button type="button" className="btn btn-danger" disabled={busy !== null} onClick={() => runAction('cancel')}>
                    {busy === 'cancel' ? <Spinner size={16} /> : null}
                    {busy === 'cancel' ? 'Cancelling…' : 'Cancel payment'}
                  </button>
                </div>
              </div>
            )}

            {canRefund && refundable > 0 && (payment.status === 'COMPLETED' || payment.status === 'PARTIALLY_REFUNDED') && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-4">
                <div>
                  <h3 className="font-bold">Refund</h3>
                  <p className="mt-0.5 text-xs text-ink-2">
                    Refundable balance: <strong className="tabular">{formatMinor(refundable, payment.currency || currency)}</strong>. Refunds need approval by a finance user before any money leaves.
                  </p>
                </div>
                <button type="button" className="btn btn-outline" onClick={() => setRefundFor(payment.id)}>
                  Request refund
                </button>
              </div>
            )}

            {/* Refunds on this payment */}
            {payment.refunds && payment.refunds.length > 0 && (
              <div>
                <h3 className="mb-2 font-bold">Refunds on this payment</h3>
                <div className="table-wrap rounded-xl border border-line">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th className="text-right">Amount</th>
                        <th>Reason</th>
                        <th>Requested</th>
                        <th>Processed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payment.refunds.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <FinanceBadge status={r.status} />
                          </td>
                          <td className="tabular text-right font-semibold">{formatMinor(r.amountMinor, r.currency || payment.currency || currency)}</td>
                          <td>{r.reason}</td>
                          <td className="whitespace-nowrap text-ink-2">{formatDate(r.createdAt, true)}</td>
                          <td className="whitespace-nowrap text-ink-2">
                            {r.processedAt ? formatDate(r.processedAt, true) : '—'}
                            {r.providerRefundId && <span className="block font-mono text-[11px]">{r.providerRefundId}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Receipts */}
            {payment.receipts && payment.receipts.length > 0 && (
              <div>
                <h3 className="mb-2 font-bold">Receipts</h3>
                <div className="flex flex-wrap gap-2">
                  {payment.receipts.map((r) => (
                    <button key={r.id} type="button" className="btn btn-outline btn-sm" onClick={() => setReceipt(r)}>
                      {r.type === 'REFUND' ? 'Refund receipt' : 'Receipt'} {r.receiptNumber} · {formatMinor(r.totalMinor, payment.currency || currency)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <RequestRefundModal
        paymentId={refundFor}
        onClose={() => setRefundFor(null)}
        onDone={() => {
          load();
          onChanged();
        }}
      />

      <ReceiptModal receiptId={receipt?.id ?? null} onClose={() => setReceipt(null)} />
    </>
  );
}

// ── Payments tab ─────────────────────────────────────────────────────────────

export function PaymentsTab() {
  const { me, hasPermission } = useAuth();
  const { branches, branchId } = useBranch();
  const currency = me?.tenant?.currency ?? 'ETB';
  const activeBranchName = branches.find((b) => b.id === branchId)?.name ?? '';

  const [scope, setScope] = useState<BranchScope>('active');
  const [status, setStatus] = useState('');
  const [methodKind, setMethodKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<PaymentRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const seq = useMemo(() => ({ n: 0 }), []);

  const load = useCallback(
    (silent = false) => {
      if (!silent) {
        setError(null);
        setLoading(true);
      }
      const n = ++seq.n;
      const query: Record<string, string | number | undefined> = { page, pageSize: PAGE_SIZE };
      if (scope === 'active' && branchId) query.branchId = branchId;
      if (status) query.status = status;
      if (methodKind) query.methodKind = methodKind;
      if (from) query.from = from;
      if (to) query.to = to;
      api<Paginated<PaymentRow>>('/payments', { query })
        .then((res) => {
          if (n === seq.n) setData(res);
        })
        .catch((err) => {
          if (n === seq.n) setError(err instanceof ApiError ? err.message : 'Unable to load payments');
        })
        .finally(() => {
          if (n === seq.n) setLoading(false);
        });
    },
    [scope, branchId, status, methodKind, from, to, page, seq],
  );

  useEffect(() => {
    load();
  }, [load]);

  const resetPage = () => setPage(1);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <BranchScopeToggle
          scope={scope}
          onChange={(s) => {
            setScope(s);
            resetPage();
          }}
          activeBranchName={activeBranchName}
        />
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Status
          <select
            className="input !w-auto !py-1.5 !text-xs"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              resetPage();
            }}
          >
            {STATUS_FILTERS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Method
          <select
            className="input !w-auto !py-1.5 !text-xs"
            value={methodKind}
            onChange={(e) => {
              setMethodKind(e.target.value);
              resetPage();
            }}
          >
            <option value="">All methods</option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {methodLabel(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          From
          <input
            type="date"
            className="input !w-auto !py-1.5 !text-xs"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              resetPage();
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          To
          <input
            type="date"
            className="input !w-auto !py-1.5 !text-xs"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              resetPage();
            }}
          />
        </label>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => load()}>
          Refresh
        </button>
      </div>

      <div className="card overflow-hidden">
        {loading && !data ? (
          <SkeletonRows rows={6} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => load()} />
        ) : !data || data.total === 0 ? (
          <EmptyState
            title="No payments found"
            description="Payments recorded at the POS, by waiters or through provider webhooks appear here. Adjust the filters to see more."
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Payment</th>
                    <th className="hidden sm:table-cell">Bill</th>
                    <th>Status</th>
                    <th className="text-right">Amount</th>
                    <th className="hidden text-right md:table-cell">Refunded</th>
                    <th className="hidden lg:table-cell">Recorded</th>
                    <th className="w-20" />
                  </tr>
                </thead>
                <tbody className={loading ? 'opacity-60' : ''}>
                  {data.rows.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <span className="font-mono text-xs font-semibold">{p.reference}</span>
                        <span className="block text-xs text-ink-2">
                          {methodLabel(p.methodKind)}
                          {p.provider?.name ? ` · ${p.provider.name}` : ''}
                        </span>
                      </td>
                      <td className="hidden sm:table-cell">
                        {p.order ? (
                          <>
                            <span className="font-mono text-xs font-semibold">{p.order.orderNumber}</span>
                            {p.order.table && <span className="block text-xs text-ink-2">{p.order.table.name}</span>}
                          </>
                        ) : (
                          <span className="text-ink-2">—</span>
                        )}
                      </td>
                      <td>
                        <FinanceBadge status={p.status} />
                      </td>
                      <td className="tabular text-right font-semibold">{formatMinor(p.amountMinor, p.currency || currency)}</td>
                      <td className="tabular hidden text-right text-ink-2 md:table-cell">{p.refundedMinor ? formatMinor(p.refundedMinor, p.currency || currency) : '—'}</td>
                      <td className="hidden whitespace-nowrap text-ink-2 lg:table-cell">{formatDate(p.createdAt, true)}</td>
                      <td className="text-right">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setDetailId(p.id)}>
                          View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} loading={loading} onPage={setPage} />
          </>
        )}
      </div>

      <PaymentDetailModal
        paymentId={detailId}
        currency={currency}
        onClose={() => setDetailId(null)}
        onChanged={() => load(true)}
      />
    </div>
  );
}
