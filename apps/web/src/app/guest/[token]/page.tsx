'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { bpsToPercent, formatMinor } from '@/lib/format';
import { BrandMark } from '@/components/Logo';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { ItemConfigurator, type ChosenLine, type ConfigurableItem, type LinePreview } from '@/components/ItemConfigurator';
import { methodLabel } from '@/lib/finance';
import { Spinner } from '@/components/ui';

interface GuestContextView {
  businessName: string;
  branchName: string;
  tableName: string | null;
  roomNumber: string | null;
  targetType: 'TABLE' | 'ROOM' | string;
  currency: string;
  taxRateBps: number;
  serviceChargeBps: number;
}

interface GuestItem {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  basePriceMinor: number;
  dietaryTags: string[];
  allergens: string[];
  prepMinutes: number | null;
  isAvailable: boolean;
  variants: Array<{ id: string; name: string; priceMinor: number | null; priceDeltaMinor: number; isDefault?: boolean }>;
  modifierGroups: Array<{
    id: string;
    name: string;
    selectionType: 'SINGLE' | 'MULTIPLE';
    isRequired: boolean;
    minSelections: number;
    maxSelections: number | null;
    modifiers: Array<{ id: string; name: string; priceDeltaMinor: number; isDefault?: boolean }>;
  }>;
}

interface GuestMenu extends GuestContextView {
  menuName: string | null;
  categories: Array<{ id: string; name: string; description: string | null; items: GuestItem[] }>;
}

interface GuestOrder {
  id: string;
  orderNumber: string;
  type: string;
  status: 'PENDING' | 'CONFIRMED' | 'PREPARING' | 'READY' | 'SERVED' | 'COMPLETED' | 'CANCELLED';
  guestName: string | null;
  guestCount: number | null;
  notes: string | null;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  totalMinor: number;
  placedAt: string;
  confirmedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  estimatedPrepMinutes: number | null;
  etaAt: string | null;
  table: { name: string; code: string } | null;
  items: Array<{
    id: string;
    nameSnapshot: string;
    variantNameSnapshot: string | null;
    quantity: number;
    unitPriceMinor: number;
    modifiersSnapshot: Array<{ name: string; priceDeltaMinor?: number }> | null;
    lineTotalMinor: number;
    specialInstructions: string | null;
    status: string;
    prepMinutes?: number | null;
  }>;
  paymentRequests?: GuestPaymentRequest[];
  payments?: GuestPayment[];
}

interface GuestPaymentRequest {
  id: string;
  amountMinor: number;
  currency: string;
  status: 'SENT' | 'PROOF_SUBMITTED' | 'RECEIVED' | 'COMPLETED' | 'CANCELLED';
  channels: Array<{ code: string; label: string; accountNumber: string; accountName: string | null; bankName: string | null; instructions: string | null }>;
  note: string | null;
  sentAt: string;
  receivedAt: string | null;
  proofUploadedAt: string | null;
  paymentId: string | null;
}

interface GuestPayment {
  id: string;
  methodKind: string;
  amountMinor: number;
  currency: string;
  status: string;
  reference: string;
  providerReference: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

interface CartLine {
  key: string;
  line: ChosenLine;
  preview: LinePreview;
}

type View = 'menu' | 'order' | 'service';

const STEPS: Array<{ status: GuestOrder['status']; label: string; hint: string }> = [
  { status: 'PENDING', label: 'Received', hint: 'Waiting for the restaurant to confirm' },
  { status: 'CONFIRMED', label: 'Confirmed', hint: 'The restaurant accepted your order' },
  { status: 'PREPARING', label: 'Preparing', hint: 'Your food is being prepared' },
  { status: 'READY', label: 'Ready', hint: 'Ready — on its way to you' },
  { status: 'SERVED', label: 'Served', hint: 'Enjoy your meal' },
  { status: 'COMPLETED', label: 'Completed', hint: 'Thank you for dining with us' },
];

function itemPriceLabel(item: GuestItem, currency: string): string {
  const prices = (item.variants ?? []).map((v) => v.priceMinor ?? item.basePriceMinor + v.priceDeltaMinor);
  const min = prices.length ? Math.min(...prices) : item.basePriceMinor;
  const hasRange = prices.length > 0 && prices.some((p) => p !== item.basePriceMinor);
  return `${hasRange ? 'from ' : ''}${formatMinor(min, currency)}`;
}

function GuestPaymentSection({ order }: { order: GuestOrder }) {
  const requests = order.paymentRequests ?? [];
  const req = requests.find((r) => r.status !== 'CANCELLED') ?? requests[0] ?? null;
  const paid = (order.payments ?? []).find((p) => p.status === 'COMPLETED' || p.status === 'PARTIALLY_REFUNDED') ?? null;
  const paidBox = paid ? (
    <p className="mt-1 text-xs text-ink-2">
      Paid with {methodLabel(paid.methodKind)} · ref <span className="font-mono">{paid.reference}</span>
    </p>
  ) : null;

  if (req && (req.status === 'SENT' || req.status === 'PROOF_SUBMITTED')) {
    return (
      <div className="mt-4 rounded-xl border p-3.5" style={{ borderColor: 'color-mix(in srgb, var(--gold) 50%, var(--line))', background: 'color-mix(in srgb, var(--gold) 8%, var(--surface))' }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-bold">Pay your bill</p>
            <p className="mt-0.5 text-xs text-ink-2">
              Send <span className="tabular font-bold">{formatMinor(req.amountMinor, req.currency)}</span> to any account below.
            </p>
          </div>
          <span className="badge badge-gold shrink-0">Payment requested</span>
        </div>
        {req.channels.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {req.channels.map((ch) => (
              <li key={ch.code} className="rounded-lg border border-line bg-surface px-3 py-2.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-ink-2">{ch.bankName ?? ch.label}</p>
                <p className="font-mono text-base font-bold tracking-wide">{ch.accountNumber}</p>
                <p className="text-xs text-ink-2">
                  {ch.label}
                  {ch.accountName ? ` · ${ch.accountName}` : ''}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-xs text-ink-2">Please ask your waiter for the account number to pay.</p>
        )}
        {req.note && <p className="mt-2 text-xs italic text-ink-2">“{req.note}”</p>}
        <p className="mt-3 text-xs text-ink-2">{req.channels[0]?.instructions ?? 'Pay the exact amount, then show your confirmation to the waiter.'}</p>
        {req.status === 'PROOF_SUBMITTED' && (
          <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--success)' }}>
            Your payment photo was sent to the cashier — confirmation is on its way.
          </p>
        )}
      </div>
    );
  }

  if (req && (req.status === 'RECEIVED' || req.status === 'COMPLETED')) {
    return (
      <div className="mt-4 rounded-xl border px-3.5 py-3" style={{ borderColor: 'color-mix(in srgb, var(--success) 40%, transparent)', background: 'color-mix(in srgb, var(--success) 9%, transparent)' }}>
        <p className="text-sm font-bold" style={{ color: 'var(--success)' }}>
          Payment received — thank you!
        </p>
        <p className="mt-0.5 text-xs text-ink-2">
          {formatMinor(req.amountMinor, req.currency)} paid{req.status === 'RECEIVED' ? ' · your waiter is sharing the transaction photo with the cashier' : ''}.
        </p>
        {paidBox}
      </div>
    );
  }

  if (paid) {
    return (
      <div className="mt-4 rounded-xl border border-line bg-surface-2/50 px-3.5 py-3">
        <p className="text-sm font-bold" style={{ color: 'var(--success)' }}>
          Paid — thank you!
        </p>
        {paidBox}
      </div>
    );
  }

  return <p className="mt-2 text-[11px] text-ink-2">Payment is handled by your waiter at the table. The cashier will send the bill with the account numbers here.</p>;
}

export default function GuestMenuPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === 'string' ? params.token : '';
  const toast = useToast();

  const [menu, setMenu] = useState<GuestMenu | null>(null);
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>('menu');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [configItem, setConfigItem] = useState<ConfigurableItem | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestCount, setGuestCount] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [order, setOrder] = useState<GuestOrder | null>(null);
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [reqBusy, setReqBusy] = useState<string | null>(null);
  const [rating, setRating] = useState(0);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSent, setFeedbackSent] = useState(false);
  const idemKey = useRef<string>('');

  const orderStorageKey = `aurevia-guest-order:${token}`;
  const cartStorageKey = `aurevia-guest-cart:${token}`;

  const newIdemKey = () => {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    } catch {
      // fall through
    }
    return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  };

  const loadMenu = useCallback(() => {
    if (!token) return;
    setLoading(true);
    setError(null);
    api<GuestMenu>(`/guest/${token}/menu`, { skipRefresh: true })
      .then((res) => {
        setMenu(res);
        setCategoryId((cur) => cur ?? res.categories[0]?.id ?? null);
      })
      .catch((err) => {
        const notFound = err instanceof ApiError && err.status === 404;
        setError({ message: err instanceof ApiError ? err.message : 'Unable to load the menu', notFound });
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    loadMenu();
  }, [loadMenu]);

  // Restore cart + last order for this table
  useEffect(() => {
    if (!token || typeof window === 'undefined') return;
    try {
      const rawCart = window.localStorage.getItem(`aurevia-guest-cart:${token}`);
      if (rawCart) {
        const parsed = JSON.parse(rawCart) as CartLine[];
        if (Array.isArray(parsed)) setCart(parsed);
      }
      const lastOrder = window.localStorage.getItem(`aurevia-guest-order:${token}`);
      if (lastOrder) {
        setOrderLoading(true);
        api<GuestOrder>(`/guest/${token}/orders/${lastOrder}`, { skipRefresh: true })
          .then((res) => {
            setOrder(res);
            setView('order');
          })
          .catch(() => {
            try {
              window.localStorage.removeItem(`aurevia-guest-order:${token}`);
            } catch {
              // ignore
            }
          })
          .finally(() => setOrderLoading(false));
      }
    } catch {
      // ignore storage issues
    }
  }, [token]);

  useEffect(() => {
    if (!token || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(`aurevia-guest-cart:${token}`, JSON.stringify(cart));
    } catch {
      // ignore quota errors
    }
  }, [cart, token]);

  // Track the active order
  const trackOrder = useCallback(
    async (id: string, silent = false) => {
      if (!silent) setOrderError(null);
      try {
        const res = await api<GuestOrder>(`/guest/${token}/orders/${id}`, { skipRefresh: true });
        setOrder(res);
      } catch (err) {
        if (!silent) setOrderError(err instanceof ApiError ? err.message : 'Unable to load your order');
      }
    },
    [token],
  );

  const activeOrderId = order && order.status !== 'COMPLETED' && order.status !== 'CANCELLED' ? order.id : null;
  useEffect(() => {
    if (!activeOrderId) return;
    const t = setInterval(() => trackOrder(activeOrderId, true), 4000);
    return () => clearInterval(t);
  }, [activeOrderId, trackOrder]);

  const currency = menu?.currency ?? 'ETB';
  const activeCategory = useMemo(() => menu?.categories.find((c) => c.id === categoryId) ?? menu?.categories[0] ?? null, [menu, categoryId]);

  const addToCart = (line: ChosenLine, preview: LinePreview) => {
    const sig = JSON.stringify([line.menuItemId, line.variantId ?? null, [...(line.modifierIds ?? [])].sort(), line.specialInstructions ?? null]);
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === sig);
      if (idx >= 0) {
        const copy = [...prev];
        const q = Math.min(99, copy[idx].line.quantity + line.quantity);
        copy[idx] = { ...copy[idx], line: { ...copy[idx].line, quantity: q }, preview: { ...copy[idx].preview, quantity: q } };
        return copy;
      }
      return [...prev, { key: sig, line, preview }];
    });
    setConfigItem(null);
    toast.success(`${preview.name} added`);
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

  const cartCount = cart.reduce((s, c) => s + c.line.quantity, 0);
  const totals = useMemo(() => {
    const subtotalMinor = cart.reduce((s, c) => s + c.preview.unitPriceMinor * c.line.quantity, 0);
    const serviceChargeMinor = Math.round((subtotalMinor * (menu?.serviceChargeBps ?? 0)) / 10000);
    const taxMinor = Math.round(((subtotalMinor + serviceChargeMinor) * (menu?.taxRateBps ?? 0)) / 10000);
    return { subtotalMinor, serviceChargeMinor, taxMinor, totalMinor: subtotalMinor + serviceChargeMinor + taxMinor };
  }, [cart, menu?.serviceChargeBps, menu?.taxRateBps]);

  const placeOrder = async () => {
    if (cart.length === 0) return;
    setPlacing(true);
    setPlaceError(null);
    if (!idemKey.current) idemKey.current = newIdemKey();
    const gc = Number(guestCount);
    try {
      const res = await api<{ order: GuestOrder; created: boolean }>(`/guest/${token}/orders`, {
        method: 'POST',
        skipRefresh: true,
        headers: { 'Idempotency-Key': idemKey.current },
        body: {
          ...(guestName.trim() ? { guestName: guestName.trim() } : {}),
          ...(Number.isInteger(gc) && gc >= 1 ? { guestCount: Math.min(50, gc) } : {}),
          ...(orderNotes.trim() ? { notes: orderNotes.trim() } : {}),
          items: cart.map((c) => c.line),
        },
      });
      idemKey.current = '';
      setOrder(res.order);
      setCart([]);
      setOrderNotes('');
      setCartOpen(false);
      setView('order');
      try {
        window.localStorage.setItem(orderStorageKey, res.order.id);
      } catch {
        // ignore
      }
      toast.success(`Order ${res.order.orderNumber} sent to the restaurant`);
    } catch (err) {
      setPlaceError(err instanceof ApiError ? err.message : 'We could not send your order. Please try again.');
    } finally {
      setPlacing(false);
    }
  };

  const sendRequest = async (type: 'CALL_WAITER' | 'REQUEST_BILL' | 'ASSISTANCE') => {
    setReqBusy(type);
    try {
      await api(`/guest/${token}/service-requests`, { method: 'POST', skipRefresh: true, body: { type } });
      toast.success(type === 'CALL_WAITER' ? 'A waiter has been notified' : type === 'REQUEST_BILL' ? 'Your bill request was sent' : 'Someone will be with you shortly');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to send the request');
    } finally {
      setReqBusy(null);
    }
  };

  const sendFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rating < 1) {
      toast.error('Please choose a star rating first');
      return;
    }
    setReqBusy('FEEDBACK');
    try {
      await api(`/guest/${token}/service-requests`, { method: 'POST', skipRefresh: true, body: { type: 'FEEDBACK', rating, ...(feedbackText.trim() ? { message: feedbackText.trim() } : {}) } });
      setFeedbackSent(true);
      toast.success('Thank you for your feedback!');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to send feedback');
    } finally {
      setReqBusy(null);
    }
  };

  // ── Render: loading / invalid ────────────────────────────────────────────────
  if (loading && !menu) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg px-6 text-center text-ink-2">
        <Spinner size={26} />
        <p className="text-sm">Loading the menu…</p>
      </main>
    );
  }

  if (error || !menu) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg px-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-surface text-gold" aria-hidden>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="7" height="7" rx="1" />
            <rect x="14" y="3" width="7" height="7" rx="1" />
            <rect x="3" y="14" width="7" height="7" rx="1" />
            <path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h.01M20 17v4" />
          </svg>
        </div>
        <h1 className="text-xl font-extrabold">{error?.notFound ? 'This QR code is not active' : 'Something went wrong'}</h1>
        <p className="max-w-sm text-sm text-ink-2">{error?.message ?? 'We could not load this menu right now.'}</p>
        {!error?.notFound && (
          <button type="button" className="btn btn-gold" onClick={loadMenu}>
            Try again
          </button>
        )}
        <p className="text-xs text-ink-2">Please ask a member of staff if you need help.</p>
      </main>
    );
  }

  const tableLabel = menu.tableName ? (/^table\b/i.test(menu.tableName) ? menu.tableName : `Table ${menu.tableName}`) : null;
  const placeLabel = tableLabel ?? (menu.roomNumber ? (/^room\b/i.test(menu.roomNumber) ? menu.roomNumber : `Room ${menu.roomNumber}`) : 'Takeaway');
  const stepIndex = order ? STEPS.findIndex((s) => s.status === order.status) : -1;

  return (
    <div className="min-h-screen bg-bg pb-28">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark size={28} />
          </div>
          <div className="text-right">
            <p className="truncate text-sm font-bold">{menu.businessName}</p>
            <p className="text-xs text-ink-2">
              {placeLabel} · {menu.branchName}
            </p>
          </div>
        </div>
        <nav className="mx-auto flex max-w-2xl gap-1 px-4 pb-2" aria-label="Guest sections">
          {(
            [
              { key: 'menu', label: 'Menu' },
              { key: 'order', label: order ? `My order` : 'My order' },
              { key: 'service', label: 'Service' },
            ] as Array<{ key: View; label: string }>
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              aria-current={view === t.key ? 'page' : undefined}
              onClick={() => setView(t.key)}
              className={`relative flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${view === t.key ? 'bg-[#171615] text-[#e9c77d]' : 'text-ink-2 hover:bg-surface-2'}`}
            >
              {t.label}
              {t.key === 'order' && activeOrderId && <span className="absolute right-2 top-1.5 h-1.5 w-1.5 rounded-full" style={{ background: 'var(--gold)' }} aria-hidden />}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-2xl px-4 pb-6 pt-4">
        {/* ── MENU ───────────────────────────────────────────────────────────── */}
        {view === 'menu' && (
          <>
            {menu.categories.length === 0 ? (
              <div className="card px-6 py-14 text-center">
                <h2 className="text-base font-bold">The menu is being prepared</h2>
                <p className="mt-1 text-sm text-ink-2">No dishes are published right now. Please check back in a moment or call a waiter.</p>
              </div>
            ) : (
              <>
                <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Menu categories">
                  {menu.categories.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      role="tab"
                      aria-selected={activeCategory?.id === c.id}
                      onClick={() => setCategoryId(c.id)}
                      className={`shrink-0 rounded-full border px-4 py-1.5 text-sm font-semibold transition ${activeCategory?.id === c.id ? 'border-[#171615] bg-[#171615] text-[#e9c77d]' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>

                {activeCategory && (
                  <section>
                    <h2 className="text-lg font-extrabold">{activeCategory.name}</h2>
                    {activeCategory.description && <p className="mb-2 text-sm text-ink-2">{activeCategory.description}</p>}
                    <ul className="mt-2 space-y-3">
                      {activeCategory.items.map((item) => {
                        return (
                          <li key={item.id} className={`card flex items-start justify-between gap-3 p-4 ${item.isAvailable ? '' : 'opacity-60'}`}>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h3 className="font-bold">{item.name}</h3>
                                {item.prepMinutes ? (
                                  <span className="badge badge-neutral" title={`Preparation time: about ${item.prepMinutes} minutes`}>
                                    ⏱ {item.prepMinutes} min
                                  </span>
                                ) : null}
                                {!item.isAvailable && <span className="badge badge-danger">Sold out</span>}
                              </div>
                              {item.description && <p className="mt-0.5 text-sm text-ink-2">{item.description}</p>}
                              {(item.dietaryTags.length > 0 || item.allergens.length > 0) && (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {item.dietaryTags.map((t) => (
                                    <span key={t} className="badge badge-success">
                                      {t}
                                    </span>
                                  ))}
                                  {item.allergens.map((a) => (
                                    <span key={a} className="badge badge-warning">
                                      Contains {a}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <p className="tabular mt-2 text-sm font-bold">{itemPriceLabel(item, currency)}</p>
                            </div>
                            <button
                              type="button"
                              className="btn btn-gold btn-sm shrink-0"
                              disabled={!item.isAvailable}
                              onClick={() => setConfigItem({ ...item, modifierGroups: item.modifierGroups.map((g) => ({ group: g })) })}
                              aria-label={`Add ${item.name}`}
                            >
                              {item.isAvailable ? 'Add' : 'Sold out'}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
              </>
            )}
          </>
        )}

        {/* ── ORDER ──────────────────────────────────────────────────────────── */}
        {view === 'order' && (
          <>
            {orderLoading ? (
              <div className="card flex items-center justify-center gap-2 py-12 text-sm text-ink-2">
                <Spinner size={18} /> Loading your order…
              </div>
            ) : orderError ? (
              <div className="card px-6 py-10 text-center">
                <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>
                  {orderError}
                </p>
                <button type="button" className="btn btn-outline btn-sm mt-3" onClick={() => trackOrder(order!.id)}>
                  Try again
                </button>
              </div>
            ) : !order ? (
              <div className="card px-6 py-14 text-center">
                <h2 className="text-base font-bold">No order yet</h2>
                <p className="mt-1 text-sm text-ink-2">Choose dishes from the menu and place your order — it goes straight to the kitchen.</p>
                <button type="button" className="btn btn-gold mt-4" onClick={() => setView('menu')}>
                  Browse the menu
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="card p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-ink-2">Order</p>
                      <p className="font-mono text-lg font-bold">{order.orderNumber}</p>
                    </div>
                    <span className={`badge ${order.status === 'CANCELLED' ? 'badge-danger' : order.status === 'COMPLETED' ? 'badge-neutral' : 'badge-gold'}`}>
                      {order.status === 'COMPLETED' ? 'Completed' : order.status.replace('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                    </span>
                  </div>

                  {order.status === 'CANCELLED' ? (
                    <p className="mt-3 rounded-xl px-3 py-2.5 text-sm" style={{ background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
                      This order was cancelled. Please speak to a member of staff if you have questions.
                    </p>
                  ) : (
                    <>
                      {(() => {
                        let title: string | null = null;
                        let body = '';
                        if (order.status === 'READY') {
                          title = 'Your food is ready';
                          body = 'It is on its way to your table.';
                        } else if (order.status === 'SERVED') {
                          title = 'Served — enjoy your meal';
                          body = 'When you are finished, your cashier will bring the bill here.';
                        } else if (order.estimatedPrepMinutes) {
                          const eta = order.etaAt ? new Date(order.etaAt) : null;
                          title = `About ${order.estimatedPrepMinutes} min`;
                          body = `Estimated ready${eta ? ` by ${eta.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''} — our chefs are on it.`;
                        } else if (order.status === 'PENDING' || order.status === 'CONFIRMED') {
                          title = 'Order received';
                          body = 'The kitchen is starting on your order.';
                        }
                        if (!title) return null;
                        return (
                          <div className="mt-3 flex items-center gap-3 rounded-xl border border-line bg-surface-2/60 px-3.5 py-3" role="status">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base" style={{ background: 'color-mix(in srgb, var(--gold) 24%, transparent)' }} aria-hidden>
                              ⏱
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-bold">{title}</p>
                              <p className="text-xs text-ink-2">{body}</p>
                            </div>
                          </div>
                        );
                      })()}
                    <ol className="mt-4 space-y-0" aria-label="Order progress">
                      {STEPS.map((s, i) => {
                        const done = stepIndex >= i;
                        const current = stepIndex === i;
                        return (
                          <li key={s.status} className="flex gap-3">
                            <div className="flex flex-col items-center">
                              <span
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
                                style={{
                                  background: done ? 'var(--gold)' : 'var(--surface-2)',
                                  color: done ? '#171615' : 'var(--ink-2)',
                                  boxShadow: current ? '0 0 0 4px color-mix(in srgb, var(--gold) 25%, transparent)' : undefined,
                                }}
                                aria-hidden
                              >
                                {done ? '✓' : i + 1}
                              </span>
                              {i < STEPS.length - 1 && <span className="my-0.5 w-0.5 flex-1" style={{ background: stepIndex > i ? 'var(--gold)' : 'var(--line)', minHeight: 18 }} aria-hidden />}
                            </div>
                            <div className="pb-4">
                              <p className={`text-sm font-semibold ${done ? '' : 'text-ink-2'}`}>{s.label}</p>
                              <p className="text-xs text-ink-2">{s.hint}</p>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                    </>
                  )}
                  {activeOrderId && (
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-2">
                      <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: 'var(--success)' }} aria-hidden />
                      Updating live — this page refreshes automatically.
                    </p>
                  )}
                </div>

                <div className="card p-4">
                  <h3 className="mb-2 text-sm font-bold">Your items</h3>
                  <ul className="divide-y divide-[var(--line)]">
                    {order.items.map((it) => (
                      <li key={it.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                        <div className="min-w-0">
                          <p className="font-medium">
                            <span className="tabular mr-1.5 text-ink-2">{it.quantity}×</span>
                            {it.nameSnapshot}
                            {it.variantNameSnapshot ? ` · ${it.variantNameSnapshot}` : ''}
                          </p>
                          {Array.isArray(it.modifiersSnapshot) && it.modifiersSnapshot.length > 0 && (
                            <p className="text-xs text-ink-2">{it.modifiersSnapshot.map((m) => m.name).join(', ')}</p>
                          )}
                          {it.specialInstructions && <p className="text-xs italic text-ink-2">“{it.specialInstructions}”</p>}
                        </div>
                        <span className="tabular shrink-0 text-ink-2">{formatMinor(it.lineTotalMinor, order.currency)}</span>
                      </li>
                    ))}
                  </ul>
                  <dl className="mt-2 space-y-1 border-t border-line pt-2 text-sm">
                    <div className="flex justify-between">
                      <dt className="text-ink-2">Subtotal</dt>
                      <dd className="tabular">{formatMinor(order.subtotalMinor, order.currency)}</dd>
                    </div>
                    {order.serviceChargeMinor > 0 && (
                      <div className="flex justify-between">
                        <dt className="text-ink-2">Service charge</dt>
                        <dd className="tabular">{formatMinor(order.serviceChargeMinor, order.currency)}</dd>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <dt className="text-ink-2">Tax</dt>
                      <dd className="tabular">{formatMinor(order.taxMinor, order.currency)}</dd>
                    </div>
                    <div className="flex justify-between pt-1 text-base font-bold">
                      <dt>Total</dt>
                      <dd className="tabular">{formatMinor(order.totalMinor, order.currency)}</dd>
                    </div>
                  </dl>
                  <GuestPaymentSection order={order} />
                </div>

                {order.status === 'COMPLETED' && (
                  <div className="card p-4 text-center">
                    <h3 className="text-sm font-bold">How was everything?</h3>
                    <p className="mt-0.5 text-xs text-ink-2">Your feedback goes straight to the restaurant team.</p>
                    <button
                      type="button"
                      className="btn btn-gold btn-sm mt-3"
                      onClick={() => {
                        setView('service');
                      }}
                    >
                      Leave feedback
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm mt-3 sm:ml-2"
                      onClick={() => {
                        setOrder(null);
                        try {
                          window.localStorage.removeItem(orderStorageKey);
                        } catch {
                          // ignore
                        }
                        setView('menu');
                      }}
                    >
                      Start a new order
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* ── SERVICE ────────────────────────────────────────────────────────── */}
        {view === 'service' && (
          <div className="space-y-4">
            <div className="card p-4">
              <h2 className="text-base font-bold">Need something?</h2>
              <p className="mt-0.5 text-sm text-ink-2">Tap a button and a member of staff will be notified at {placeLabel}.</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-3">
                {(
                  [
                    { type: 'CALL_WAITER', label: 'Call waiter', icon: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0' },
                    { type: 'REQUEST_BILL', label: 'Request bill', icon: 'M6 2h12a2 2 0 0 1 2 2v18l-3-2-3 2-3-2-3 2-3-2V4a2 2 0 0 1 2-2zM8 8h8M8 12h5' },
                    { type: 'ASSISTANCE', label: 'Assistance', icon: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01' },
                  ] as Array<{ type: 'CALL_WAITER' | 'REQUEST_BILL' | 'ASSISTANCE'; label: string; icon: string }>
                ).map((b) => (
                  <button key={b.type} type="button" className="btn btn-outline h-auto flex-col gap-1.5 py-4" disabled={reqBusy !== null} onClick={() => sendRequest(b.type)}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d={b.icon} />
                    </svg>
                    <span>{reqBusy === b.type ? 'Sending…' : b.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="card p-4">
              <h2 className="text-base font-bold">Share your feedback</h2>
              {feedbackSent ? (
                <div className="mt-3 rounded-xl border border-line bg-surface-2/60 px-4 py-5 text-center">
                  <p className="text-2xl" aria-hidden>
                    ★
                  </p>
                  <p className="mt-1 text-sm font-semibold">Thank you for your feedback!</p>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm mt-3"
                    onClick={() => {
                      setFeedbackSent(false);
                      setRating(0);
                      setFeedbackText('');
                    }}
                  >
                    Send another
                  </button>
                </div>
              ) : (
                <form onSubmit={sendFeedback} className="mt-3 space-y-3">
                  <fieldset>
                    <legend className="label">Your rating</legend>
                    <div className="flex gap-1.5" role="radiogroup" aria-label="Rating from 1 to 5 stars">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          role="radio"
                          aria-checked={rating === n}
                          aria-label={`${n} star${n === 1 ? '' : 's'}`}
                          onClick={() => setRating(n)}
                          className="rounded-lg px-1 text-3xl leading-none transition hover:scale-110"
                          style={{ color: n <= rating ? 'var(--gold)' : 'var(--line)' }}
                        >
                          ★
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  <div>
                    <label className="label" htmlFor="guest-feedback">
                      Tell us more <span className="font-normal">(optional)</span>
                    </label>
                    <textarea id="guest-feedback" className="input" rows={3} maxLength={500} value={feedbackText} onChange={(e) => setFeedbackText(e.target.value)} placeholder="What did you enjoy? What could be better?" />
                  </div>
                  <button type="submit" className="btn btn-gold w-full" disabled={reqBusy !== null || rating < 1}>
                    {reqBusy === 'FEEDBACK' ? 'Sending…' : 'Send feedback'}
                  </button>
                </form>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Floating cart bar */}
      {cartCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur-md">
          <div className="mx-auto flex max-w-2xl items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">
                {cartCount} item{cartCount === 1 ? '' : 's'}
              </p>
              <p className="tabular text-xs text-ink-2">Estimated {formatMinor(totals.totalMinor, currency)}</p>
            </div>
            <button type="button" className="btn btn-gold" onClick={() => setCartOpen(true)}>
              View order
            </button>
          </div>
        </div>
      )}

      {/* Cart sheet */}
      <Modal
        open={cartOpen}
        title="Your order"
        description={`${placeLabel} · ${menu.businessName}`}
        onClose={() => !placing && setCartOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setCartOpen(false)} disabled={placing}>
              Keep browsing
            </button>
            <button type="button" className="btn btn-gold" onClick={placeOrder} disabled={placing || cart.length === 0}>
              {placing ? 'Sending…' : `Place order · ${formatMinor(totals.totalMinor, currency)}`}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {placeError && (
            <p role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
              {placeError}
            </p>
          )}
          {cart.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-2">Your order is empty.</p>
          ) : (
            <ul className="divide-y divide-[var(--line)] rounded-xl border border-line">
              {cart.map((c) => (
                <li key={c.key} className="px-3.5 py-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {c.preview.name}
                        {c.preview.variantName ? ` · ${c.preview.variantName}` : ''}
                      </p>
                      {c.preview.modifierNames.length > 0 && <p className="text-xs text-ink-2">{c.preview.modifierNames.join(', ')}</p>}
                      {c.preview.specialInstructions && <p className="text-xs italic text-ink-2">“{c.preview.specialInstructions}”</p>}
                    </div>
                    <span className="tabular shrink-0 font-semibold">{formatMinor(c.preview.unitPriceMinor * c.line.quantity, currency)}</span>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <button type="button" className="btn btn-outline btn-sm px-2.5 py-1" onClick={() => changeQty(c.key, -1)} aria-label={`Remove one ${c.preview.name}`}>
                      −
                    </button>
                    <span className="tabular w-6 text-center text-sm font-bold">{c.line.quantity}</span>
                    <button type="button" className="btn btn-outline btn-sm px-2.5 py-1" onClick={() => changeQty(c.key, 1)} disabled={c.line.quantity >= 99} aria-label={`Add one ${c.preview.name}`}>
                      +
                    </button>
                    <button type="button" className="ml-auto text-xs text-ink-2 hover:underline" onClick={() => setCart(prev => prev.filter((x) => x.key !== c.key))}>
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {cart.length > 0 && (
            <>
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-ink-2">Subtotal</dt>
                  <dd className="tabular">{formatMinor(totals.subtotalMinor, currency)}</dd>
                </div>
                {menu.serviceChargeBps > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-ink-2">Service charge ({bpsToPercent(menu.serviceChargeBps)}%)</dt>
                    <dd className="tabular">{formatMinor(totals.serviceChargeMinor, currency)}</dd>
                  </div>
                )}
                <div className="flex justify-between">
                  <dt className="text-ink-2">Tax ({bpsToPercent(menu.taxRateBps)}%)</dt>
                  <dd className="tabular">{formatMinor(totals.taxMinor, currency)}</dd>
                </div>
                <div className="flex justify-between border-t border-line pt-1.5 text-base font-bold">
                  <dt>Estimated total</dt>
                  <dd className="tabular">{formatMinor(totals.totalMinor, currency)}</dd>
                </div>
                <p className="text-[11px] text-ink-2">Final amounts are confirmed by the restaurant when your order is accepted.</p>
              </dl>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="guest-name">
                    Your name <span className="font-normal">(optional)</span>
                  </label>
                  <input id="guest-name" className="input" maxLength={80} value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="e.g. Selam" disabled={placing} />
                </div>
                <div>
                  <label className="label" htmlFor="guest-count">
                    Guests at the table <span className="font-normal">(optional)</span>
                  </label>
                  <input id="guest-count" className="input tabular" inputMode="numeric" maxLength={2} value={guestCount} onChange={(e) => setGuestCount(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="2" disabled={placing} />
                </div>
              </div>
              <div>
                <label className="label" htmlFor="guest-notes">
                  Notes for the kitchen <span className="font-normal">(optional)</span>
                </label>
                <textarea id="guest-notes" className="input" rows={2} maxLength={500} value={orderNotes} onChange={(e) => setOrderNotes(e.target.value)} placeholder="Allergies, preferences…" disabled={placing} />
              </div>
            </>
          )}
        </div>
      </Modal>

      <ItemConfigurator
        item={configItem}
        currency={currency}
        confirmLabel="Add to order"
        onClose={() => setConfigItem(null)}
        onConfirm={addToCart}
      />
    </div>
  );
}
