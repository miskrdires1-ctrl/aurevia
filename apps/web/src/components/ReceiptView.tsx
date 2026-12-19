'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { formatDate, formatMinor } from '@/lib/format';
import { methodLabel, type PaymentReceiptSnapshot, type ReceiptDetail, type RefundReceiptSnapshot } from '@/lib/finance';
import { orderTypeLabel } from '@/lib/restaurant';
import { Modal } from '@/components/Modal';
import { ErrorState, SkeletonRows } from '@/components/ui';

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-4 ${strong ? 'text-[15px] font-bold' : 'text-[13px]'}`}>
      <span className={strong ? '' : 'text-[#555]'}>{label}</span>
      <span className="tabular text-right">{value}</span>
    </div>
  );
}

/** Paper-style rendering of an immutable receipt snapshot. This is the node sent to the printer. */
export function ReceiptPaper({ receipt }: { receipt: ReceiptDetail }) {
  const snapshot = receipt.snapshot as PaymentReceiptSnapshot | RefundReceiptSnapshot | Record<string, unknown>;
  const type = (snapshot as { type?: string }).type ?? receipt.type;

  if (type === 'PAYMENT') {
    const s = snapshot as PaymentReceiptSnapshot;
    const cur = s.order.currency || receipt.currency;
    return (
      <div className="print-area mx-auto max-w-md rounded-xl border border-[#d9d5cc] bg-white p-6 text-[#111] shadow-sm">
        <div className="text-center">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#9a7626]">Payment receipt</p>
          <h3 className="mt-1 text-lg font-extrabold">{s.business.name}</h3>
          <p className="text-xs text-[#555]">{s.business.branch}</p>
          {s.business.address && <p className="text-xs text-[#555]">{s.business.address}</p>}
          {s.business.phone && <p className="text-xs text-[#555]">Tel {s.business.phone}</p>}
        </div>

        <div className="my-4 border-t border-dashed border-[#bbb]" />

        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <div>
            <p className="text-[#666]">Receipt no.</p>
            <p className="font-mono font-semibold">{receipt.receiptNumber}</p>
          </div>
          <div className="text-right">
            <p className="text-[#666]">Issued</p>
            <p className="font-semibold">{formatDate(s.issuedAt, true)}</p>
          </div>
          <div>
            <p className="text-[#666]">Bill</p>
            <p className="font-mono font-semibold">{s.order.orderNumber}</p>
          </div>
          <div className="text-right">
            <p className="text-[#666]">Order</p>
            <p className="font-semibold">
              {orderTypeLabel(s.order.type)}
              {s.order.table ? ` · ${s.order.table}` : ''}
            </p>
          </div>
          {s.order.guestName && (
            <div className="col-span-2">
              <p className="text-[#666]">Guest</p>
              <p className="font-semibold">{s.order.guestName}</p>
            </div>
          )}
        </div>

        <div className="my-4 border-t border-dashed border-[#bbb]" />

        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-[#666]">
              <th className="pb-1 font-semibold">Item</th>
              <th className="pb-1 text-center font-semibold">Qty</th>
              <th className="pb-1 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {s.items.map((it, idx) => (
              <tr key={idx} className="align-top">
                <td className="py-1 pr-2">
                  {it.name}
                  {it.variant ? ` (${it.variant})` : ''}
                  {it.modifiersText && <span className="block text-[11px] text-[#666]">{it.modifiersText}</span>}
                </td>
                <td className="tabular py-1 text-center">{it.quantity}</td>
                <td className="tabular py-1 text-right">{formatMinor(it.lineTotalMinor, cur)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="my-4 border-t border-dashed border-[#bbb]" />

        <div className="space-y-1">
          <Row label="Subtotal" value={formatMinor(s.totals.subtotalMinor, cur)} />
          {s.totals.discountMinor > 0 && <Row label="Discount" value={`-${formatMinor(s.totals.discountMinor, cur)}`} />}
          {s.totals.serviceChargeMinor > 0 && <Row label="Service charge" value={formatMinor(s.totals.serviceChargeMinor, cur)} />}
          {s.totals.taxMinor > 0 && <Row label="Tax" value={formatMinor(s.totals.taxMinor, cur)} />}
          <div className="border-t border-[#ddd] pt-1">
            <Row label="Total bill" value={formatMinor(s.totals.totalMinor, cur)} strong />
          </div>
          <Row label="Paid to date" value={formatMinor(s.totals.paidMinor, cur)} />
          <Row label="Balance due" value={formatMinor(s.totals.dueMinor, cur)} strong={s.totals.dueMinor > 0} />
        </div>

        <div className="my-4 border-t border-dashed border-[#bbb]" />

        <div className="space-y-1">
          <Row label={`Paid by ${s.payment.methodLabel || methodLabel(s.payment.methodKind)}`} value={formatMinor(s.payment.amountMinor, cur)} strong />
          {s.payment.amountTenderedMinor !== null && s.payment.amountTenderedMinor !== undefined && (
            <>
              <Row label="Cash tendered" value={formatMinor(s.payment.amountTenderedMinor, cur)} />
              <Row label="Change" value={formatMinor(s.payment.changeMinor ?? 0, cur)} />
            </>
          )}
          <Row label="Payment reference" value={s.payment.reference} />
          {(s.payment.providerReference || s.payment.providerTransactionId) && (
            <Row label="Provider reference" value={(s.payment.providerReference ?? s.payment.providerTransactionId) as string} />
          )}
          {s.totals.dueMinor > 0 && <p className="pt-1 text-center text-xs font-semibold text-[#9a5b00]">Part payment — balance of {formatMinor(s.totals.dueMinor, cur)} remains due</p>}
          {s.totals.dueMinor <= 0 && <p className="pt-2 text-center text-xs font-semibold uppercase tracking-[0.18em] text-[#9a7626]">Paid in full — thank you</p>}
        </div>
      </div>
    );
  }

  if (type === 'REFUND') {
    const s = snapshot as RefundReceiptSnapshot;
    const cur = s.refund.currency || receipt.currency;
    return (
      <div className="print-area mx-auto max-w-md rounded-xl border border-[#d9d5cc] bg-white p-6 text-[#111] shadow-sm">
        <div className="text-center">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#9a5b00]">Refund receipt</p>
          <h3 className="mt-1 text-lg font-extrabold">{s.business.name}</h3>
          <p className="text-xs text-[#555]">{s.business.branch}</p>
          {s.business.address && <p className="text-xs text-[#555]">{s.business.address}</p>}
          {s.business.phone && <p className="text-xs text-[#555]">Tel {s.business.phone}</p>}
        </div>

        <div className="my-4 border-t border-dashed border-[#bbb]" />

        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <div>
            <p className="text-[#666]">Receipt no.</p>
            <p className="font-mono font-semibold">{receipt.receiptNumber}</p>
          </div>
          <div className="text-right">
            <p className="text-[#666]">Processed</p>
            <p className="font-semibold">{formatDate(s.refund.processedAt, true)}</p>
          </div>
          <div>
            <p className="text-[#666]">Bill</p>
            <p className="font-mono font-semibold">{s.order?.orderNumber ?? '—'}</p>
          </div>
          <div className="text-right">
            <p className="text-[#666]">Original payment</p>
            <p className="font-mono font-semibold">{s.payment.reference}</p>
          </div>
        </div>

        <div className="my-4 border-t border-dashed border-[#bbb]" />

        <div className="space-y-1">
          <Row label="Refund amount" value={formatMinor(s.refund.amountMinor, cur)} strong />
          <Row label="Refunded via" value={s.payment.methodLabel || methodLabel(s.payment.methodKind)} />
          <Row label="Original payment" value={formatMinor(s.payment.amountMinor, cur)} />
          <Row label="Total refunded on payment" value={formatMinor(s.payment.refundedMinor, cur)} />
          {s.payment.providerRefundId && <Row label="Provider refund reference" value={s.payment.providerRefundId} />}
          <Row label="Reason" value={s.refund.reason} />
          <Row label="Processed by" value={s.refund.processedBy} />
        </div>

        <div className="my-4 border-t border-dashed border-[#bbb]" />
        <p className="text-center text-[11px] text-[#666]">This refund receipt is an immutable record of money returned to the guest.</p>
      </div>
    );
  }

  return (
    <div className="print-area rounded-xl border border-line p-5 text-sm">
      <p className="font-mono font-semibold">{receipt.receiptNumber}</p>
      <p className="text-ink-2">Immutable snapshot stored with the receipt.</p>
      <pre className="mt-3 max-h-80 overflow-auto rounded-lg border border-line bg-surface-2 p-3 font-mono text-xs">{JSON.stringify(receipt.snapshot, null, 2)}</pre>
    </div>
  );
}

/** Loads a receipt by id and renders it with a Print button. Used from POS and Finance. */
export function ReceiptModal({ receiptId, onClose }: { receiptId: string | null; onClose: () => void }) {
  const [receipt, setReceipt] = useState<ReceiptDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!receiptId) return;
    setLoading(true);
    setError(null);
    api<ReceiptDetail>(`/receipts/${receiptId}`)
      .then(setReceipt)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load the receipt'))
      .finally(() => setLoading(false));
  }, [receiptId]);

  useEffect(() => {
    setReceipt(null);
    load();
  }, [load]);

  return (
    <Modal
      open={!!receiptId}
      onClose={onClose}
      title={receipt ? `Receipt ${receipt.receiptNumber}` : 'Receipt'}
      description={receipt ? `${receipt.type === 'REFUND' ? 'Refund receipt' : 'Payment receipt'} · ${formatMinor(receipt.totalMinor, receipt.currency)}` : undefined}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn-gold" onClick={() => window.print()} disabled={!receipt}>
            Print receipt
          </button>
        </>
      }
    >
      {loading && !receipt ? (
        <SkeletonRows rows={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : receipt ? (
        <div>
          {/* The modal chrome is hidden by print CSS; only .print-area reaches the printer. */}
          <ReceiptPaper receipt={receipt} />
          <p className="mt-3 text-center text-xs text-ink-2">Issued {formatDate(receipt.issuedAt, true)}. Receipts are append-only and cannot be edited.</p>
        </div>
      ) : null}
    </Modal>
  );
}
