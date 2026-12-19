'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, humanizeAction } from '@/lib/format';
import type { AuditLogRow, Paginated } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { EmptyState, ErrorState, Field, PageHeader, SkeletonRows } from '@/components/ui';

const PAGE_SIZE = 20;

interface Filters {
  action: string;
  entityType: string;
  from: string;
  to: string;
}

const EMPTY_FILTERS: Filters = { action: '', entityType: '', from: '', to: '' };

export default function AuditLogPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('audit:read');
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<AuditLogRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AuditLogRow | null>(null);

  const load = useCallback(() => {
    if (!canRead) return;
    setLoading(true);
    setError(null);
    const query: Record<string, string | number> = { page, pageSize: PAGE_SIZE };
    if (applied.action.trim()) query.action = applied.action.trim();
    if (applied.entityType.trim()) query.entityType = applied.entityType.trim();
    if (applied.from) query.from = new Date(`${applied.from}T00:00:00`).toISOString();
    if (applied.to) query.to = new Date(`${applied.to}T23:59:59.999`).toISOString();
    api<Paginated<AuditLogRow>>('/audit-logs', { query })
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load audit log'))
      .finally(() => setLoading(false));
  }, [applied, page, canRead]);

  useEffect(() => {
    load();
  }, [load]);

  if (!canRead) {
    return (
      <div>
        <PageHeader title="Audit log" />
        <div className="card p-8 text-center">
          <h3 className="text-base font-bold">You don&apos;t have access to the audit log</h3>
          <p className="mt-1 text-sm text-ink-2">A business owner or manager can grant your role the audit:read permission.</p>
        </div>
      </div>
    );
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const hasActiveFilters = Object.values(applied).some((v) => v.trim() !== '');

  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setApplied({ ...filters });
  };

  const clear = () => {
    setFilters(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
  };

  return (
    <div>
      <PageHeader title="Audit log" subtitle="A tamper-resistant record of every sensitive action taken in your business. Entries are append-only." />

      <form onSubmit={apply} className="card mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto] lg:items-end">
        <Field label="Action contains" htmlFor="a-action">
          <input id="a-action" className="input" placeholder="e.g. login, user.created" value={filters.action} onChange={(e) => setFilters((f) => ({ ...f, action: e.target.value }))} />
        </Field>
        <Field label="Entity type" htmlFor="a-entity">
          <input id="a-entity" className="input" placeholder="e.g. User, Role, Tenant" value={filters.entityType} onChange={(e) => setFilters((f) => ({ ...f, entityType: e.target.value }))} />
        </Field>
        <Field label="From" htmlFor="a-from">
          <input id="a-from" type="date" className="input" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
        </Field>
        <Field label="To" htmlFor="a-to">
          <input id="a-to" type="date" className="input" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
        </Field>
        <div className="flex items-center gap-2">
          <button type="submit" className="btn btn-dark">
            Apply filters
          </button>
          {hasActiveFilters && (
            <button type="button" className="btn btn-ghost" onClick={clear}>
              Clear
            </button>
          )}
        </div>
      </form>

      <div className="card overflow-hidden">
        {loading && !data ? (
          <SkeletonRows rows={8} />
        ) : error ? (
          <ErrorState message={error} onRetry={load} />
        ) : !data || data.rows.length === 0 ? (
          <EmptyState
            title="No audit events found"
            description={hasActiveFilters ? 'No events match these filters. Try widening the date range or clearing the action filter.' : 'Sensitive actions such as sign-ins and permission changes will appear here.'}
            action={
              hasActiveFilters ? (
                <button type="button" className="btn btn-outline btn-sm" onClick={clear}>
                  Clear filters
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
                    <th>When</th>
                    <th>Action</th>
                    <th>Entity</th>
                    <th className="hidden md:table-cell">Actor</th>
                    <th className="hidden lg:table-cell">IP address</th>
                    <th className="w-16" />
                  </tr>
                </thead>
                <tbody className={loading ? 'opacity-60' : ''}>
                  {data.rows.map((row) => (
                    <tr key={row.id}>
                      <td className="whitespace-nowrap text-ink-2">{formatDate(row.createdAt, true)}</td>
                      <td>
                        <span className="font-medium">{humanizeAction(row.action)}</span>
                        <span className="block font-mono text-[11px] text-ink-2">{row.action}</span>
                      </td>
                      <td>
                        {row.entityType ? (
                          <>
                            <span>{row.entityType}</span>
                            {row.entityId && <span className="block font-mono text-[11px] text-ink-2">{row.entityId.slice(0, 8)}…</span>}
                          </>
                        ) : (
                          <span className="text-ink-2">—</span>
                        )}
                      </td>
                      <td className="hidden md:table-cell">
                        <span className="badge badge-neutral">{row.actorType.replace(/_/g, ' ').toLowerCase()}</span>
                      </td>
                      <td className="hidden font-mono text-xs text-ink-2 lg:table-cell">{row.ipAddress ?? '—'}</td>
                      <td>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(row)}>
                          Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
              <span className="text-ink-2 tabular">
                {data.total === 0 ? '0' : `${(data.page - 1) * data.pageSize + 1}–${Math.min(data.page * data.pageSize, data.total)}`} of {data.total} events
              </span>
              <div className="flex items-center gap-2">
                <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </button>
                <span className="tabular text-ink-2">
                  Page {page} of {totalPages}
                </span>
                <button type="button" className="btn btn-outline btn-sm" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected ? humanizeAction(selected.action) : ''} description={selected ? formatDate(selected.createdAt, true) : undefined} wide>
        {selected && (
          <div className="space-y-4 text-sm">
            <dl className="grid grid-cols-2 gap-3">
              <div>
                <dt className="label">Action</dt>
                <dd className="font-mono text-xs">{selected.action}</dd>
              </div>
              <div>
                <dt className="label">Actor type</dt>
                <dd>{selected.actorType}</dd>
              </div>
              <div>
                <dt className="label">Entity</dt>
                <dd>
                  {selected.entityType ?? '—'} {selected.entityId && <span className="block break-all font-mono text-xs text-ink-2">{selected.entityId}</span>}
                </dd>
              </div>
              <div>
                <dt className="label">Actor user ID</dt>
                <dd className="break-all font-mono text-xs">{selected.actorUserId ?? '—'}</dd>
              </div>
              <div>
                <dt className="label">IP address</dt>
                <dd className="font-mono text-xs">{selected.ipAddress ?? '—'}</dd>
              </div>
              <div>
                <dt className="label">User agent</dt>
                <dd className="break-all text-xs text-ink-2">{selected.userAgent ?? '—'}</dd>
              </div>
            </dl>
            {(
              [
                ['Before', selected.before],
                ['After', selected.after],
                ['Metadata', selected.metadata],
              ] as const
            ).map(([label, value]) =>
              value === null || value === undefined ? null : (
                <div key={label}>
                  <p className="label">{label}</p>
                  <pre className="max-h-56 overflow-auto rounded-xl border border-line bg-surface-2 p-3 font-mono text-xs leading-relaxed">{JSON.stringify(value, null, 2)}</pre>
                </div>
              ),
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
