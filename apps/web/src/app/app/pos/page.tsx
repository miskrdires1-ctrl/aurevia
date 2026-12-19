'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatDate, formatMinor } from '@/lib/format';
import {
  FINANCE_STATUS_TONE,
  varianceTone,
  type BillRow,
  type RegisterRow,
  type ShiftDetail,
} from '@/lib/finance';
import { label, majorToMinor, orderTypeLabel, type OrderRow } from '@/lib/restaurant';
import { useRealtime } from '@/lib/realtime';
import type { Paginated } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { BillPanel } from '@/components/BillPanel';
import { PosNewSale } from '@/components/PosNewSale';
import { ReceiptModal } from '@/components/ReceiptView';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, Field, PageHeader, SkeletonRows, Spinner } from '@/components/ui';

const PAGE_SIZE = 10;

const BILL_TABS: Array<{ key: 'open' | 'settled' | 'all'; label: string }> = [
  { key: 'open', label: 'Open bills' },
  { key: 'settled', label: 'Settled' },
  { key: 'all', label: 'All' },
];

// ── Open shift dialog ────────────────────────────────────────────────────────

function OpenShiftDialog({
  open,
  branchId,
  branchName,
  currency,
  onClose,
  onOpened,
}: {
  open: boolean;
  branchId: string | null;
  branchName: string;
  currency: string;
  onClose: () => void;
  onOpened: (shift: ShiftDetail) => void;
}) {
  const toast = useToast();
  const [registers, setRegisters] = useState<RegisterRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [registerId, setRegisterId] = useState('');
  const [floatInput, setFloatInput] = useState('0.00');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    if (!branchId) return;
    setRegisters(null);
    setLoadError(null);
    api<RegisterRow[]>('/pos/registers', { query: { branchId } })
      .then((rows) => {
        setRegisters(rows);
        const free = rows.filter((r) => r.isActive && !r.openShift);
        setRegisterId(free[0]?.id ?? '');
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'Unable to load registers'));
  }, [branchId]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFloatInput('0.00');
    setNotes('');
    load();
  }, [open, load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) return;
    setError(null);
    if (!registerId) {
      setError('Choose an available register');
      return;
    }
    const floatMinor = majorToMinor(floatInput.trim() === '' ? '0' : floatInput.trim());
    if (floatMinor === null) {
      setError('Enter the opening float as an amount, e.g. 500.00');
      return;
    }
    setSaving(true);
    try {
      const shift = await api<ShiftDetail>('/pos/shifts', {
        method: 'POST',
        body: { branchId, registerId, openingFloatMinor: floatMinor, ...(notes.trim() ? { notes: notes.trim() } : {}) },
      });
      toast.success(`Shift opened on ${shift.registerName} with a float of ${formatMinor(shift.openingFloatMinor, currency)}`);
      onOpened(shift);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to open the shift');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Open cashier shift"
      description={branchId ? `Branch: ${branchName}` : 'Choose an active branch first'}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="pos-open-shift-form" className="btn btn-gold" disabled={saving || !registerId}>
            {saving ? <Spinner size={16} /> : null}
            {saving ? 'Opening…' : 'Open shift'}
          </button>
        </>
      }
    >
      <form id="pos-open-shift-form" onSubmit={submit} className="space-y-4">
        {loadError ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : !registers ? (
          <SkeletonRows rows={4} />
        ) : registers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-ink-2">
            No cash registers exist at this branch yet. A finance manager can add one under <strong>Finance → Shifts &amp; registers</strong>.
          </div>
        ) : (
          <Field label="Register" htmlFor="open-shift-register">
            <div className="space-y-2" role="radiogroup" aria-label="Select a register">
              {registers.map((r) => {
                const disabled = !r.isActive || !!r.openShift;
                const selected = registerId === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={disabled}
                    onClick={() => setRegisterId(r.id)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition ${
                      selected ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_12%,transparent)]' : 'border-line'
                    } ${disabled ? 'cursor-not-allowed opacity-60' : 'hover:border-[var(--gold)]'}`}
                  >
                    <span>
                      <span className="block font-semibold">{r.name}</span>
                      <span className="block font-mono text-[11px] text-ink-2">{r.code}</span>
                    </span>
                    <span className="text-right text-xs text-ink-2">
                      {!r.isActive ? 'Inactive' : r.openShift ? `In use by ${r.openShift.cashierName} since ${formatDate(r.openShift.openedAt, true)}` : 'Available'}
                    </span>
                  </button>
                );
              })}
            </div>
          </Field>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={`Opening float (${currency})`} htmlFor="open-shift-float" hint="Cash already in the drawer when the shift starts.">
            <input id="open-shift-float" className="input tabular" inputMode="decimal" autoComplete="off" value={floatInput} onChange={(e) => setFloatInput(e.target.value)} />
          </Field>
          <Field label="Notes (optional)" htmlFor="open-shift-notes">
            <input id="open-shift-notes" className="input" maxLength={400} autoComplete="off" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Morning shift" />
          </Field>
        </div>

        {error && (
          <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

// ── Close shift dialog ───────────────────────────────────────────────────────

function CloseShiftDialog({
  open,
  shiftId,
  currency,
  onClose,
  onClosed,
}: {
  open: boolean;
  shiftId: string | null;
  currency: string;
  onClose: () => void;
  onClosed: (shift: ShiftDetail) => void;
}) {
  const toast = useToast();
  const [detail, setDetail] = useState<ShiftDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cashInput, setCashInput] = useState('');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<ShiftDetail | null>(null);

  const load = useCallback(() => {
    if (!shiftId) return;
    setLoading(true);
    setLoadError(null);
    api<ShiftDetail>(`/pos/shifts/${shiftId}`)
      .then(setDetail)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'Unable to load the shift'))
      .finally(() => setLoading(false));
  }, [shiftId]);

  const wasOpen = useRef(false);
  useEffect(() => {
    // Reset only on the open transition: closing the shift clears the parent's
    // shift (shiftId becomes null) and the closed-summary view must survive it.
    if (open && !wasOpen.current) {
      setDetail(null);
      setResult(null);
      setError(null);
      setCashInput('');
      setCounts({});
      setNotes('');
      load();
    }
    wasOpen.current = open;
  }, [open, load]);

  const cashMinor = useMemo(() => (cashInput.trim() === '' ? null : majorToMinor(cashInput.trim())), [cashInput]);
  const nonCashMinor = useMemo(() => {
    const out: Record<string, number | null> = {};
    for (const [k, v] of Object.entries(counts)) out[k] = v.trim() === '' ? null : majorToMinor(v.trim());
    return out;
  }, [counts]);

  const live = (result ?? detail) as ShiftDetail | null;

  const requiredNonCash = useMemo(() => (live ? live.methods.filter((m) => m.methodKind !== 'CASH' && m.expectedMinor !== 0) : []), [live]);

  const totalVariance = useMemo(() => {
    if (!live) return 0;
    let v = 0;
    if (cashMinor !== null) v += cashMinor - live.expectedCashMinor;
    for (const m of requiredNonCash) {
      const counted = nonCashMinor[m.methodKind];
      if (counted !== null && counted !== undefined) v += counted - m.expectedMinor;
    }
    return v;
  }, [live, cashMinor, nonCashMinor, requiredNonCash]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shiftId || !live) return;
    setError(null);
    if (cashInput.trim() === '' || cashMinor === null) {
      setError('Enter the cash counted in the drawer (enter 0 if the drawer is empty)');
      return;
    }
    const methodCounts: Array<{ methodKind: string; countedMinor: number }> = [];
    for (const m of requiredNonCash) {
      const counted = nonCashMinor[m.methodKind];
      if (counted === null || counted === undefined) {
        setError(`Enter the amount counted for ${m.label} (expected ${formatMinor(m.expectedMinor, currency)})`);
        return;
      }
      methodCounts.push({ methodKind: m.methodKind, countedMinor: counted });
    }
    setSaving(true);
    try {
      const closed = await api<ShiftDetail>(`/pos/shifts/${shiftId}/close`, {
        method: 'POST',
        body: { countedCashMinor: cashMinor, ...(methodCounts.length ? { methodCounts } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}) },
      });
      setResult(closed);
      const v = closed.varianceMinor ?? 0;
      toast.success(v === 0 ? 'Shift closed — cash drawer balanced' : `Shift closed with a ${v > 0 ? 'surplus' : 'shortage'} of ${formatMinor(Math.abs(v), currency)}`);
      onClosed(closed);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to close the shift');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={result ? 'Shift closed' : 'Close shift'}
      description={live ? `${live.registerName} (${live.registerCode}) · ${live.branchName} · opened ${formatDate(live.openedAt, true)} by ${live.cashierName}` : undefined}
      footer={
        result ? (
          <button type="button" className="btn btn-gold" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" form="pos-close-shift-form" className="btn btn-gold" disabled={saving || !live}>
              {saving ? <Spinner size={16} /> : null}
              {saving ? 'Closing…' : 'Close shift'}
            </button>
          </>
        )
      }
    >
      {loading && !detail ? (
        <SkeletonRows rows={6} />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={load} />
      ) : !live ? null : result ? (
        <div className="space-y-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-line bg-surface-2 p-3">
              <p className="label !mb-0">Expected cash</p>
              <p className="tabular text-lg font-bold">{formatMinor(result.expectedCashMinor, currency)}</p>
            </div>
            <div className="rounded-xl border border-line bg-surface-2 p-3">
              <p className="label !mb-0">Counted cash</p>
              <p className="tabular text-lg font-bold">{formatMinor(result.countedCashMinor ?? 0, currency)}</p>
            </div>
            <div className="rounded-xl border border-line bg-surface-2 p-3">
              <p className="label !mb-0">Cash variance</p>
              <p className={`tabular text-lg font-bold ${varianceTone(result.varianceMinor)}`}>{formatMinor(result.varianceMinor ?? 0, currency)}</p>
            </div>
          </div>
          <div className="table-wrap rounded-xl border border-line">
            <table className="table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th className="text-right">Expected</th>
                  <th className="text-right">Counted</th>
                  <th className="text-right">Variance</th>
                </tr>
              </thead>
              <tbody>
                {result.reconciliationRecords.map((r) => (
                  <tr key={r.id}>
                    <td>{r.methodKind === 'CASH' ? 'Cash' : result.methods.find((m) => m.methodKind === r.methodKind)?.label ?? label(r.methodKind)}</td>
                    <td className="tabular text-right">{formatMinor(r.expectedMinor, currency)}</td>
                    <td className="tabular text-right">{formatMinor(r.countedMinor, currency)}</td>
                    <td className={`tabular text-right font-semibold ${varianceTone(r.varianceMinor)}`}>{formatMinor(r.varianceMinor, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-ink-2">
            The reconciliation snapshot is stored immutably on the shift and included in the finance reports. {result.notes ? `Notes: ${result.notes}` : ''}
          </p>
        </div>
      ) : (
        <form id="pos-close-shift-form" onSubmit={submit} className="space-y-4 text-sm">
          <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
            Count the drawer and each non-cash tender, then enter what you counted. Expected figures are calculated live from the payments and refunds recorded on this shift.
          </p>
          <div className="table-wrap rounded-xl border border-line">
            <table className="table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th className="text-right">Opening</th>
                  <th className="text-right">Payments</th>
                  <th className="text-right">Refunds</th>
                  <th className="text-right">Expected</th>
                  <th className="text-right">Counted ({currency})</th>
                  <th className="text-right">Variance</th>
                </tr>
              </thead>
              <tbody>
                {live.methods.map((m) => {
                  const isCash = m.methodKind === 'CASH';
                  const required = isCash || m.expectedMinor !== 0;
                  const counted = isCash ? cashMinor : (nonCashMinor[m.methodKind] ?? null);
                  const variance = counted === null ? null : counted - m.expectedMinor;
                  return (
                    <tr key={m.methodKind}>
                      <td className="font-medium">{isCash ? 'Cash' : m.label}</td>
                      <td className="tabular text-right">{formatMinor(m.openingFloatMinor, currency)}</td>
                      <td className="tabular text-right">{formatMinor(m.paymentsMinor, currency)}</td>
                      <td className="tabular text-right">{formatMinor(m.refundsMinor, currency)}</td>
                      <td className="tabular text-right font-semibold">{formatMinor(m.expectedMinor, currency)}</td>
                      <td className="text-right">
                        {required ? (
                          <input
                            aria-label={`${isCash ? 'Cash' : m.label} counted`}
                            className="input tabular !w-28 !py-1 text-right"
                            inputMode="decimal"
                            autoComplete="off"
                            placeholder="0.00"
                            value={isCash ? cashInput : (counts[m.methodKind] ?? '')}
                            onChange={(e) => (isCash ? setCashInput(e.target.value) : setCounts((c) => ({ ...c, [m.methodKind]: e.target.value })))}
                            required={required}
                          />
                        ) : (
                          <span className="text-xs text-ink-2">Not used</span>
                        )}
                      </td>
                      <td className={`tabular text-right font-semibold ${varianceTone(variance)}`}>{variance === null ? '—' : formatMinor(variance, currency)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2 px-3 py-2">
            <span className="text-ink-2">Total variance so far</span>
            <span className={`tabular font-bold ${varianceTone(totalVariance)}`}>{formatMinor(totalVariance, currency)}</span>
          </div>
          <Field label="Notes (optional)" htmlFor="close-shift-notes">
            <input id="close-shift-notes" className="input" maxLength={400} autoComplete="off" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Evening count with supervisor" />
          </Field>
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

// ── Page ─────────────────────────────────────────────────────────────────────

export default function PosPage() {
  const toast = useToast();
  const { me, hasPermission } = useAuth();
  const { branches, branchId } = useBranch();
  const currency = me?.tenant?.currency ?? 'ETB';
  const canUse = hasPermission('pos:use');
  const canCreateOrders = hasPermission('orders:create');

  const activeBranchName = branches.find((b) => b.id === branchId)?.name ?? '';

  // Shift
  const [shift, setShift] = useState<ShiftDetail | null>(null);
  const [shiftLoaded, setShiftLoaded] = useState(false);
  const [shiftError, setShiftError] = useState<string | null>(null);

  const loadShift = useCallback(() => {
    if (!canUse) return;
    setShiftError(null);
    api<ShiftDetail | null>('/pos/shifts/current')
      .then((res) => setShift(res ?? null))
      .catch((err) => setShiftError(err instanceof ApiError ? err.message : 'Unable to load your shift'))
      .finally(() => setShiftLoaded(true));
  }, [canUse]);

  useEffect(() => {
    loadShift();
  }, [loadShift]);

  // Bills
  const [tab, setTab] = useState<'open' | 'settled' | 'all'>('open');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [bills, setBills] = useState<Paginated<BillRow> | null>(null);
  const [billsLoading, setBillsLoading] = useState(true);
  const [billsError, setBillsError] = useState<string | null>(null);
  const requestSeq = useMemo(() => ({ n: 0 }), []);

  const loadBills = useCallback(
    (silent = false) => {
      if (!canUse || !branchId) return;
      if (!silent) setBillsError(null);
      if (!silent) setBillsLoading(true);
      const seq = ++requestSeq.n;
      api<Paginated<BillRow>>('/pos/bills', {
        query: { branchId, status: tab, ...(appliedSearch.trim() ? { search: appliedSearch.trim() } : {}), page, pageSize: PAGE_SIZE },
      })
        .then((res) => {
          if (seq === requestSeq.n) setBills(res);
        })
        .catch((err) => {
          if (seq === requestSeq.n) setBillsError(err instanceof ApiError ? err.message : 'Unable to load bills');
        })
        .finally(() => {
          if (seq === requestSeq.n) setBillsLoading(false);
        });
    },
    [canUse, branchId, tab, appliedSearch, page, requestSeq],
  );

  useEffect(() => {
    loadBills();
  }, [loadBills]);

  // Reset pagination when the branch changes
  const [lastBranch, setLastBranch] = useState(branchId);
  if (lastBranch !== branchId) {
    setLastBranch(branchId);
    if (page !== 1) setPage(1);
  }

  const { connected } = useRealtime(
    {
      'payment.completed': () => {
        loadShift();
        loadBills(true);
      },
      'payment.created': () => loadBills(true),
      'payment.verified': () => loadBills(true),
      'payment.failed': () => {
        loadShift();
        loadBills(true);
      },
      'payment.cancelled': () => loadBills(true),
      'payment.refunded': () => {
        loadShift();
        loadBills(true);
      },
      'order.created': () => loadBills(true),
      'order.completed': () => loadBills(true),
      'order.cancelled': () => loadBills(true),
      'order.discount_applied': () => loadBills(true),
      'order.split': () => loadBills(true),
    },
    canUse,
  );

  // Dialogs
  const [openShiftOpen, setOpenShiftOpen] = useState(false);
  const [closeShiftOpen, setCloseShiftOpen] = useState(false);
  const [billOrderId, setBillOrderId] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [newSaleOpen, setNewSaleOpen] = useState(false);

  const totalPages = bills ? Math.max(1, Math.ceil(bills.total / bills.pageSize)) : 1;

  const applySearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput);
  };

  if (!canUse) {
    return (
      <div>
        <PageHeader title="Point of sale" />
        <div className="card p-8 text-center">
          <h3 className="text-base font-bold">You don&apos;t have access to the POS terminal</h3>
          <p className="mt-1 text-sm text-ink-2">The POS is available to cashiers, restaurant managers and business owners with the pos:use permission.</p>
        </div>
      </div>
    );
  }

  const shiftElsewhere = shift && branchId && shift.branchId !== branchId;

  return (
    <div>
      <PageHeader
        title="Point of sale"
        subtitle="Open bills from QR tables, waiters and the counter — take payments, apply discounts, split bills and reconcile your shift."
        actions={
          <>
            <span className="hidden items-center gap-1.5 text-xs text-ink-2 sm:flex" title={connected ? 'Realtime connected' : 'Realtime reconnecting'}>
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: connected ? 'var(--success)' : 'var(--warning)' }} aria-hidden />
              {connected ? 'Live' : 'Reconnecting…'}
            </span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                loadShift();
                loadBills();
              }}
              disabled={!branchId}
            >
              Refresh
            </button>
            {canCreateOrders && (
              <button type="button" className="btn btn-gold" onClick={() => setNewSaleOpen(true)} disabled={!branchId}>
                + New sale
              </button>
            )}
          </>
        }
      />

      {/* Shift bar */}
      <div className="card mb-5 p-4 sm:p-5">
        {shiftError ? (
          <ErrorState message={shiftError} onRetry={loadShift} />
        ) : !shiftLoaded ? (
          <SkeletonRows rows={1} />
        ) : !shift ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: 'var(--warning)' }} aria-hidden />
              <div>
                <p className="font-bold">No open shift</p>
                <p className="text-sm text-ink-2">Open a shift to take cash payments. Your shift ties every cash payment and cash refund to one drawer for reconciliation.</p>
              </div>
            </div>
            <button type="button" className="btn btn-gold" onClick={() => setOpenShiftOpen(true)} disabled={!branchId}>
              Open shift
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: 'var(--success)' }} aria-hidden />
                <div>
                  <p className="font-bold">
                    Shift open · {shift.registerName} <span className="font-mono text-xs font-normal text-ink-2">({shift.registerCode})</span>
                  </p>
                  <p className="text-sm text-ink-2">
                    {shift.branchName} · opened {formatDate(shift.openedAt, true)} by {shift.cashierName}
                    {shift.notes ? ` · ${shift.notes}` : ''}
                  </p>
                </div>
              </div>
              <button type="button" className="btn btn-dark" onClick={() => setCloseShiftOpen(true)}>
                Close shift
              </button>
            </div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-xl border border-line bg-surface-2 p-3">
                <dt className="label !mb-0">Opening float</dt>
                <dd className="tabular font-bold">{formatMinor(shift.openingFloatMinor, currency)}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-2 p-3">
                <dt className="label !mb-0">Cash payments</dt>
                <dd className="tabular font-bold">{formatMinor(shift.cashPaymentsMinor, currency)}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-2 p-3">
                <dt className="label !mb-0">Cash refunds</dt>
                <dd className="tabular font-bold">{formatMinor(shift.cashRefundsMinor, currency)}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-2 p-3">
                <dt className="label !mb-0">Expected in drawer</dt>
                <dd className="tabular text-base font-extrabold" style={{ color: 'var(--gold)' }}>
                  {formatMinor(shift.expectedCashMinor, currency)}
                </dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-2 p-3">
                <dt className="label !mb-0">Non-cash expected</dt>
                <dd className="tabular font-bold">{formatMinor(shift.nonCashExpectedMinor, currency)}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-2 p-3">
                <dt className="label !mb-0">Activity</dt>
                <dd className="tabular font-bold">
                  {shift.paymentsCount} payment{shift.paymentsCount === 1 ? '' : 's'} · {shift.refundsCount} refund{shift.refundsCount === 1 ? '' : 's'}
                </dd>
              </div>
            </dl>
            {shiftElsewhere && (
              <p className="rounded-lg border px-3 py-2 text-xs" style={{ borderColor: 'var(--warning)', color: 'var(--ink)' }}>
                Your open shift is at <strong>{shift.branchName}</strong>, but the selected branch is <strong>{activeBranchName}</strong>. Cash payments for bills at {activeBranchName} need a shift opened at that branch.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Bills */}
      {!branchId ? (
        <div className="card">
          <EmptyState title="Choose a branch" description="Select the active branch from the bar at the top to see its bills." />
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter bills">
              {BILL_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => {
                    setTab(t.key);
                    setPage(1);
                  }}
                  className={`badge cursor-pointer border px-3 py-1.5 text-xs transition ${tab === t.key ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)] text-ink' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <form className="flex gap-2" onSubmit={applySearch}>
              <label className="sr-only" htmlFor="pos-bill-search">
                Search bills
              </label>
              <input id="pos-bill-search" className="input max-w-sm" placeholder="Search by bill number, guest or table…" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
              <button type="submit" className="btn btn-dark">
                Search
              </button>
              {appliedSearch && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setSearchInput('');
                    setAppliedSearch('');
                    setPage(1);
                  }}
                >
                  Clear
                </button>
              )}
            </form>
          </div>

          <div className="card overflow-hidden">
            {billsLoading && !bills ? (
              <SkeletonRows rows={6} />
            ) : billsError ? (
              <ErrorState message={billsError} onRetry={() => loadBills()} />
            ) : !bills || bills.total === 0 ? (
              <EmptyState
                title={tab === 'open' ? 'No open bills' : tab === 'settled' ? 'No settled bills yet' : 'No bills yet'}
                description={
                  appliedSearch.trim()
                    ? 'No bills match this search. Try a different bill number, guest or table.'
                    : tab === 'open'
                      ? 'Bills appear here as soon as an order is placed — from a QR table, a waiter or a new POS sale.'
                      : 'Settled bills will appear here once payment has been taken in full.'
                }
                action={
                  appliedSearch.trim() ? (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        setSearchInput('');
                        setAppliedSearch('');
                        setPage(1);
                      }}
                    >
                      Clear search
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Bill</th>
                        <th>Table / guest</th>
                        <th className="hidden sm:table-cell">Opened</th>
                        <th className="text-right">Total</th>
                        <th className="text-right">Paid</th>
                        <th className="text-right">Due</th>
                        <th className="hidden md:table-cell">Status</th>
                        <th className="w-20" />
                      </tr>
                    </thead>
                    <tbody className={billsLoading ? 'opacity-60' : ''}>
                      {bills.rows.map((b) => (
                        <tr key={b.id}>
                          <td>
                            <span className="font-mono text-sm font-semibold">{b.orderNumber}</span>
                            <span className="block text-xs text-ink-2">
                              {orderTypeLabel(b.type)} · {label(b.source)}
                              {b.tableName ? ` · ${b.tableName}` : ''}
                            </span>
                          </td>
                          <td>
                            {b.guestName ? <span>{b.guestName}</span> : <span className="text-ink-2">{b.tableName ?? '—'}</span>}
                            {b.guestName && b.tableName && <span className="block text-xs text-ink-2">{b.tableName}</span>}
                          </td>
                          <td className="hidden whitespace-nowrap text-ink-2 sm:table-cell">{formatDate(b.createdAt, true)}</td>
                          <td className="tabular text-right font-medium">{formatMinor(b.totalMinor, b.currency)}</td>
                          <td className="tabular text-right text-ink-2">{formatMinor(b.paidMinor, b.currency)}</td>
                          <td className="tabular text-right font-bold" style={{ color: b.dueMinor > 0 ? 'var(--gold)' : undefined }}>
                            {formatMinor(b.dueMinor, b.currency)}
                          </td>
                          <td className="hidden md:table-cell">
                            <span className={`badge ${b.isSettled ? 'badge-success' : 'badge-warning'}`}>{b.isSettled ? 'Settled' : 'Open'}</span>
                          </td>
                          <td className="text-right">
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => setBillOrderId(b.id)}>
                              {b.isSettled ? 'View bill' : 'Open bill'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
                  <span className="text-ink-2 tabular">
                    {(bills.page - 1) * bills.pageSize + 1}–{Math.min(bills.page * bills.pageSize, bills.total)} of {bills.total} bills
                  </span>
                  <div className="flex items-center gap-2">
                    <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1 || billsLoading} onClick={() => setPage((p) => p - 1)}>
                      Previous
                    </button>
                    <span className="tabular text-ink-2">
                      Page {page} of {totalPages}
                    </span>
                    <button type="button" className="btn btn-outline btn-sm" disabled={page >= totalPages || billsLoading} onClick={() => setPage((p) => p + 1)}>
                      Next
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* Dialogs */}
      <OpenShiftDialog
        open={openShiftOpen}
        branchId={branchId}
        branchName={activeBranchName}
        currency={currency}
        onClose={() => setOpenShiftOpen(false)}
        onOpened={(s) => {
          setShift(s);
          setOpenShiftOpen(false);
          loadBills(true);
        }}
      />

      <CloseShiftDialog
        open={closeShiftOpen}
        shiftId={shift?.id ?? null}
        currency={currency}
        onClose={() => {
          setCloseShiftOpen(false);
          loadShift();
          loadBills(true);
        }}
        onClosed={() => {
          loadShift();
          loadBills(true);
        }}
      />

      {billOrderId && !receiptId && (
        <BillPanel
          orderId={billOrderId}
          currency={currency}
          onClose={() => setBillOrderId(null)}
          onChanged={() => {
            loadBills(true);
            loadShift();
          }}
          onOpenReceipt={(id) => setReceiptId(id)}
        />
      )}

      <ReceiptModal receiptId={receiptId} onClose={() => setReceiptId(null)} />

      {canCreateOrders && (
        <PosNewSale
          open={newSaleOpen}
          branchId={branchId}
          currency={currency}
          onClose={() => setNewSaleOpen(false)}
          onCreated={(order: OrderRow) => {
            setNewSaleOpen(false);
            toast.success(`Sale ${order.orderNumber} created — ${formatMinor(order.totalMinor, order.currency)}`);
            setTab('open');
            setPage(1);
            setBillOrderId(order.id);
          }}
        />
      )}
    </div>
  );
}
