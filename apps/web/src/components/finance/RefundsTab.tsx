'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatDate, formatMinor } from '@/lib/format';
import { methodLabel, type ReceiptRow, type RefundRow, type RefundStatus } from '@/lib/finance';
import type { Paginated } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { ReceiptModal } from '@/components/ReceiptView';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, Field, SkeletonRows, Spinner } from '@/components/ui';
import { BranchScopeToggle, FinanceBadge, Pager, staffName, type BranchScope } from './shared';

const PAGE_SIZE = 10;

const STATUS_OPTIONS: Array<{ value: '' | RefundStatus; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'PENDING', label: 'Pending approval' },
  { value: 'APPROVED', label: 'Approved — awaiting payout' },
  { value: 'PROCESSED', label: 'Processed' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'FAILED', label: 'Failed' },
];

function RefundDetailModal({
  refundId,
  currency,
  onClose,
  onChanged,
}: {
  refundId: string | null;
  currency: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const { hasPermission } = useAuth();
  const open = refundId !== null;
  const [refund, setRefund] = useState<RefundRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'approve' | 'reject' | 'process' | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [providerRefundId, setProviderRefundId] = useState('');
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<ReceiptRow[] | null>(null);
  const [receiptsLoading, setReceiptsLoading] = useState(false);
  const [receiptsError, setReceiptsError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!refundId) return;
    setLoading(true);
    setLoadError(null);
    api<RefundRow>(`/refunds/${refundId}`)
      .then(setRefund)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'Unable to load the refund'))
      .finally(() => setLoading(false));
  }, [refundId]);

  useEffect(() => {
    if (!open) return;
    setRefund(null);
    setReceipts(null);
    setReceiptsError(null);
    setError(null);
    setRejectReason('');
    setProviderRefundId('');
    load();
  }, [open, load]);

  const loadReceipts = useCallback(
    (paymentId: string) => {
      setReceiptsLoading(true);
      setReceiptsError(null);
      api<Paginated<ReceiptRow>>('/receipts', { query: { paymentId, type: 'REFUND', page: 1, pageSize: 50 } })
        .then((res) => setReceipts(res.rows))
        .catch((err) => setReceiptsError(err instanceof ApiError ? err.message : 'Unable to load refund receipts'))
        .finally(() => setReceiptsLoading(false));
    },
    [],
  );

  useEffect(() => {
    if (refund?.status === 'PROCESSED' && receipts === null) loadReceipts(refund.paymentId);
  }, [refund?.status, refund?.paymentId, receipts, loadReceipts]);

  const canApprove = hasPermission('finance:refund');
  const method = refund?.payment?.methodKind ?? 'CASH';
  const isNonCash = method !== 'CASH';

  const act = async (kind: 'approve' | 'reject' | 'process') => {
    if (!refund) return;
    setError(null);
    let body: Record<string, unknown> = {};
    if (kind === 'reject') body = rejectReason.trim() ? { reason: rejectReason.trim() } : {};
    if (kind === 'process') {
      if (isNonCash && providerRefundId.trim().length < 2) {
        setError('Enter the refund reference returned by the payment provider (at least 2 characters)');
        return;
      }
      body = providerRefundId.trim() ? { providerRefundId: providerRefundId.trim() } : {};
    }
    setBusy(kind);
    try {
      const updated = await api<RefundRow>(`/refunds/${refund.id}/${kind}`, { method: 'POST', body });
      setRefund(updated);
      setRejectReason('');
      setProviderRefundId('');
      toast.success(kind === 'approve' ? 'Refund approved — it can now be processed' : kind === 'reject' ? 'Refund rejected' : 'Refund processed');
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The action failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        wide
        title="Refund"
        description={refund ? `Requested ${formatDate(refund.createdAt, true)}` : undefined}
        footer={
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        }
      >
        {loading && !refund ? (
          <SkeletonRows rows={6} />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : !refund ? null : (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="label !mb-0">Refund amount</p>
                <p className="tabular text-2xl font-extrabold">{formatMinor(refund.amountMinor, refund.currency || currency)}</p>
              </div>
              <FinanceBadge status={refund.status} />
            </div>

            <dl className="grid gap-x-4 gap-y-3 rounded-xl border border-line bg-surface-2 p-4 sm:grid-cols-3">
              <div>
                <dt className="label !mb-0">Reason</dt>
                <dd className="font-medium">{refund.reason}</dd>
              </div>
              <div>
                <dt className="label !mb-0">Original payment</dt>
                <dd>
                  {refund.payment ? (
                    <>
                      <span className="font-mono text-xs font-semibold">{refund.payment.reference}</span>
                      <span className="block text-xs text-ink-2">
                        {methodLabel(refund.payment.methodKind)} · paid {formatMinor(refund.payment.amountMinor, refund.currency || currency)}
                      </span>
                    </>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div>
                <dt className="label !mb-0">Bill</dt>
                <dd>{refund.order ? <span className="font-mono font-semibold">{refund.order.orderNumber}</span> : '—'}</dd>
              </div>
              <div>
                <dt className="label !mb-0">Requested by</dt>
                <dd>{staffName(refund.requestedBy)}</dd>
              </div>
              <div>
                <dt className="label !mb-0">Approved by</dt>
                <dd>{staffName(refund.approvedBy)}</dd>
              </div>
              <div>
                <dt className="label !mb-0">Processed</dt>
                <dd>
                  {refund.processedAt ? formatDate(refund.processedAt, true) : '—'}
                  {refund.providerRefundId && <span className="block break-all font-mono text-[11px]">{refund.providerRefundId}</span>}
                </dd>
              </div>
              {refund.shift && (
                <div>
                  <dt className="label !mb-0">Recorded on shift</dt>
                  <dd>
                    Opened {formatDate(refund.shift.openedAt, true)} · {refund.shift.status.toLowerCase()}
                  </dd>
                </div>
              )}
            </dl>

            <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
              Maker-checker: the user who requests a refund cannot approve it. Approving reserves the amount against the bill — no money moves until the refund is processed.
            </p>

            {error && (
              <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
                {error}
              </p>
            )}

            {refund.status === 'PENDING' && canApprove && (
              <div className="space-y-4 rounded-xl border border-line p-4">
                <div>
                  <h3 className="font-bold">Decision</h3>
                  <p className="mt-0.5 text-xs text-ink-2">Approve to allow the payout, or reject with an optional reason. The requester cannot approve their own refund.</p>
                </div>
                <button type="button" className="btn btn-gold" disabled={busy !== null} onClick={() => act('approve')}>
                  {busy === 'approve' ? <Spinner size={16} /> : null}
                  {busy === 'approve' ? 'Approving…' : 'Approve refund'}
                </button>
                <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-end">
                  <Field label="Rejection reason (optional)" htmlFor="refund-reject-reason" className="flex-1">
                    <input id="refund-reject-reason" className="input" maxLength={240} autoComplete="off" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Payment was verified in error" />
                  </Field>
                  <button type="button" className="btn btn-danger" disabled={busy !== null} onClick={() => act('reject')}>
                    {busy === 'reject' ? <Spinner size={16} /> : null}
                    {busy === 'reject' ? 'Rejecting…' : 'Reject'}
                  </button>
                </div>
              </div>
            )}

            {refund.status === 'APPROVED' && canApprove && (
              <div className="space-y-3 rounded-xl border border-line p-4">
                <div>
                  <h3 className="font-bold">{isNonCash ? 'Process refund with provider' : 'Process cash refund'}</h3>
                  <p className="mt-0.5 text-xs text-ink-2">
                    {isNonCash
                      ? `Send the refund through ${methodLabel(method)} using the provider's own tools, then record the provider's refund reference here. AUREVIA does not simulate provider refunds.`
                      : 'Hand the cash back to the customer from the drawer. The payout is recorded against your own open cashier shift at the branch that took the payment — open a shift in the POS terminal first if you do not have one.'}
                  </p>
                </div>
                {isNonCash && (
                  <Field label="Provider refund reference" htmlFor="refund-provider-ref">
                    <input id="refund-provider-ref" className="input font-mono" maxLength={120} autoComplete="off" placeholder="Reference returned by the provider" value={providerRefundId} onChange={(e) => setProviderRefundId(e.target.value)} />
                  </Field>
                )}
                <button type="button" className="btn btn-gold" disabled={busy !== null} onClick={() => act('process')}>
                  {busy === 'process' ? <Spinner size={16} /> : null}
                  {busy === 'process' ? 'Processing…' : isNonCash ? 'Mark refund processed' : 'Process cash refund'}
                </button>
              </div>
            )}

            {refund.status === 'APPROVED' && !canApprove && (
              <p className="rounded-lg border px-3 py-2 text-xs" style={{ borderColor: 'var(--warning)' }}>
                This refund is approved and waiting for a finance user with refund rights to process it.
              </p>
            )}

            {refund.status === 'PENDING' && !canApprove && (
              <p className="rounded-lg border px-3 py-2 text-xs" style={{ borderColor: 'var(--warning)' }}>
                This refund is waiting for a finance user to approve or reject it.
              </p>
            )}

            <div>
              <h3 className="mb-2 font-bold">Refund receipts for this payment</h3>
              {refund.status !== 'PROCESSED' ? (
                <p className="text-xs text-ink-2">A refund receipt is issued when the refund is processed.</p>
              ) : receiptsLoading && receipts === null ? (
                <p className="text-xs text-ink-2">Loading receipts…</p>
              ) : receiptsError ? (
                <p role="alert" className="text-xs" style={{ color: 'var(--danger)' }}>
                  {receiptsError}{' '}
                  <button type="button" className="link" onClick={() => loadReceipts(refund.paymentId)}>
                    Try again
                  </button>
                </p>
              ) : !receipts || receipts.length === 0 ? (
                <p className="text-xs text-ink-2">No refund receipts were found for this payment.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {receipts.map((r) => (
                    <button key={r.id} type="button" className="btn btn-outline btn-sm" onClick={() => setReceiptId(r.id)}>
                      Receipt {r.receiptNumber} · {formatMinor(r.totalMinor, r.currency || currency)} · {formatDate(r.issuedAt, true)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ReceiptModal receiptId={receiptId} onClose={() => setReceiptId(null)} />
    </>
  );
}

export function RefundsTab() {
  const { me } = useAuth();
  const { branches, branchId } = useBranch();
  const currency = me?.tenant?.currency ?? 'ETB';
  const activeBranchName = branches.find((b) => b.id === branchId)?.name ?? '';

  const [scope, setScope] = useState<BranchScope>('active');
  const [status, setStatus] = useState<'' | RefundStatus>('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<RefundRow> | null>(null);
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
      api<Paginated<RefundRow>>('/refunds', { query })
        .then((res) => {
          if (n === seq.n) setData(res);
        })
        .catch((err) => {
          if (n === seq.n) setError(err instanceof ApiError ? err.message : 'Unable to load refunds');
        })
        .finally(() => {
          if (n === seq.n) setLoading(false);
        });
    },
    [scope, branchId, status, page, seq],
  );

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <BranchScopeToggle
          scope={scope}
          onChange={(s) => {
            setScope(s);
            setPage(1);
          }}
          activeBranchName={activeBranchName}
        />
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Status
          <select
            className="input !w-auto !py-1.5 !text-xs"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as '' | RefundStatus);
              setPage(1);
            }}
          >
            {STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => load()}>
          Refresh
        </button>
      </div>
      <p className="mb-3 text-xs text-ink-2">
        To start a new refund, open the payment in the <strong>Payments</strong> tab and choose <strong>Request refund</strong>.
      </p>

      <div className="card overflow-hidden">
        {loading && !data ? (
          <SkeletonRows rows={6} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => load()} />
        ) : !data || data.total === 0 ? (
          <EmptyState title="No refunds found" description="Refund requests appear here from the moment they are requested until they are approved or rejected." />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Refund</th>
                    <th className="hidden sm:table-cell">Bill</th>
                    <th>Status</th>
                    <th className="text-right">Amount</th>
                    <th className="hidden md:table-cell">Reason</th>
                    <th className="hidden lg:table-cell">Requested</th>
                    <th className="w-20" />
                  </tr>
                </thead>
                <tbody className={loading ? 'opacity-60' : ''}>
                  {data.rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <span className="font-mono text-xs font-semibold">{r.payment?.reference ?? r.paymentId.slice(0, 8)}</span>
                        <span className="block text-xs text-ink-2">{r.payment ? methodLabel(r.payment.methodKind) : 'Payment'}</span>
                      </td>
                      <td className="hidden font-mono text-xs sm:table-cell">{r.order?.orderNumber ?? '—'}</td>
                      <td>
                        <FinanceBadge status={r.status} />
                      </td>
                      <td className="tabular text-right font-semibold">{formatMinor(r.amountMinor, r.currency || currency)}</td>
                      <td className="hidden max-w-[220px] truncate md:table-cell" title={r.reason}>
                        {r.reason}
                      </td>
                      <td className="hidden whitespace-nowrap text-ink-2 lg:table-cell">
                        {formatDate(r.createdAt, true)}
                        <span className="block text-[11px]">by {staffName(r.requestedBy)}</span>
                      </td>
                      <td className="text-right">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setDetailId(r.id)}>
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

      <RefundDetailModal refundId={detailId} currency={currency} onClose={() => setDetailId(null)} onChanged={() => load(true)} />
    </div>
  );
}
