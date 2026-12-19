'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { bpsToPercent, formatMinor } from '@/lib/format';
import { todayUtc, type ReportResponse } from '@/lib/finance';
import { EmptyState, ErrorState, PageHeader, SkeletonRows } from '@/components/ui';

function addDaysUtc(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthStartUtc(): string {
  return `${todayUtc().slice(0, 8)}01`;
}

function humanizeKey(key: string): string {
  const spaced = key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
  return spaced.replace(/Minor\b/g, '(minor units)').replace(/\bBps\b/g, '(basis points)');
}

function Stat({ label, value, hint, accent }: { label: string; value: string; hint?: string; accent?: boolean }) {
  return (
    <div className={`rounded-xl border p-3 sm:p-4 ${accent ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_10%,var(--surface))]' : 'border-line bg-surface'}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">{label}</p>
      <p className="tabular mt-1 text-lg font-extrabold sm:text-xl">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-ink-2">{hint}</p>}
    </div>
  );
}

export default function ReportsPage() {
  const { me, hasPermission } = useAuth();
  const { branches, branchId } = useBranch();
  const canRead = hasPermission('reports:read');
  const currency = me?.tenant?.currency ?? 'ETB';

  const [from, setFrom] = useState(() => addDaysUtc(todayUtc(), -6));
  const [to, setTo] = useState(() => todayUtc());
  const [branch, setBranch] = useState<string>(branchId ?? '');
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useMemo(() => ({ n: 0 }), []);

  const [lastBranchId, setLastBranchId] = useState<string | null>(branchId);
  if (lastBranchId !== branchId) {
    // follow the top bar when the user has not overridden the report's branch filter
    if (branch === (lastBranchId ?? '')) setBranch(branchId ?? '');
    setLastBranchId(branchId);
  }

  const datesValid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to);

  const load = useCallback(() => {
    if (!canRead || !datesValid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const n = ++seq.n;
    const query: Record<string, string | undefined> = { from, to };
    if (branch) query.branchId = branch;
    api<ReportResponse>('/finance/reports', { query })
      .then((res) => {
        if (n === seq.n) setReport(res);
      })
      .catch((err) => {
        if (n === seq.n) {
          setReport(null);
          setError(err instanceof ApiError ? err.message : 'Unable to load the report');
        }
      })
      .finally(() => {
        if (n === seq.n) setLoading(false);
      });
  }, [canRead, datesValid, from, to, branch, seq]);

  useEffect(() => {
    load();
  }, [load]);

  if (!canRead) {
    return (
      <div>
        <PageHeader title="Reports" />
        <div className="card p-8 text-center">
          <h3 className="text-base font-bold">You don&apos;t have access to reports</h3>
          <p className="mt-1 text-sm text-ink-2">Reports are available to roles with the reports:read permission, such as managers, accountants and business owners.</p>
        </div>
      </div>
    );
  }

  const preset = (days: number) => {
    setTo(todayUtc());
    setFrom(addDaysUtc(todayUtc(), -(days - 1)));
  };
  const isPreset = (presetFrom: () => string, presetTo: () => string) => from === presetFrom() && to === presetTo();

  const cur = report?.currency ?? currency;

  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle="Sales, cash collected, outstanding balances, refunds, expenses and profit for a date range. Figures come from the server's financial reports — gross sales are never shown as profit."
      />

      {/* Filters */}
      <div className="card mb-5 flex flex-wrap items-end gap-2 p-4">
        <div className="mr-2 flex flex-wrap gap-1.5" role="group" aria-label="Quick date ranges">
          <button type="button" className={`btn btn-sm ${isPreset(todayUtc, todayUtc) ? 'btn-dark' : 'btn-outline'}`} onClick={() => preset(1)}>
            Today
          </button>
          <button type="button" className={`btn btn-sm ${isPreset(() => addDaysUtc(todayUtc(), -6), todayUtc) && !(from === todayUtc() && to === todayUtc()) ? 'btn-dark' : 'btn-outline'}`} onClick={() => preset(7)}>
            Last 7 days
          </button>
          <button type="button" className={`btn btn-sm ${isPreset(() => addDaysUtc(todayUtc(), -29), todayUtc) ? 'btn-dark' : 'btn-outline'}`} onClick={() => preset(30)}>
            Last 30 days
          </button>
          <button type="button" className={`btn btn-sm ${isPreset(monthStartUtc, todayUtc) ? 'btn-dark' : 'btn-outline'}`} onClick={() => { setFrom(monthStartUtc()); setTo(todayUtc()); }}>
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
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Branch
          <select className="input !w-auto !py-1.5 !text-xs" value={branch} onChange={(e) => setBranch(e.target.value)}>
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-outline btn-sm" onClick={load} disabled={!datesValid || loading}>
          Refresh
        </button>
      </div>

      {!datesValid ? (
        <div className="card p-8 text-center text-sm text-ink-2">Choose both a start and an end date to run the report.</div>
      ) : loading && !report ? (
        <div className="card">
          <SkeletonRows rows={8} />
        </div>
      ) : error ? (
        <div className="card">
          <ErrorState message={error} onRetry={load} />
        </div>
      ) : !report ? null : (
        <div className={`space-y-6 ${loading ? 'opacity-60' : ''}`}>
          <p className="text-xs text-ink-2">
            <strong className="text-ink">{report.tenantName}</strong> · {report.range.from} → {report.range.to} ({report.range.days} day{report.range.days === 1 ? '' : 's'}, UTC) · {report.range.branchName ?? 'All branches'} · amounts in {cur}
          </p>

          {/* Sales */}
          <section>
            <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-2">Sales</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Gross sales" value={formatMinor(report.sales.grossSalesMinor, cur)} hint={`${report.sales.ordersCompleted} completed order${report.sales.ordersCompleted === 1 ? '' : 's'}, before discounts`} />
              <Stat label="Discounts" value={formatMinor(report.sales.discountsMinor, cur)} hint="Applied by staff at the till" />
              <Stat label="Service charges" value={formatMinor(report.sales.serviceChargesMinor, cur)} hint="Configurable service charge" />
              <Stat label="Taxes" value={formatMinor(report.sales.taxesMinor, cur)} hint="Collected on behalf of the tax authority" />
              <Stat label="Total billed" value={formatMinor(report.sales.totalBilledMinor, cur)} hint="Gross − discounts + service + taxes" />
              <Stat label="Refunds" value={formatMinor(report.sales.refundsMinor, cur)} hint="Processed against completed sales" />
              <Stat label="Net sales" value={formatMinor(report.sales.netSalesMinor, cur)} hint="Total billed − refunds" accent />
              <Stat label="Expenses" value={formatMinor(report.expenses.expensesMinor, cur)} hint={report.expenses.unallocatedMinor > 0 ? `Includes ${formatMinor(report.expenses.unallocatedMinor, cur)} company-wide` : 'Approved expenses in range'} />
            </div>
          </section>

          {/* Profit */}
          <section>
            <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-2">Profit (not the same as cash)</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Stat label="Net sales" value={formatMinor(report.profit.netSalesMinor, cur)} hint="Revenue after refunds" />
              <Stat label="Approved expenses" value={formatMinor(report.profit.expensesMinor, cur)} hint="Operating costs in range" />
              <div className="rounded-xl border p-3 sm:p-4" style={{ borderColor: 'var(--gold)', background: 'color-mix(in srgb, var(--gold) 14%, var(--surface))' }}>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">Net profit</p>
                <p className="tabular mt-1 text-xl font-extrabold sm:text-2xl" style={{ color: report.profit.netProfitMinor < 0 ? 'var(--danger)' : undefined }}>
                  {formatMinor(report.profit.netProfitMinor, cur)}
                </p>
                <p className="mt-0.5 text-[11px] text-ink-2">
                  Net sales − approved expenses{report.profit.marginBps !== null ? ` · margin ${bpsToPercent(report.profit.marginBps)}%` : ' · margin n/a (no sales)'}
                </p>
              </div>
            </div>
          </section>

          {/* Cash & reconciliation */}
          <section>
            <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-2">Cash collected &amp; reconciliation</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
              <Stat label="Payments collected" value={formatMinor(report.collections.paymentsMinor, cur)} hint="Completed payments received in range" />
              <Stat label="Refunds paid" value={formatMinor(report.collections.refundsPaidMinor, cur)} hint="Money returned to guests" />
              <Stat label="Net collected" value={formatMinor(report.collections.netCollectedMinor, cur)} hint="Payments − refunds paid (cash basis)" accent />
              <Stat label="Outstanding balances" value={formatMinor(report.outstanding.outstandingMinor, cur)} hint={`${report.outstanding.billsCount} unsettled bill${report.outstanding.billsCount === 1 ? '' : 's'} as of now`} />
              <Stat
                label="Cash over / short"
                value={formatMinor(report.reconciliation.overShortMinor, cur)}
                hint={`${report.reconciliation.closedShifts} closed shift${report.reconciliation.closedShifts === 1 ? '' : 's'} · ${report.reconciliation.shortShifts} short · ${report.reconciliation.overShifts} over`}
              />
            </div>
          </section>

          {/* Payment breakdown */}
          <section className="card overflow-hidden">
            <div className="border-b border-line px-4 py-3">
              <h2 className="font-bold">Payment breakdown</h2>
              <p className="text-xs text-ink-2">How guests paid (completed payments and paid refunds by method).</p>
            </div>
            {report.collections.byMethod.length === 0 ? (
              <EmptyState title="No payments in this range" description="Completed payments and refunds paid in the selected period will be broken down by method here." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Method</th>
                      <th className="text-right">Payments</th>
                      <th className="text-right">Count</th>
                      <th className="text-right">Refunds</th>
                      <th className="text-right">Count</th>
                      <th className="text-right">Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.collections.byMethod.map((m) => (
                      <tr key={m.methodKind}>
                        <td className="font-medium">{m.label}</td>
                        <td className="tabular text-right">{formatMinor(m.paymentsMinor, cur)}</td>
                        <td className="tabular text-right text-ink-2">{m.paymentsCount}</td>
                        <td className="tabular text-right">{formatMinor(m.refundsMinor, cur)}</td>
                        <td className="tabular text-right text-ink-2">{m.refundsCount}</td>
                        <td className="tabular text-right font-semibold">{formatMinor(m.netMinor, cur)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Branch performance */}
          <section className="card overflow-hidden">
            <div className="border-b border-line px-4 py-3">
              <h2 className="font-bold">Branch performance</h2>
              <p className="text-xs text-ink-2">
                {report.range.branchId
                  ? 'Selected branch only. Company-wide expenses are excluded when a single branch is selected.'
                  : 'Sales, collections and profit for every branch in the range.'}
              </p>
            </div>
            {report.byBranch.length === 0 ? (
              <EmptyState title="No branch activity" description="No completed orders, payments, refunds or expenses were recorded in this range." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Branch</th>
                      <th className="text-right">Orders</th>
                      <th className="text-right">Gross sales</th>
                      <th className="text-right">Discounts</th>
                      <th className="text-right">Total billed</th>
                      <th className="text-right">Refunds</th>
                      <th className="text-right">Net sales</th>
                      <th className="text-right">Payments</th>
                      <th className="text-right">Expenses</th>
                      <th className="text-right">Net collected</th>
                      <th className="text-right">Net profit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.byBranch.map((b) => (
                      <tr key={b.branchId}>
                        <td className="font-medium">{b.branchName}</td>
                        <td className="tabular text-right">{b.ordersCompleted}</td>
                        <td className="tabular text-right">{formatMinor(b.grossSalesMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(b.discountsMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(b.totalBilledMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(b.refundsMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(b.netSalesMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(b.paymentsMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(b.expensesMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(b.netCollectedMinor, cur)}</td>
                        <td className="tabular text-right font-semibold" style={{ color: b.netProfitMinor < 0 ? 'var(--danger)' : undefined }}>
                          {formatMinor(b.netProfitMinor, cur)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Daily */}
          <section className="card overflow-hidden">
            <div className="border-b border-line px-4 py-3">
              <h2 className="font-bold">Daily breakdown</h2>
              <p className="text-xs text-ink-2">One row per UTC day. The sum of the days reconciles with the totals above.</p>
            </div>
            {report.daily.length === 0 ? (
              <EmptyState title="No daily activity" description="Days with completed orders, payments, refunds or expenses appear here." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th className="text-right">Orders</th>
                      <th className="text-right">Gross sales</th>
                      <th className="text-right">Discounts</th>
                      <th className="text-right">Service</th>
                      <th className="text-right">Taxes</th>
                      <th className="text-right">Total billed</th>
                      <th className="text-right">Refunds</th>
                      <th className="text-right">Payments</th>
                      <th className="text-right">Expenses</th>
                      <th className="text-right">Net sales</th>
                      <th className="text-right">Net collected</th>
                      <th className="text-right">Net profit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...report.daily].reverse().map((d) => (
                      <tr key={d.date}>
                        <td className="whitespace-nowrap font-medium tabular">{d.date}</td>
                        <td className="tabular text-right">{d.ordersCompleted}</td>
                        <td className="tabular text-right">{formatMinor(d.grossSalesMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(d.discountsMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(d.serviceChargesMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(d.taxesMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(d.totalBilledMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(d.refundsMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(d.paymentsMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(d.expensesMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(d.netSalesMinor, cur)}</td>
                        <td className="tabular text-right">{formatMinor(d.netCollectedMinor, cur)}</td>
                        <td className="tabular text-right font-semibold" style={{ color: d.netProfitMinor < 0 ? 'var(--danger)' : undefined }}>
                          {formatMinor(d.netProfitMinor, cur)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Expenses by category + definitions */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="card p-4">
              <h2 className="font-bold">Expenses by category</h2>
              {report.expenses.byCategory.length === 0 ? (
                <p className="mt-2 text-sm text-ink-2">No approved expenses in this range.</p>
              ) : (
                <ul className="mt-3 space-y-2 text-sm">
                  {report.expenses.byCategory.map((c) => (
                    <li key={c.category} className="flex items-center justify-between gap-3 border-b border-line pb-2 last:border-0 last:pb-0">
                      <span>{c.category}</span>
                      <span className="tabular font-semibold">{formatMinor(c.amountMinor, cur)}</span>
                    </li>
                  ))}
                  <li className="flex items-center justify-between gap-3 pt-1 font-bold">
                    <span>Total approved expenses</span>
                    <span className="tabular">{formatMinor(report.expenses.expensesMinor, cur)}</span>
                  </li>
                  {report.expenses.unallocatedMinor > 0 && (
                    <li className="flex items-center justify-between gap-3 text-xs text-ink-2">
                      <span>Of which company-wide (no branch)</span>
                      <span className="tabular">{formatMinor(report.expenses.unallocatedMinor, cur)}</span>
                    </li>
                  )}
                </ul>
              )}
            </section>

            <section className="card p-4">
              <details>
                <summary className="cursor-pointer font-bold">How these numbers are defined</summary>
                <dl className="mt-3 space-y-2 text-sm">
                  {Object.entries(report.definitions).map(([key, text]) => (
                    <div key={key}>
                      <dt className="font-semibold">{humanizeKey(key)}</dt>
                      <dd className="text-ink-2">{text}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
