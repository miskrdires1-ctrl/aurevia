'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { bpsToPercent, formatDate, formatMinor } from '@/lib/format';
import { methodLabel, todayUtc } from '@/lib/finance';
import { EmptyState, ErrorState, PageHeader, SkeletonRows } from '@/components/ui';

function addDaysUtc(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthStartUtc(): string {
  return `${todayUtc().slice(0, 8)}01`;
}

function fmtMinutes(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (value < 60) return `${Number.isInteger(value) ? value : value.toFixed(1)} min`;
  const total = Math.round(value);
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
}

function fmtBps(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${bpsToPercent(value)}%`;
}

interface KpiResponse {
  range: { from: string; to: string; days: number };
  scope: {
    role: 'OWNER' | 'MANAGER';
    seesAllBranches: boolean;
    branchId: string | null;
    branchName: string | null;
    branches: Array<{ id: string; name: string; code: string }>;
    sections: { orders: boolean; kitchen: boolean; waiters: boolean; service: boolean; payments: boolean };
  };
  orders: {
    placed: number;
    completed: number;
    cancelled: number;
    active: number;
    guestQrOrders: number;
    byStatus: Record<string, number>;
    timings: { ackMinutes: number | null; prepMinutes: number | null; serveMinutes: number | null; dineMinutes: number | null; totalMinutes: number | null };
    avgTicketMinor: number | null;
    billedMinor: number;
  } | null;
  waiters: Array<{ waiterId: string; waiterName: string; servedOrders: number; completedOrders: number; avgServeMinutes: number | null; avgDineMinutes: number | null }> | null;
  kitchen: {
    tickets: number;
    byStatus: Record<string, number>;
    active: number;
    overdueNow: number;
    avgStartMinutes: number | null;
    avgPrepMinutes: number | null;
    onTimeBps: number | null;
    onTimeTickets: number;
    ticketsWithDue: number;
    byStation: Array<{ stationId: string; stationName: string; tickets: number; ready: number; avgPrepMinutes: number | null; onTimeBps: number | null }>;
  } | null;
  service: {
    total: number;
    open: number;
    byType: Record<string, number>;
    avgAcknowledgeMinutes: number | null;
    avgResolveMinutes: number | null;
    feedback: {
      count: number;
      avgRating: number | null;
      distribution: Record<string, number>;
      comments: Array<{ id: string; rating: number | null; message: string | null; guestLabel: string; status: string; createdAt: string }>;
    };
  } | null;
  paymentRequests: {
    total: number;
    byStatus: Record<string, number>;
    sent: number;
    received: number;
    awaitingProof: number;
    completed: number;
    cancelled: number;
    proofUploaded: number;
    proofCoverageBps: number | null;
    receivedMinor: number;
    avgReceiveMinutes: number | null;
    avgProofMinutes: number | null;
    cashiers: Array<{ userId: string; name: string; sentCount: number; receivedCount: number; receivedMinor: number; avgReceiveMinutes: number | null }>;
  } | null;
  collections: { paymentsCount: number; collectedMinor: number; byMethod: Array<{ methodKind: string; count: number; amountMinor: number }> } | null;
  byBranch: Array<{
    branchId: string;
    branchName: string;
    ordersPlaced: number;
    ordersCompleted: number;
    avgTotalMinutes: number | null;
    feedbackCount: number;
    avgRating: number | null;
    paymentRequestsReceived: number;
    paymentRequestsReceivedMinor: number;
  }>;
  definitions: Record<string, string>;
}

function Stat({ label, value, hint, accent, title }: { label: string; value: string; hint?: string; accent?: boolean; title?: string }) {
  return (
    <div
      title={title}
      className={`rounded-xl border p-3 sm:p-4 ${accent ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_10%,var(--surface))]' : 'border-line bg-surface'}`}
    >
      <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">{label}</p>
      <p className="tabular mt-1 text-lg font-extrabold sm:text-xl">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-ink-2">{hint}</p>}
    </div>
  );
}

function Stars({ rating }: { rating: number | null }) {
  if (rating === null) return <span className="text-ink-2">—</span>;
  return (
    <span aria-label={`${rating} out of 5 stars`} style={{ color: 'var(--gold)' }}>
      {'★'.repeat(Math.round(rating))}
      <span style={{ color: 'var(--line)' }}>{'★'.repeat(Math.max(0, 5 - Math.round(rating)))}</span>
    </span>
  );
}

export default function KpiPage() {
  const { me, hasPermission } = useAuth();
  const { branches, branchId } = useBranch();
  const canRead = hasPermission('reports:read') && hasPermission('analytics:read');
  const currency = me?.tenant?.currency ?? 'ETB';
  const isOwner = (me?.roles ?? []).includes('BUSINESS_OWNER');

  const [from, setFrom] = useState(() => addDaysUtc(todayUtc(), -6));
  const [to, setTo] = useState(() => todayUtc());
  const [branch, setBranch] = useState<string>('');
  const [kpi, setKpi] = useState<KpiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useMemo(() => ({ n: 0 }), []);

  const datesValid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to);
  // Owners choose any branch or all branches; everyone else is scoped by the server to their own branch.
  const effectiveBranch = isOwner ? branch : (branchId ?? '');

  const load = useCallback(() => {
    if (!canRead || !datesValid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const n = ++seq.n;
    const query: Record<string, string | undefined> = { from, to };
    if (effectiveBranch) query.branchId = effectiveBranch;
    api<KpiResponse>('/finance/kpi', { query })
      .then((res) => {
        if (n === seq.n) setKpi(res);
      })
      .catch((err) => {
        if (n === seq.n) {
          setKpi(null);
          setError(err instanceof ApiError ? err.message : 'Unable to load the KPIs');
        }
      })
      .finally(() => {
        if (n === seq.n) setLoading(false);
      });
  }, [canRead, datesValid, from, to, effectiveBranch, seq]);

  useEffect(() => {
    load();
  }, [load]);

  if (!canRead) {
    return (
      <div>
        <PageHeader title="KPIs" />
        <div className="card p-8 text-center">
          <h3 className="text-base font-bold">You don&apos;t have access to KPIs</h3>
          <p className="mt-1 text-sm text-ink-2">Service-level KPIs are available to managers, accountants and business owners.</p>
        </div>
      </div>
    );
  }

  const preset = (days: number) => {
    setTo(todayUtc());
    setFrom(addDaysUtc(todayUtc(), -(days - 1)));
  };
  const isPreset = (presetFrom: () => string, presetTo: () => string) => from === presetFrom() && to === presetTo();
  const cur = currency;

  return (
    <div>
      <PageHeader
        title="KPIs"
        subtitle="Service-level performance: how fast orders move from table to kitchen to bill, how quickly the money is collected, how many payments carry a waiter's transaction photo, and what guests say. Managers see only their own branch; the business owner sees every branch."
      />

      {/* Filters */}
      <div className="card mb-5 flex flex-wrap items-end gap-2 p-4">
        <div className="mr-2 flex flex-wrap gap-1.5" role="group" aria-label="Quick date ranges">
          <button type="button" className={`btn btn-sm ${from === todayUtc() && to === todayUtc() ? 'btn-dark' : 'btn-outline'}`} onClick={() => preset(1)}>
            Today
          </button>
          <button type="button" className={`btn btn-sm ${isPreset(() => addDaysUtc(todayUtc(), -6), todayUtc) && !(from === todayUtc() && to === todayUtc()) ? 'btn-dark' : 'btn-outline'}`} onClick={() => preset(7)}>
            Last 7 days
          </button>
          <button type="button" className={`btn btn-sm ${isPreset(() => addDaysUtc(todayUtc(), -29), todayUtc) ? 'btn-dark' : 'btn-outline'}`} onClick={() => preset(30)}>
            Last 30 days
          </button>
          <button
            type="button"
            className={`btn btn-sm ${isPreset(monthStartUtc, todayUtc) ? 'btn-dark' : 'btn-outline'}`}
            onClick={() => {
              setFrom(monthStartUtc());
              setTo(todayUtc());
            }}
          >
            This month
          </button>
        </div>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          From (UTC)
          <input type="date" className="input !w-auto !py-1.5 !text-xs" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          To (UTC)
          <input type="date" className="input !w-auto !py-1.5 !text-xs" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
        {isOwner ? (
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            Branch
            <select className="input !w-auto !py-1.5 !text-xs" value={branch} onChange={(e) => setBranch(e.target.value)}>
              <option value="">All branches (owner view)</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="flex flex-col gap-1 text-xs text-ink-2">
            Scope
            <span className="badge badge-neutral">Your branch only</span>
          </div>
        )}
        <button type="button" className="btn btn-outline btn-sm" onClick={load} disabled={!datesValid || loading}>
          Refresh
        </button>
      </div>

      {!datesValid ? (
        <div className="card p-8 text-center text-sm text-ink-2">Choose both a start and an end date to view the KPIs.</div>
      ) : loading && !kpi ? (
        <div className="card">
          <SkeletonRows rows={10} />
        </div>
      ) : error ? (
        <div className="card">
          <ErrorState message={error} onRetry={load} />
        </div>
      ) : !kpi ? null : (
        <div className={`space-y-7 ${loading ? 'opacity-60' : ''}`}>
          <p className="text-xs text-ink-2">
            <strong className="text-ink">{kpi.scope.seesAllBranches ? 'All branches' : kpi.scope.branchName ?? 'Branch'}</strong> · {kpi.range.from} → {kpi.range.to} ({kpi.range.days} day
            {kpi.range.days === 1 ? '' : 's'}, UTC) ·{' '}
            {kpi.scope.role === 'OWNER' ? 'Owner view — every branch you select' : 'Manager view — scoped to your own branch'} · amounts in {cur}
          </p>

          {/* Owner: branch comparison */}
          {kpi.scope.seesAllBranches && kpi.byBranch.length > 1 && (
            <section className="card overflow-hidden">
              <div className="border-b border-line px-4 py-3">
                <h2 className="font-bold">By branch</h2>
                <p className="text-xs text-ink-2">Owner-only comparison across every branch in the business.</p>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Branch</th>
                      <th className="text-right">Orders placed</th>
                      <th className="text-right">Completed</th>
                      <th className="text-right">Avg total time</th>
                      <th className="text-right">Feedback</th>
                      <th className="text-right">Avg rating</th>
                      <th className="text-right">Payments received</th>
                      <th className="text-right">Amount received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {kpi.byBranch.map((b) => (
                      <tr key={b.branchId}>
                        <td className="font-medium">{b.branchName}</td>
                        <td className="tabular text-right">{b.ordersPlaced}</td>
                        <td className="tabular text-right">{b.ordersCompleted}</td>
                        <td className="tabular text-right">{fmtMinutes(b.avgTotalMinutes)}</td>
                        <td className="tabular text-right">{b.feedbackCount}</td>
                        <td className="tabular text-right">{b.avgRating !== null ? `${b.avgRating.toFixed(2)} ★` : '—'}</td>
                        <td className="tabular text-right">{b.paymentRequestsReceived}</td>
                        <td className="tabular text-right">{formatMinor(b.paymentRequestsReceivedMinor, cur)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Orders & timings */}
          {kpi.orders && (
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-2">Orders &amp; service timings</h2>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <Stat label="Orders placed" value={String(kpi.orders.placed)} hint={`${kpi.orders.guestQrOrders} from guest QR · ${kpi.orders.active} active now`} />
                <Stat label="Completed" value={String(kpi.orders.completed)} hint={`${kpi.orders.cancelled} cancelled`} />
                <Stat label="Avg ticket" value={kpi.orders.avgTicketMinor !== null ? formatMinor(kpi.orders.avgTicketMinor, cur) : '—'} hint={`Billed ${formatMinor(kpi.orders.billedMinor, cur)} on completed orders`} />
                <Stat label="Acknowledge" value={fmtMinutes(kpi.orders.timings.ackMinutes)} hint="Placed → confirmed" title={kpi.definitions.ackMinutes} />
                <Stat label="Kitchen prep" value={fmtMinutes(kpi.orders.timings.prepMinutes)} hint="Confirmed → ready" title={kpi.definitions.prepMinutes} />
                <Stat label="Total time" value={fmtMinutes(kpi.orders.timings.totalMinutes)} hint="Placed → completed" accent title={kpi.definitions.totalMinutes} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Serve time" value={fmtMinutes(kpi.orders.timings.serveMinutes)} hint="Ready → served at the table" title={kpi.definitions.serveMinutes} />
                <Stat label="Dining time" value={fmtMinutes(kpi.orders.timings.dineMinutes)} hint="Served → guest finished & bill settled" title={kpi.definitions.dineMinutes} />
                <Stat label="Guest QR orders" value={String(kpi.orders.guestQrOrders)} hint={`of ${kpi.orders.placed} placed in range`} />
                <Stat label="Cancelled" value={String(kpi.orders.cancelled)} hint="Orders cancelled in range" />
              </div>
            </section>
          )}

          {/* Kitchen */}
          {kpi.kitchen && (
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-2">Kitchen</h2>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <Stat label="Tickets" value={String(kpi.kitchen.tickets)} hint={`${kpi.kitchen.active} active · ${kpi.kitchen.overdueNow} overdue now`} />
                <Stat label="Avg start" value={fmtMinutes(kpi.kitchen.avgStartMinutes)} hint="Ticket created → chef started" />
                <Stat label="Avg prep" value={fmtMinutes(kpi.kitchen.avgPrepMinutes)} hint="Ticket created → ready" />
                <Stat
                  label="On time"
                  value={fmtBps(kpi.kitchen.onTimeBps)}
                  hint={`${kpi.kitchen.onTimeTickets} of ${kpi.kitchen.ticketsWithDue} ready before due time`}
                  accent
                  title={kpi.definitions.onTimeBps}
                />
                <Stat label="Queued" value={String(kpi.kitchen.byStatus.QUEUED ?? 0)} hint="Waiting to be started" />
                <Stat label="Preparing" value={String(kpi.kitchen.byStatus.PREPARING ?? 0)} hint="Being cooked now" />
              </div>
              <div className="card mt-3 overflow-hidden">
                <div className="border-b border-line px-4 py-3">
                  <h3 className="text-sm font-bold">By kitchen station</h3>
                </div>
                {kpi.kitchen.byStation.length === 0 ? (
                  <EmptyState title="No kitchen tickets in this range" description="Tickets appear here as soon as guests or staff place orders." />
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Station</th>
                          <th className="text-right">Tickets</th>
                          <th className="text-right">Ready</th>
                          <th className="text-right">Avg prep</th>
                          <th className="text-right">On time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {kpi.kitchen.byStation.map((s) => (
                          <tr key={s.stationId}>
                            <td className="font-medium">{s.stationName}</td>
                            <td className="tabular text-right">{s.tickets}</td>
                            <td className="tabular text-right">{s.ready}</td>
                            <td className="tabular text-right">{fmtMinutes(s.avgPrepMinutes)}</td>
                            <td className="tabular text-right">{fmtBps(s.onTimeBps)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Guest payment requests */}
          {kpi.paymentRequests && kpi.collections && (
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-2">Guest payments, proof photos &amp; collections</h2>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <Stat label="Payment requests" value={String(kpi.paymentRequests.total)} hint={`${kpi.paymentRequests.sent} awaiting guest payment`} />
                <Stat label="Money received" value={formatMinor(kpi.paymentRequests.receivedMinor, cur)} hint={`${kpi.paymentRequests.received} request${kpi.paymentRequests.received === 1 ? '' : 's'} received · ${kpi.paymentRequests.completed} completed · ${kpi.paymentRequests.cancelled} cancelled`} />
                <Stat label="Proof coverage" value={fmtBps(kpi.paymentRequests.proofCoverageBps)} hint={`${kpi.paymentRequests.proofUploaded} of ${kpi.paymentRequests.received} received requests have the waiter's transaction photo`} accent title={kpi.definitions.proofCoverageBps} />
                <Stat label="Awaiting proof" value={String(kpi.paymentRequests.awaitingProof)} hint="Money received, waiter photo not sent yet" />
                <Stat label="Avg time to receive" value={fmtMinutes(kpi.paymentRequests.avgReceiveMinutes)} hint="Request sent → cashier marked received" title={kpi.definitions.receiveMinutes} />
                <Stat label="Avg time to proof" value={fmtMinutes(kpi.paymentRequests.avgProofMinutes)} hint="Received → waiter photo on file" />
              </div>
              <div className="card mt-3 overflow-hidden">
                <div className="border-b border-line px-4 py-3">
                  <h3 className="text-sm font-bold">Cashiers</h3>
                  <p className="text-xs text-ink-2">Payment requests sent, money received and how quickly each cashier confirmed it.</p>
                </div>
                {kpi.paymentRequests.cashiers.length === 0 ? (
                  <EmptyState title="No payment requests in this range" description="Cashiers send the bill with the Telebirr, BOA, CBE Birr or bank account numbers from the POS." />
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Cashier</th>
                          <th className="text-right">Requests sent</th>
                          <th className="text-right">Money received</th>
                          <th className="text-right">Amount received</th>
                          <th className="text-right">Avg time to receive</th>
                        </tr>
                      </thead>
                      <tbody>
                        {kpi.paymentRequests.cashiers.map((c) => (
                          <tr key={c.userId}>
                            <td className="font-medium">{c.name}</td>
                            <td className="tabular text-right">{c.sentCount}</td>
                            <td className="tabular text-right">{c.receivedCount}</td>
                            <td className="tabular text-right">{formatMinor(c.receivedMinor, cur)}</td>
                            <td className="tabular text-right">{fmtMinutes(c.avgReceiveMinutes)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className="card mt-3 overflow-hidden">
                <div className="border-b border-line px-4 py-3">
                  <h3 className="text-sm font-bold">Money collected by method</h3>
                  <p className="text-xs text-ink-2">
                    {formatMinor(kpi.collections.collectedMinor, cur)} across {kpi.collections.paymentsCount} verified payment{kpi.collections.paymentsCount === 1 ? '' : 's'}. This is money collected (taxes
                    included) — not profit; see Reports for net profit.
                  </p>
                </div>
                {kpi.collections.byMethod.length === 0 ? (
                  <EmptyState title="No payments collected in this range" description="Verified cash, Telebirr, BOA, CBE Birr, bank transfer and card payments appear here." />
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Method</th>
                          <th className="text-right">Payments</th>
                          <th className="text-right">Amount</th>
                          <th className="text-right">Share</th>
                        </tr>
                      </thead>
                      <tbody>
                        {kpi.collections.byMethod.map((m) => (
                          <tr key={m.methodKind}>
                            <td className="font-medium">{methodLabel(m.methodKind)}</td>
                            <td className="tabular text-right">{m.count}</td>
                            <td className="tabular text-right">{formatMinor(m.amountMinor, cur)}</td>
                            <td className="tabular text-right">
                              {kpi.collections!.collectedMinor > 0 ? `${bpsToPercent(Math.round((m.amountMinor / kpi.collections!.collectedMinor) * 10000))}%` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Waiters */}
          {kpi.waiters && (
            <section className="card overflow-hidden">
              <div className="border-b border-line px-4 py-3">
                <h2 className="font-bold">Waiters</h2>
                <p className="text-xs text-ink-2">Orders served, completed, and how long guests waited between the kitchen finishing and the food reaching the table.</p>
              </div>
              {kpi.waiters.length === 0 ? (
                <EmptyState title="No waiter activity in this range" description="Orders assigned to a waiter appear here with their serve and dining times." />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Waiter</th>
                        <th className="text-right">Served orders</th>
                        <th className="text-right">Completed orders</th>
                        <th className="text-right">Avg serve time</th>
                        <th className="text-right">Avg dining time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {kpi.waiters.map((w) => (
                        <tr key={w.waiterId}>
                          <td className="font-medium">{w.waiterName}</td>
                          <td className="tabular text-right">{w.servedOrders}</td>
                          <td className="tabular text-right">{w.completedOrders}</td>
                          <td className="tabular text-right">{fmtMinutes(w.avgServeMinutes)}</td>
                          <td className="tabular text-right">{fmtMinutes(w.avgDineMinutes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Service & feedback */}
          {kpi.service && (
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-2">Service requests &amp; guest feedback</h2>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
                <Stat label="Service requests" value={String(kpi.service.total)} hint={`${kpi.service.open} open now`} />
                <Stat label="Avg acknowledge" value={fmtMinutes(kpi.service.avgAcknowledgeMinutes)} hint="Request → staff acknowledged" />
                <Stat label="Avg resolve" value={fmtMinutes(kpi.service.avgResolveMinutes)} hint="Request → resolved" />
                <Stat label="Feedback received" value={String(kpi.service.feedback.count)} hint="Ratings & comments from guests" accent />
                <Stat label="Avg rating" value={kpi.service.feedback.avgRating !== null ? `${kpi.service.feedback.avgRating.toFixed(2)} / 5` : '—'} hint="Average star rating" />
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-5">
                <div className="card p-4 lg:col-span-2">
                  <h3 className="text-sm font-bold">Rating distribution</h3>
                  {kpi.service.feedback.count === 0 ? (
                    <p className="mt-3 text-xs text-ink-2">No ratings in this range yet.</p>
                  ) : (
                    <ul className="mt-3 space-y-2">
                      {[5, 4, 3, 2, 1].map((n) => {
                        const count = kpi.service!.feedback.distribution[String(n)] ?? 0;
                        const total = kpi.service!.feedback.count || 1;
                        return (
                          <li key={n} className="flex items-center gap-2 text-xs">
                            <span className="tabular w-8 shrink-0 text-ink-2">{n} ★</span>
                            <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                              <span className="block h-full rounded-full" style={{ width: `${Math.round((count / total) * 100)}%`, background: 'var(--gold)' }} />
                            </span>
                            <span className="tabular w-6 shrink-0 text-right font-semibold">{count}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                <div className="card p-4 lg:col-span-3">
                  <h3 className="text-sm font-bold">Comments from guests</h3>
                  {kpi.service.feedback.comments.length === 0 ? (
                    <p className="mt-3 text-xs text-ink-2">No feedback yet. Guests leave a rating and comment on their order page once they finish.</p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[var(--line)]">
                      {kpi.service.feedback.comments.map((c) => (
                        <li key={c.id} className="py-2.5 first:pt-0 last:pb-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Stars rating={c.rating} />
                            <span className="font-semibold">{c.guestLabel}</span>
                            <span className="text-ink-2">{formatDate(c.createdAt, true)}</span>
                            <span className={`badge ml-auto ${c.status === 'OPEN' ? 'badge-warning' : 'badge-neutral'}`}>{c.status.toLowerCase()}</span>
                          </div>
                          {c.message ? <p className="mt-1 text-sm">“{c.message}”</p> : <p className="mt-1 text-xs italic text-ink-2">No written comment.</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* Definitions */}
          <details className="card p-4 text-xs text-ink-2">
            <summary className="cursor-pointer select-none text-sm font-bold text-ink">How these KPIs are calculated</summary>
            <dl className="mt-3 space-y-1.5">
              {Object.entries(kpi.definitions).map(([key, text]) => (
                <div key={key}>
                  <dt className="inline font-semibold text-ink">{key}: </dt>
                  <dd className="inline">{text}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      )}
    </div>
  );
}
