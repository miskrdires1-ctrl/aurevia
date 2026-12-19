'use client';

import { FINANCE_STATUS_TONE } from '@/lib/finance';

export type BranchScope = 'active' | 'all';

export function BranchScopeToggle({
  scope,
  onChange,
  activeBranchName,
}: {
  scope: BranchScope;
  onChange: (scope: BranchScope) => void;
  activeBranchName: string;
}) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-surface p-0.5" role="group" aria-label="Branch scope">
      <button
        type="button"
        aria-pressed={scope === 'active'}
        onClick={() => onChange('active')}
        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${scope === 'active' ? 'bg-[var(--brand)] text-[#f8f7f3]' : 'text-ink-2 hover:text-ink'}`}
      >
        {activeBranchName || 'This branch'}
      </button>
      <button
        type="button"
        aria-pressed={scope === 'all'}
        onClick={() => onChange('all')}
        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${scope === 'all' ? 'bg-[var(--brand)] text-[#f8f7f3]' : 'text-ink-2 hover:text-ink'}`}
      >
        All branches
      </button>
    </div>
  );
}

export function FinanceBadge({ status }: { status: string }) {
  const tone = FINANCE_STATUS_TONE[status] ?? 'badge-neutral';
  return <span className={`badge ${tone}`}>{status.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</span>;
}

export function Pager({
  page,
  pageSize,
  total,
  loading,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  loading: boolean;
  onPage: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
      <span className="tabular text-ink-2">
        {total === 0 ? 'No records' : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`}
      </span>
      <div className="flex items-center gap-2">
        <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1 || loading} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <span className="tabular text-ink-2">
          Page {page} of {totalPages}
        </span>
        <button type="button" className="btn btn-outline btn-sm" disabled={page >= totalPages || loading} onClick={() => onPage(page + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}

export function staffName(person: { firstName: string; lastName: string } | null | undefined): string {
  return person ? `${person.firstName} ${person.lastName}` : '—';
}

/** Calendar date for date-only fields that the API serialises as UTC midnight ISO strings. */
export function formatDay(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
