'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { formatMinor } from '@/lib/format';
import { newIdempotencyKey } from '@/lib/finance';
import { label, type DiningTable, type Menu, type OrderRow } from '@/lib/restaurant';
import { Modal } from '@/components/Modal';
import { ErrorState, Field, SkeletonRows, Spinner } from '@/components/ui';

interface PosNewSaleProps {
  open: boolean;
  branchId: string | null;
  currency: string;
  onClose: () => void;
  onCreated: (order: OrderRow) => void;
}

/** Quick counter-order composer for the POS: pick items, choose dine-in + table or takeaway, send to the kitchen. */
export function PosNewSale({ open, branchId, currency, onClose, onCreated }: PosNewSaleProps) {
  const [menu, setMenu] = useState<Menu[] | null>(null);
  const [tables, setTables] = useState<DiningTable[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [type, setType] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
  const [tableId, setTableId] = useState('');
  const [guestCount, setGuestCount] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [idemKey, setIdemKey] = useState('');

  const load = useCallback(() => {
    if (!branchId) return;
    setLoadError(null);
    setMenu(null);
    setTables(null);
    Promise.all([api<Menu[]>('/menu', { query: { branchId } }), api<DiningTable[]>('/tables', { query: { branchId } })])
      .then(([m, t]) => {
        setMenu(m);
        setTables(t);
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'Unable to load the menu and tables'));
  }, [branchId]);

  useEffect(() => {
    if (!open) return;
    setCategoryId(null);
    setType('DINE_IN');
    setTableId('');
    setGuestCount('');
    setCart({});
    setError(null);
    setIdemKey(newIdempotencyKey());
    load();
  }, [open, load]);

  const categories = useMemo(() => (menu ?? []).flatMap((m) => m.categories.filter((c) => c.isActive)), [menu]);
  const activeCategory = categories.find((c) => c.id === categoryId) ?? categories[0] ?? null;
  const items = useMemo(() => (activeCategory?.items ?? []).filter((i) => i.isActive && i.isAvailable), [activeCategory]);
  const itemById = useMemo(() => {
    const map = new Map<string, { name: string; priceMinor: number }>();
    for (const c of categories) for (const i of c.items) map.set(i.id, { name: i.name, priceMinor: i.basePriceMinor });
    return map;
  }, [categories]);
  const activeTables = useMemo(() => (tables ?? []).filter((t) => t.isActive), [tables]);
  const cartLines = useMemo(
    () =>
      Object.entries(cart)
        .filter(([, q]) => q > 0)
        .map(([id, qty]) => ({ id, qty, name: itemById.get(id)?.name ?? 'Item', priceMinor: itemById.get(id)?.priceMinor ?? 0 }))
        .filter((l) => itemById.has(l.id)),
    [cart, itemById],
  );
  const subtotalMinor = cartLines.reduce((s, l) => s + l.priceMinor * l.qty, 0);
  const totalQty = cartLines.reduce((s, l) => s + l.qty, 0);

  const change = (id: string, delta: number) => {
    setCart((prev) => {
      const next = Math.min(99, Math.max(0, (prev[id] ?? 0) + delta));
      const copy = { ...prev };
      if (next === 0) delete copy[id];
      else copy[id] = next;
      return copy;
    });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) return;
    setError(null);
    if (type === 'DINE_IN' && !tableId) {
      setError('Choose a table for a dine-in sale');
      return;
    }
    if (cartLines.length === 0) {
      setError('Add at least one item to the sale');
      return;
    }
    setSubmitting(true);
    try {
      const created = await api<OrderRow>('/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKey },
        body: {
          branchId,
          type,
          ...(type === 'DINE_IN' && tableId ? { tableId } : {}),
          ...(type === 'DINE_IN' && guestCount ? { guestCount: Number(guestCount) } : {}),
          idempotencyKey: idemKey,
          items: cartLines.map((l) => ({ menuItemId: l.id, quantity: l.qty })),
        },
      });
      onCreated(created);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create the sale');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New POS sale"
      description="Ring up items at the counter. The order goes to the kitchen and becomes a bill you can take payment for."
      wide
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" form="pos-new-sale-form" className="btn btn-gold" disabled={submitting || !menu || cartLines.length === 0}>
            {submitting ? <Spinner size={16} /> : null}
            {submitting ? 'Creating…' : `Create sale${totalQty ? ` · ${totalQty} item${totalQty === 1 ? '' : 's'}` : ''}`}
          </button>
        </>
      }
    >
      {loadError ? (
        <ErrorState message={loadError} onRetry={load} />
      ) : !menu || !tables ? (
        <SkeletonRows rows={8} />
      ) : (
        <form id="pos-new-sale-form" onSubmit={submit} className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
          {/* Menu picker */}
          <div>
            {categories.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-ink-2">No active menu at this branch yet. Add items under Menu first.</p>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Menu categories">
                  {categories.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      role="tab"
                      aria-selected={(activeCategory?.id ?? '') === c.id}
                      onClick={() => setCategoryId(c.id)}
                      className={`badge cursor-pointer border px-3 py-1.5 text-xs transition ${(activeCategory?.id ?? '') === c.id ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)] text-ink' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
                {items.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-ink-2">No available items in this category.</p>
                ) : (
                  <div className="grid max-h-[46vh] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                    {items.map((item) => {
                      const qty = cart[item.id] ?? 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => change(item.id, 1)}
                          aria-label={`Add ${item.name}`}
                          className={`relative rounded-xl border px-3 py-2.5 text-left transition ${qty > 0 ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_10%,transparent)]' : 'border-line hover:border-[var(--gold)]'}`}
                        >
                          <span className="block pr-8 text-sm font-semibold">{item.name}</span>
                          <span className="tabular mt-0.5 block text-xs text-ink-2">{formatMinor(item.basePriceMinor, currency)}</span>
                          {qty > 0 && (
                            <span className="absolute right-2 top-2 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold" style={{ background: 'var(--gold)', color: '#1c1a16' }}>
                              {qty}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Sale summary */}
          <div className="space-y-4 rounded-xl border border-line bg-surface-2 p-4">
            <Field label="Sale type" htmlFor="pos-sale-type">
              <div className="grid grid-cols-2 gap-2">
                {(['DINE_IN', 'TAKEAWAY'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={type === t}
                    onClick={() => {
                      setType(t);
                      if (t === 'TAKEAWAY') setTableId('');
                    }}
                    className={`rounded-lg border px-3 py-2 text-sm font-semibold transition ${type === t ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_12%,transparent)]' : 'border-line hover:border-[var(--gold)]'}`}
                  >
                    {t === 'DINE_IN' ? 'Dine-in' : 'Takeaway'}
                  </button>
                ))}
              </div>
            </Field>

            {type === 'DINE_IN' && (
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <Field label="Table" htmlFor="pos-sale-table">
                  <select id="pos-sale-table" className="input" value={tableId} onChange={(e) => setTableId(e.target.value)}>
                    <option value="">Choose a table…</option>
                    {activeTables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                        {t.zone ? ` · ${t.zone}` : ''} · {label(t.status)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Guests" htmlFor="pos-sale-guests">
                  <input id="pos-sale-guests" type="number" min={1} max={100} className="input w-20" value={guestCount} onChange={(e) => setGuestCount(e.target.value)} />
                </Field>
              </div>
            )}

            <div>
              <p className="label">Items</p>
              {cartLines.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-ink-2">Tap menu items on the left to add them.</p>
              ) : (
                <ul className="space-y-1.5">
                  {cartLines.map((l) => (
                    <li key={l.id} className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{l.name}</span>
                      <button type="button" className="btn btn-outline btn-sm px-2" aria-label={`Remove one ${l.name}`} onClick={() => change(l.id, -1)}>
                        −
                      </button>
                      <span className="tabular w-6 text-center text-sm font-semibold">{l.qty}</span>
                      <button type="button" className="btn btn-outline btn-sm px-2" aria-label={`Add one more ${l.name}`} onClick={() => change(l.id, 1)}>
                        +
                      </button>
                      <span className="tabular w-24 text-right text-sm">{formatMinor(l.priceMinor * l.qty, currency)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-line pt-3 text-sm">
              <span className="text-ink-2">Subtotal (before tax)</span>
              <span className="tabular text-base font-extrabold">{formatMinor(subtotalMinor, currency)}</span>
            </div>
            <p className="text-[11px] text-ink-2">Tax and any service charge are calculated by the server when the sale is created.</p>

            {error && (
              <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
                {error}
              </p>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}

export default PosNewSale;
