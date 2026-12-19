'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatDate, formatMinor, bpsToPercent } from '@/lib/format';
import { useRealtime } from '@/lib/realtime';
import {
  ORDER_ACTIONS,
  ORDER_STATUS_TONE,
  actionLabel,
  label,
  orderTypeLabel,
  type DiningTable,
  type Menu,
  type OrderRow,
  type OrderStatus,
} from '@/lib/restaurant';
import type { Paginated } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, PageHeader, SkeletonRows, Spinner } from '@/components/ui';
import { ItemConfigurator, type ChosenLine, type LinePreview } from '@/components/ItemConfigurator';

const TABS: Array<{ key: string; label: string; query: { status?: string; active?: string } }> = [
  { key: 'active', label: 'Active', query: { active: 'true' } },
  { key: 'PENDING', label: 'Pending', query: { status: 'PENDING' } },
  { key: 'CONFIRMED', label: 'Confirmed', query: { status: 'CONFIRMED' } },
  { key: 'PREPARING', label: 'Preparing', query: { status: 'PREPARING' } },
  { key: 'READY', label: 'Ready', query: { status: 'READY' } },
  { key: 'SERVED', label: 'Served', query: { status: 'SERVED' } },
  { key: 'CLOSED', label: 'Completed / cancelled', query: { status: 'COMPLETED,CANCELLED' } },
  { key: 'all', label: 'All', query: {} },
];

function StatusPill({ status }: { status: string }) {
  return <span className={`badge ${ORDER_STATUS_TONE[status] ?? 'badge-neutral'}`}>{label(status)}</span>;
}

interface CartLine {
  key: string;
  line: ChosenLine;
  preview: LinePreview;
}

export default function OrdersPage() {
  const toast = useToast();
  const { me, hasPermission } = useAuth();
  const { branchId } = useBranch();
  const currency = me?.tenant?.currency ?? 'ETB';
  const taxBps = me?.tenant?.taxRateBps ?? 0;
  const serviceBps = me?.tenant?.serviceChargeBps ?? 0;

  const canCreate = hasPermission('orders:create');
  const canUpdate = hasPermission('orders:update');
  const canCancel = hasPermission('orders:cancel');

  const [tab, setTab] = useState('active');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Paginated<OrderRow> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<OrderRow | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [cancelNote, setCancelNote] = useState('');
  const [cancelMode, setCancelMode] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // New order builder
  const [builderOpen, setBuilderOpen] = useState(false);
  const [tables, setTables] = useState<DiningTable[] | null>(null);
  const [menu, setMenu] = useState<Menu[] | null>(null);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
  const [tableId, setTableId] = useState('');
  const [guestCount, setGuestCount] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [configItem, setConfigItem] = useState<{ item: Menu['categories'][number]['items'][number]; categoryId: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(
    (silent = false) => {
      if (!branchId) return;
      if (!silent) setError(null);
      const q = TABS.find((t) => t.key === tab)?.query ?? {};
      api<Paginated<OrderRow>>('/orders', {
        query: { branchId, pageSize: 50, ...q, ...(search.trim() ? { search: search.trim() } : {}) },
      })
        .then((res) => setData(res))
        .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load orders'));
    },
    [branchId, tab, search],
  );

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const loadDetail = useCallback((id: string, silent = false) => {
    if (!silent) setDetailError(null);
    api<OrderRow>(`/orders/${id}`)
      .then((res) => setDetail(res))
      .catch((err) => setDetailError(err instanceof ApiError ? err.message : 'Unable to load the order'));
  }, []);

  useEffect(() => {
    if (!detailId) {
      setDetail(null);
      return;
    }
    setDetail(null);
    setCancelMode(false);
    setCancelNote('');
    setActionError(null);
    loadDetail(detailId);
  }, [detailId, loadDetail]);

  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      load(true);
      setDetailId((cur) => {
        if (cur) loadDetail(cur, true);
        return cur;
      });
    }, 300);
  }, [load, loadDetail]);

  useEffect(() => () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
  }, []);

  const { connected } = useRealtime(
    {
      'order.created': scheduleRefresh,
      'order.confirmed': scheduleRefresh,
      'order.preparing': scheduleRefresh,
      'order.ready': scheduleRefresh,
      'order.served': scheduleRefresh,
      'order.completed': scheduleRefresh,
      'order.cancelled': scheduleRefresh,
      'table.status_changed': scheduleRefresh,
    },
    Boolean(branchId),
  );

  // ── Status actions ─────────────────────────────────────────────────────────
  const runAction = async (order: OrderRow, next: OrderStatus, note?: string) => {
    setActionBusy(next);
    setActionError(null);
    try {
      await api(`/orders/${order.id}/status`, { method: 'PATCH', body: note ? { status: next, note } : { status: next } });
      toast.success(`${order.orderNumber} → ${label(next)}`);
      setCancelMode(false);
      setCancelNote('');
      load(true);
      loadDetail(order.id, true);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to update the order');
    } finally {
      setActionBusy(null);
    }
  };

  // ── Builder ────────────────────────────────────────────────────────────────
  const openBuilder = async () => {
    setBuilderOpen(true);
    setBuilderError(null);
    setOrderType('DINE_IN');
    setTableId('');
    setGuestCount('');
    setOrderNotes('');
    setCart([]);
    setConfigItem(null);
    setTables(null);
    setMenu(null);
    try {
      const [t, m] = await Promise.all([api<DiningTable[]>('/tables', { query: { branchId } }), api<Menu[]>('/menu', { query: { branchId } })]);
      setTables(t.filter((x) => x.isActive && x.status !== 'OUT_OF_SERVICE'));
      const usable = m.filter((x) => x.isActive);
      setMenu(usable);
      setCategoryId(usable[0]?.categories[0]?.id ?? null);
    } catch (err) {
      setBuilderError(err instanceof ApiError ? err.message : 'Unable to load the menu and tables');
    }
  };

  const activeMenu = useMemo(() => menu?.find((m) => m.isDefault) ?? menu?.[0] ?? null, [menu]);
  const activeCategory = useMemo(() => activeMenu?.categories.find((c) => c.id === categoryId) ?? activeMenu?.categories[0] ?? null, [activeMenu, categoryId]);

  const addToCart = (line: ChosenLine, preview: LinePreview) => {
    const sig = JSON.stringify([line.menuItemId, line.variantId ?? null, [...(line.modifierIds ?? [])].sort(), line.specialInstructions ?? null]);
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === sig);
      if (idx >= 0) {
        const copy = [...prev];
        const merged = Math.min(99, copy[idx].line.quantity + line.quantity);
        copy[idx] = { ...copy[idx], line: { ...copy[idx].line, quantity: merged }, preview: { ...copy[idx].preview, quantity: merged } };
        return copy;
      }
      return [...prev, { key: sig, line, preview }];
    });
    setConfigItem(null);
  };

  const changeQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.key !== key) return c;
          const q = Math.min(99, c.line.quantity + delta);
          return q <= 0 ? null : { ...c, line: { ...c.line, quantity: q }, preview: { ...c.preview, quantity: q } };
        })
        .filter((c): c is CartLine => c !== null),
    );
  };

  const totals = useMemo(() => {
    const subtotalMinor = cart.reduce((s, c) => s + c.preview.unitPriceMinor * c.line.quantity, 0);
    const serviceChargeMinor = Math.round((subtotalMinor * serviceBps) / 10000);
    const taxMinor = Math.round(((subtotalMinor + serviceChargeMinor) * taxBps) / 10000);
    return { subtotalMinor, serviceChargeMinor, taxMinor, totalMinor: subtotalMinor + serviceChargeMinor + taxMinor };
  }, [cart, serviceBps, taxBps]);

  const submitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) return;
    if (orderType === 'DINE_IN' && !tableId) {
      setBuilderError('Please choose a table for a dine-in order');
      return;
    }
    if (cart.length === 0) {
      setBuilderError('Add at least one item to the order');
      return;
    }
    setSubmitting(true);
    setBuilderError(null);
    try {
      const created = await api<OrderRow>('/orders', {
        method: 'POST',
        body: {
          branchId,
          ...(tableId ? { tableId } : {}),
          type: orderType,
          ...(guestCount ? { guestCount: Number(guestCount) } : {}),
          ...(orderNotes.trim() ? { notes: orderNotes.trim() } : {}),
          items: cart.map((c) => c.line),
        },
      });
      toast.success(`Order ${created.orderNumber} sent to the kitchen`);
      setBuilderOpen(false);
      load(true);
      setDetailId(created.id);
    } catch (err) {
      setBuilderError(err instanceof ApiError ? err.message : 'Unable to place the order');
    } finally {
      setSubmitting(false);
    }
  };

  const nextStatuses = detail ? ORDER_ACTIONS[detail.status] ?? [] : [];
  const canRun = (s: OrderStatus) => (s === 'CANCELLED' ? canCancel : canUpdate);

  return (
    <div>
      <PageHeader
        title="Orders"
        subtitle="Every order from QR tables, waiters and room service in one live queue."
        actions={
          <>
            <span className="hidden items-center gap-1.5 text-xs text-ink-2 sm:flex" title={connected ? 'Realtime connected' : 'Realtime reconnecting'}>
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: connected ? 'var(--success)' : 'var(--warning)' }} aria-hidden />
              {connected ? 'Live' : 'Reconnecting…'}
            </span>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => load()} disabled={!branchId}>
              Refresh
            </button>
            {canCreate && (
              <button type="button" className="btn btn-gold" onClick={openBuilder} disabled={!branchId}>
                + New order
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter orders by status">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`badge cursor-pointer border px-3 py-1.5 text-xs transition ${tab === t.key ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)] text-ink' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            load();
            setTimeout(() => setBusy(false), 300);
          }}
        >
          <label className="sr-only" htmlFor="order-search">
            Search orders
          </label>
          <input id="order-search" className="input max-w-sm" placeholder="Search by order number or guest name…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button type="submit" className="btn btn-outline" disabled={busy}>
            {busy ? <Spinner size={14} /> : null} Search
          </button>
        </form>
      </div>

      <div className="card overflow-hidden">
        {!branchId ? (
          <EmptyState title="Choose a branch" description="Select a branch in the top bar to see its orders." />
        ) : error ? (
          <ErrorState message={error} onRetry={() => load()} />
        ) : !data ? (
          <SkeletonRows rows={5} />
        ) : data.rows.length === 0 ? (
          <EmptyState
            title="No orders here"
            description={tab === 'active' ? 'Active orders will appear here the moment a guest or waiter places one.' : 'Try a different status tab or clear the search.'}
            action={canCreate ? <button type="button" className="btn btn-gold btn-sm" onClick={openBuilder}>+ New order</button> : undefined}
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Type</th>
                  <th>Guest</th>
                  <th className="text-right">Items</th>
                  <th className="text-right">Total</th>
                  <th>Status</th>
                  <th>Placed</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <button type="button" className="font-mono text-sm font-semibold hover:underline" onClick={() => setDetailId(o.id)}>
                        {o.orderNumber}
                      </button>
                      <p className="text-xs text-ink-2">{o.source === 'GUEST_QR' ? 'Guest QR' : o.source === 'WAITER' ? `Waiter${o.waiter ? ` · ${o.waiter.firstName}` : ''}` : label(o.source)}</p>
                    </td>
                    <td className="text-sm">
                      {orderTypeLabel(o.type)}
                      {o.table && <p className="text-xs text-ink-2">{o.table.name}</p>}
                    </td>
                    <td className="text-sm">{o.guestName || (o.guestCount ? `${o.guestCount} guest${o.guestCount === 1 ? '' : 's'}` : '—')}</td>
                    <td className="tabular text-right text-sm">{o._count?.items ?? '—'}</td>
                    <td className="tabular text-right text-sm font-semibold">{formatMinor(o.totalMinor, o.currency)}</td>
                    <td>
                      <StatusPill status={o.status} />
                    </td>
                    <td className="whitespace-nowrap text-sm text-ink-2">{formatDate(o.createdAt, true)}</td>
                    <td className="text-right">
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setDetailId(o.id)}>
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-line px-4 py-2.5 text-xs text-ink-2">
              Showing {data.rows.length} of {data.total} order{data.total === 1 ? '' : 's'}
            </p>
          </div>
        )}
      </div>

      {/* ── Order detail ─────────────────────────────────────────────────────── */}
      <Modal open={Boolean(detailId)} title={detail ? `Order ${detail.orderNumber}` : 'Order'} description={detail ? `${orderTypeLabel(detail.type)}${detail.table ? ` · ${detail.table.name}` : ''} · ${formatDate(detail.createdAt, true)}` : undefined} onClose={() => setDetailId(null)} wide>
        {detailError ? (
          <ErrorState message={detailError} onRetry={() => detailId && loadDetail(detailId)} />
        ) : !detail ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-ink-2">
            <Spinner size={18} /> Loading order…
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill status={detail.status} />
              {detail.source === 'GUEST_QR' && <span className="badge badge-neutral">Guest QR</span>}
              {detail.waiter && (
                <span className="text-xs text-ink-2">
                  Waiter: {detail.waiter.firstName} {detail.waiter.lastName}
                </span>
              )}
              {detail.guestName && <span className="text-xs text-ink-2">Guest: {detail.guestName}</span>}
              {detail.guestCount && <span className="text-xs text-ink-2">{detail.guestCount} guests</span>}
            </div>

            {detail.notes && (
              <div className="rounded-xl border border-line bg-surface-2/60 px-4 py-2.5 text-sm">
                <span className="font-semibold">Notes: </span>
                {detail.notes}
              </div>
            )}

            <div>
              <h3 className="mb-2 text-sm font-bold">Items</h3>
              <ul className="divide-y divide-[var(--line)] rounded-xl border border-line">
                {(detail.items ?? []).map((it) => (
                  <li key={it.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium">
                        <span className="tabular mr-1.5 text-ink-2">{it.quantity}×</span>
                        {it.nameSnapshot}
                        {it.status === 'CANCELLED' && <span className="ml-2 text-xs" style={{ color: 'var(--danger)' }}>cancelled</span>}
                      </p>
                      {Array.isArray(it.modifiersSnapshot) && it.modifiersSnapshot.length > 0 && (
                        <p className="text-xs text-ink-2">{it.modifiersSnapshot.map((m) => m.name).join(', ')}</p>
                      )}
                      {it.specialInstructions && <p className="text-xs italic text-ink-2">“{it.specialInstructions}”</p>}
                    </div>
                    <span className="tabular shrink-0 text-ink-2">{formatMinor(it.lineTotalMinor, detail.currency)}</span>
                  </li>
                ))}
              </ul>
            </div>

            <dl className="ml-auto max-w-xs space-y-1 text-sm">
              <div className="flex justify-between gap-6">
                <dt className="text-ink-2">Subtotal</dt>
                <dd className="tabular">{formatMinor(detail.subtotalMinor, detail.currency)}</dd>
              </div>
              {detail.discountMinor > 0 && (
                <div className="flex justify-between gap-6">
                  <dt className="text-ink-2">Discount</dt>
                  <dd className="tabular">−{formatMinor(detail.discountMinor, detail.currency)}</dd>
                </div>
              )}
              {detail.serviceChargeMinor > 0 && (
                <div className="flex justify-between gap-6">
                  <dt className="text-ink-2">Service charge</dt>
                  <dd className="tabular">{formatMinor(detail.serviceChargeMinor, detail.currency)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-6">
                <dt className="text-ink-2">Tax</dt>
                <dd className="tabular">{formatMinor(detail.taxMinor, detail.currency)}</dd>
              </div>
              <div className="flex justify-between gap-6 border-t border-line pt-1.5 text-base font-bold">
                <dt>Total</dt>
                <dd className="tabular">{formatMinor(detail.totalMinor, detail.currency)}</dd>
              </div>
            </dl>

            {(detail.kitchenTickets ?? []).length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-bold">Kitchen tickets</h3>
                <ul className="space-y-1.5">
                  {(detail.kitchenTickets ?? []).map((t) => (
                    <li key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs">
                      <span className="font-mono font-semibold">{t.ticketNumber}</span>
                      {t.station && <span className="text-ink-2">{t.station.name}</span>}
                      <span className={`badge ${ORDER_STATUS_TONE[t.status] ?? 'badge-neutral'}`}>{label(t.status)}</span>
                      {t.priority !== 'NORMAL' && <span className={`badge ${ORDER_STATUS_TONE[t.priority]}`}>{label(t.priority)}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(detail.statusHistory ?? []).length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-bold">History</h3>
                <ol className="space-y-1.5 border-l-2 border-line pl-3 text-xs">
                  {(detail.statusHistory ?? []).map((h) => (
                    <li key={h.id}>
                      <span className="font-semibold">{h.fromStatus ? `${label(h.fromStatus)} → ` : ''}{label(h.toStatus)}</span>
                      <span className="text-ink-2"> · {formatDate(h.createdAt, true)} · {h.changedByType.toLowerCase()}</span>
                      {h.note && <span className="block text-ink-2">“{h.note}”</span>}
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {nextStatuses.length > 0 && (
              <div className="border-t border-line pt-4">
                {actionError && (
                  <p role="alert" className="mb-3 rounded-lg px-3 py-2 text-sm" style={{ background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
                    {actionError}
                  </p>
                )}
                {cancelMode ? (
                  <div className="space-y-3">
                    <label className="label" htmlFor="cancel-note">
                      Reason for cancelling <span aria-hidden>*</span>
                    </label>
                    <textarea id="cancel-note" className="input" rows={2} maxLength={240} value={cancelNote} onChange={(e) => setCancelNote(e.target.value)} placeholder="e.g. Guest left before the food was prepared" />
                    <div className="flex flex-wrap justify-end gap-2">
                      <button type="button" className="btn btn-outline" onClick={() => setCancelMode(false)} disabled={Boolean(actionBusy)}>
                        Keep order
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={Boolean(actionBusy) || cancelNote.trim().length < 2}
                        onClick={() => runAction(detail, 'CANCELLED', cancelNote.trim())}
                      >
                        {actionBusy === 'CANCELLED' ? 'Cancelling…' : 'Confirm cancellation'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap justify-end gap-2">
                    {nextStatuses.map((s) => {
                      const allowed = canRun(s);
                      return (
                        <button
                          key={s}
                          type="button"
                          className={`btn ${s === 'CANCELLED' ? 'btn-outline' : 'btn-gold'}`}
                          style={s === 'CANCELLED' ? { color: 'var(--danger)' } : undefined}
                          disabled={Boolean(actionBusy) || !allowed}
                          title={!allowed ? 'You do not have permission for this action' : undefined}
                          onClick={() => (s === 'CANCELLED' ? setCancelMode(true) : runAction(detail, s))}
                        >
                          {actionBusy === s ? 'Working…' : actionLabel(s)}
                        </button>
                      );
                    })}
                  </div>
                )}
                {nextStatuses.some((s) => !canRun(s)) && !cancelMode && (
                  <p className="mt-2 text-right text-xs text-ink-2">Some actions are hidden based on your role.</p>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* ── New order builder ────────────────────────────────────────────────── */}
      <Modal
        open={builderOpen}
        title="New waiter order"
        description="Build the order and send it straight to the kitchen."
        onClose={() => !submitting && setBuilderOpen(false)}
        wide
        footer={
          <>
            <span className="mr-auto text-sm text-ink-2">
              {cart.length} line{cart.length === 1 ? '' : 's'} · <span className="font-semibold text-ink">{formatMinor(totals.totalMinor, currency)}</span>
            </span>
            <button type="button" className="btn btn-outline" onClick={() => setBuilderOpen(false)} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" form="new-order-form" className="btn btn-gold" disabled={submitting || cart.length === 0}>
              {submitting ? 'Sending…' : 'Send to kitchen'}
            </button>
          </>
        }
      >
        <form id="new-order-form" onSubmit={submitOrder} className="space-y-4" noValidate>
          {builderError && (
            <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
              {builderError}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="label" htmlFor="nd-type">
                Order type
              </label>
              <select id="nd-type" className="input" value={orderType} onChange={(e) => setOrderType(e.target.value as 'DINE_IN' | 'TAKEAWAY')} disabled={submitting}>
                <option value="DINE_IN">Dine-in</option>
                <option value="TAKEAWAY">Takeaway</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="nd-table">
                Table {orderType === 'TAKEAWAY' && <span className="font-normal">(optional)</span>}
              </label>
              <select id="nd-table" className="input" value={tableId} onChange={(e) => setTableId(e.target.value)} disabled={submitting || !tables}>
                <option value="">{tables ? 'Select table…' : 'Loading…'}</option>
                {(tables ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.zone ? ` · ${t.zone}` : ''} ({label(t.status)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="nd-guests">
                Guests
              </label>
              <input id="nd-guests" className="input tabular" inputMode="numeric" placeholder="e.g. 2" value={guestCount} onChange={(e) => setGuestCount(e.target.value.replace(/\D/g, '').slice(0, 3))} disabled={submitting} />
            </div>
            <div>
              <label className="label" htmlFor="nd-notes">
                Order notes
              </label>
              <input id="nd-notes" className="input" maxLength={500} placeholder="Allergies, timing…" value={orderNotes} onChange={(e) => setOrderNotes(e.target.value)} disabled={submitting} />
            </div>
          </div>

          {!menu || !tables ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-ink-2">
              <Spinner size={16} /> Loading menu…
            </div>
          ) : !activeMenu || activeMenu.categories.length === 0 ? (
            <EmptyState title="No menu items yet" description="Add categories and dishes in the Menu section first." />
          ) : (
            <div className="grid gap-4 md:grid-cols-[1.4fr_1fr]">
              <div>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {activeMenu.categories.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`badge cursor-pointer border px-3 py-1.5 ${activeCategory?.id === c.id ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)] text-ink' : 'border-line text-ink-2 hover:text-ink'}`}
                      onClick={() => setCategoryId(c.id)}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
                <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {(activeCategory?.items ?? []).map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        disabled={!item.isAvailable}
                        onClick={() => setConfigItem({ item, categoryId: activeCategory!.id })}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-2.5 text-left text-sm transition hover:border-[var(--gold)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{item.name}</span>
                          {item.variants.length > 0 && <span className="text-xs text-ink-2">{item.variants.map((v) => v.name).join(' · ')}</span>}
                          {!item.isAvailable && <span className="text-xs" style={{ color: 'var(--danger)' }}>Unavailable</span>}
                        </span>
                        <span className="tabular shrink-0 text-ink-2">{formatMinor(item.basePriceMinor, currency)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl border border-line bg-surface-2/40 p-3">
                <h3 className="mb-2 text-sm font-bold">Order lines</h3>
                {cart.length === 0 ? (
                  <p className="py-6 text-center text-sm text-ink-2">Tap a dish to add it.</p>
                ) : (
                  <ul className="max-h-56 space-y-2 overflow-y-auto">
                    {cart.map((c) => (
                      <li key={c.key} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium">
                              {c.preview.name}
                              {c.preview.variantName ? ` · ${c.preview.variantName}` : ''}
                            </p>
                            {c.preview.modifierNames.length > 0 && <p className="text-xs text-ink-2">{c.preview.modifierNames.join(', ')}</p>}
                            {c.preview.specialInstructions && <p className="text-xs italic text-ink-2">“{c.preview.specialInstructions}”</p>}
                          </div>
                          <span className="tabular shrink-0 text-sm">{formatMinor(c.preview.unitPriceMinor * c.line.quantity, currency)}</span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <button type="button" className="btn btn-outline btn-sm px-2 py-0.5" onClick={() => changeQty(c.key, -1)} aria-label={`Remove one ${c.preview.name}`}>
                            −
                          </button>
                          <span className="tabular w-6 text-center text-xs font-semibold">{c.line.quantity}</span>
                          <button type="button" className="btn btn-outline btn-sm px-2 py-0.5" onClick={() => changeQty(c.key, 1)} aria-label={`Add one ${c.preview.name}`}>
                            +
                          </button>
                          <button type="button" className="ml-auto text-xs text-ink-2 hover:underline" onClick={() => setCart((prev) => prev.filter((x) => x.key !== c.key))}>
                            Remove
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <dl className="mt-3 space-y-1 border-t border-line pt-2 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-ink-2">Subtotal</dt>
                    <dd className="tabular">{formatMinor(totals.subtotalMinor, currency)}</dd>
                  </div>
                  {serviceBps > 0 && (
                    <div className="flex justify-between">
                      <dt className="text-ink-2">Service charge ({bpsToPercent(serviceBps)}%)</dt>
                      <dd className="tabular">{formatMinor(totals.serviceChargeMinor, currency)}</dd>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <dt className="text-ink-2">Tax ({bpsToPercent(taxBps)}%)</dt>
                    <dd className="tabular">{formatMinor(totals.taxMinor, currency)}</dd>
                  </div>
                  <div className="flex justify-between pt-1 text-sm font-bold">
                    <dt>Estimated total</dt>
                    <dd className="tabular">{formatMinor(totals.totalMinor, currency)}</dd>
                  </div>
                  <p className="pt-1 text-[11px] text-ink-2">Final amounts are calculated by the server when the order is placed.</p>
                </dl>
              </div>
            </div>
          )}
        </form>
      </Modal>

      <ItemConfigurator
        item={configItem ? { ...configItem.item, modifierGroups: configItem.item.modifierGroups } : null}
        currency={currency}
        confirmLabel="Add to order"
        onClose={() => setConfigItem(null)}
        onConfirm={addToCart}
      />
    </div>
  );
}
