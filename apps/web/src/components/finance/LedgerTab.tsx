'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatDate, formatMinor } from '@/lib/format';
import { FINANCE_STATUS_TONE, type LedgerRow, type LedgerType } from '@/lib/finance';
import type { Paginated } from '@/lib/types';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui';
import { BranchScopeToggle, Pager, type BranchScope } from './shared';

const PAGE_SIZE = 15;

const LEDGER_TYPES: LedgerType[] = ['SALE', 'PAYMENT', 'REFUND', 'EXPENSE', 'ADJUSTMENT', 'SUBSCRIPTION_INVOICE'];

const LEDGER_TYPE_TONE: Record<string, string> = {
  SALE: 'badge-gold',
  PAYMENT: 'badge-success',
  REFUND: 'badge-warning',
  EXPENSE: 'badge-danger',
  ADJUSTMENT: 'badge-neutral',
  SUBSCRIPTION_INVOICE: 'badge-neutral',
};

function typeLabel(t: string): string {
  return t.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

export function LedgerTab() {
  const { me } = useAuth();
  const { branches, branchId } = useBranch();
  const currency = me?.tenant?.currency ?? 'ETB';
  const activeBranchName = branches.find((b) => b.id === branchId)?.name ?? '';

  const [scope, setScope] = useState<BranchScope>('active');
  const [type, setType] = useState<'' | LedgerType>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<LedgerRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
      if (type) query.type = type;
      if (from) query.from = from;
      if (to) query.to = to;
      api<Paginated<LedgerRow>>('/finance/ledger', { query })
        .then((res) => {
          if (n === seq.n) setData(res);
        })
        .catch((err) => {
          if (n === seq.n) setError(err instanceof ApiError ? err.message : 'Unable to load the ledger');
        })
        .finally(() => {
          if (n === seq.n) setLoading(false);
        });
    },
    [scope, branchId, type, from, to, page, seq],
  );

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <p className="mb-3 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
        The financial ledger is append-only. Every completed sale, payment, refund, expense and adjustment is written here once as a debit or credit entry and is never edited or deleted.
      </p>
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
          Entry type
          <select
            className="input !w-auto !py-1.5 !text-xs"
            value={type}
            onChange={(e) => {
              setType(e.target.value as '' | LedgerType);
              setPage(1);
            }}
          >
            <option value="">All types</option>
            {LEDGER_TYPES.map((t) => (
              <option key={t} value={t}>
                {typeLabel(t)}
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
              setPage(1);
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
              setPage(1);
            }}
          />
        </label>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => load()}>
          Refresh
        </button>
      </div>

      <div className="card overflow-hidden">
        {loading && !data ? (
          <SkeletonRows rows={8} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => load()} />
        ) : !data || data.total === 0 ? (
          <EmptyState title="No ledger entries" description="Entries are written automatically as sales are completed, payments recorded, refunds processed and expenses posted. Adjust the filters to widen the search." />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Occurred</th>
                    <th>Type</th>
                    <th>Description</th>
                    <th className="hidden lg:table-cell">Reference</th>
                    <th className="hidden sm:table-cell">Branch</th>
                    <th className="text-right">Debit</th>
                    <th className="text-right">Credit</th>
                  </tr>
                </thead>
                <tbody className={loading ? 'opacity-60' : ''}>
                  {data.rows.map((row) => (
                    <tr key={row.id}>
                      <td className="whitespace-nowrap text-ink-2">{formatDate(row.occurredAt, true)}</td>
                      <td>
                        <span className={`badge ${LEDGER_TYPE_TONE[row.type] ?? 'badge-neutral'}`}>{typeLabel(row.type)}</span>
                      </td>
                      <td className="max-w-[340px]">
                        <span className="block">{row.description}</span>
                        {row.referenceType && (
                          <span className="block text-[11px] text-ink-2 lg:hidden">
                            {row.referenceType}
                            {row.referenceId ? ` · ${row.referenceId.slice(0, 8)}` : ''}
                          </span>
                        )}
                      </td>
                      <td className="hidden font-mono text-xs lg:table-cell">
                        {row.referenceType ?? '—'}
                        {row.referenceId && <span className="block text-[11px] text-ink-2">{row.referenceId.slice(0, 8)}…</span>}
                      </td>
                      <td className="hidden sm:table-cell">{row.branch ? row.branch.name : <span className="text-ink-2">Company-wide</span>}</td>
                      <td className={`tabular text-right font-semibold ${FINANCE_STATUS_TONE.DEBIT}`}>{row.direction === 'DEBIT' ? formatMinor(row.amountMinor, row.currency || currency) : ''}</td>
                      <td className={`tabular text-right font-semibold ${FINANCE_STATUS_TONE.CREDIT}`}>{row.direction === 'CREDIT' ? formatMinor(row.amountMinor, row.currency || currency) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} loading={loading} onPage={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
