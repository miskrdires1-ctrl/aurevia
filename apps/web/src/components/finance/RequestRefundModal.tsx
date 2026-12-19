'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { formatDate, formatMinor } from '@/lib/format';
import { methodLabel, type PaymentRow } from '@/lib/finance';
import { majorToMinor, minorToMajor } from '@/lib/restaurant';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { ErrorState, Field, SkeletonRows, Spinner } from '@/components/ui';

export function RequestRefundModal({ paymentId, onClose, onDone }: { paymentId: string | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const open = paymentId !== null;
  const [payment, setPayment] = useState<PaymentRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    if (!paymentId) return;
    setLoading(true);
    setLoadError(null);
    api<PaymentRow>(`/payments/${paymentId}`)
      .then((p) => {
        setPayment(p);
        setAmountInput(minorToMajor(Math.max(0, p.amountMinor - (p.refundedMinor ?? 0))));
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'Unable to load the payment'))
      .finally(() => setLoading(false));
  }, [paymentId]);

  useEffect(() => {
    if (!open) return;
    setPayment(null);
    setError(null);
    setReason('');
    setAmountInput('');
    load();
  }, [open, load]);

  const refundable = payment ? Math.max(0, payment.amountMinor - (payment.refundedMinor ?? 0)) : 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payment) return;
    setError(null);
    const amountMinor = majorToMinor(amountInput);
    if (amountMinor === null || amountMinor <= 0) {
      setError('Enter a refund amount greater than zero');
      return;
    }
    if (amountMinor > refundable) {
      setError(`The refund cannot exceed the refundable balance of ${formatMinor(refundable, payment.currency)}`);
      return;
    }
    if (reason.trim().length < 3) {
      setError('Enter a reason for the refund (at least 3 characters)');
      return;
    }
    setSaving(true);
    try {
      await api('/refunds', { method: 'POST', body: { paymentId: payment.id, amountMinor, reason: reason.trim() } });
      toast.success('Refund requested — it now waits for approval');
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to request the refund');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Request refund"
      description="Refunds use maker-checker: a finance user approves the request and processes the payout."
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="refund-request-form" className="btn btn-gold" disabled={saving || !payment || refundable <= 0}>
            {saving ? <Spinner size={16} /> : null}
            {saving ? 'Submitting…' : 'Submit refund request'}
          </button>
        </>
      }
    >
      {loading && !payment ? (
        <SkeletonRows rows={4} />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={load} />
      ) : !payment ? null : refundable <= 0 ? (
        <div className="rounded-xl border border-line bg-surface-2 p-4 text-sm">
          <p className="font-semibold">Nothing left to refund on this payment</p>
          <p className="mt-1 text-ink-2">
            {payment.reference} · paid {formatMinor(payment.amountMinor, payment.currency)} · already refunded / reversing {formatMinor(payment.refundedMinor ?? 0, payment.currency)}.
          </p>
        </div>
      ) : (
        <form id="refund-request-form" onSubmit={submit} className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface-2 p-3">
            <div>
              <dt className="label !mb-0">Payment</dt>
              <dd className="font-mono font-semibold">{payment.reference}</dd>
            </div>
            <div>
              <dt className="label !mb-0">Method</dt>
              <dd className="font-semibold">{methodLabel(payment.methodKind)}</dd>
            </div>
            <div>
              <dt className="label !mb-0">Paid</dt>
              <dd className="tabular font-semibold">{formatMinor(payment.amountMinor, payment.currency)}</dd>
            </div>
            <div>
              <dt className="label !mb-0">Refundable now</dt>
              <dd className="tabular font-semibold" style={{ color: 'var(--gold)' }}>
                {formatMinor(refundable, payment.currency)}
              </dd>
            </div>
            {payment.order && (
              <div className="col-span-2">
                <dt className="label !mb-0">Bill</dt>
                <dd className="font-mono font-semibold">{payment.order.orderNumber}</dd>
              </div>
            )}
            {payment.verifiedAt && (
              <div className="col-span-2 text-xs text-ink-2">Verified {formatDate(payment.verifiedAt, true)}</div>
            )}
          </dl>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Refund amount (${payment.currency})`} htmlFor="refund-request-amount" hint={`Up to ${minorToMajor(refundable)} ${payment.currency}`}>
              <input
                id="refund-request-amount"
                className="input tabular"
                inputMode="decimal"
                autoComplete="off"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
              />
            </Field>
            <Field label="Reason" htmlFor="refund-request-reason" hint="Stored on the refund record and the ledger.">
              <input
                id="refund-request-reason"
                className="input"
                maxLength={240}
                autoComplete="off"
                placeholder="e.g. Wrong item served"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          </div>

          {payment.methodKind !== 'CASH' && (
            <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
              Non-cash refunds are paid out through the original payment method. The approver will need to record the provider&apos;s refund reference when processing — AUREVIA never simulates a provider refund.
            </p>
          )}

          {error && (
            <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
              {error}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}
