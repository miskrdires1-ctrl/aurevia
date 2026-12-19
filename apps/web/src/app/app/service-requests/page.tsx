'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatDate } from '@/lib/format';
import { useRealtime } from '@/lib/realtime';
import { ORDER_STATUS_TONE, label, type ServiceRequestRow } from '@/lib/restaurant';
import type { Paginated } from '@/lib/types';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, PageHeader, SkeletonRows } from '@/components/ui';

const TYPE_LABELS: Record<string, string> = {
  CALL_WAITER: 'Call waiter',
  REQUEST_BILL: 'Request bill',
  ASSISTANCE: 'Needs assistance',
  FEEDBACK: 'Guest feedback',
  ROOM_SERVICE: 'Room service',
};

const STATUS_TABS: Array<{ key: string; label: string }> = [
  { key: 'OPEN', label: 'Open' },
  { key: 'ACKNOWLEDGED', label: 'Acknowledged' },
  { key: 'RESOLVED', label: 'Resolved' },
  { key: 'CLOSED', label: 'Closed' },
  { key: 'all', label: 'All' },
];

const NEXT: Record<string, Array<{ to: 'ACKNOWLEDGED' | 'RESOLVED' | 'CLOSED'; text: string }>> = {
  OPEN: [
    { to: 'ACKNOWLEDGED', text: 'Acknowledge' },
    { to: 'RESOLVED', text: 'Resolve' },
    { to: 'CLOSED', text: 'Close' },
  ],
  ACKNOWLEDGED: [
    { to: 'RESOLVED', text: 'Resolve' },
    { to: 'CLOSED', text: 'Close' },
  ],
  RESOLVED: [{ to: 'CLOSED', text: 'Close' }],
  CLOSED: [],
};

export default function ServiceRequestsPage() {
  const toast = useToast();
  const { hasPermission } = useAuth();
  const { branchId } = useBranch();
  const canHandle = hasPermission('orders:update');

  const [status, setStatus] = useState('OPEN');
  const [type, setType] = useState('');
  const [data, setData] = useState<Paginated<ServiceRequestRow> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    (silent = false) => {
      if (!branchId) return;
      if (!silent) setError(null);
      api<Paginated<ServiceRequestRow>>('/service-requests', {
        query: {
          branchId,
          pageSize: 50,
          ...(status !== 'all' ? { status } : {}),
          ...(type ? { type } : {}),
        },
      })
        .then(setData)
        .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load service requests'));
    },
    [branchId, status, type],
  );

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefresh = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => load(true), 250);
  }, [load]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (!branchId) return;
    const poll = setInterval(() => load(true), 20000);
    return () => clearInterval(poll);
  }, [branchId, load]);

  const { connected } = useRealtime({ 'service_request.created': scheduleRefresh, 'service_request.updated': scheduleRefresh }, Boolean(branchId));

  const update = async (row: ServiceRequestRow, next: 'ACKNOWLEDGED' | 'RESOLVED' | 'CLOSED') => {
    setBusyId(row.id);
    try {
      await api(`/service-requests/${row.id}`, { method: 'PATCH', body: { status: next } });
      toast.success(`${TYPE_LABELS[row.type] ?? label(row.type)} → ${label(next)}`);
      load(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to update the request');
      load(true);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Service requests"
        subtitle="Live calls from tables — call waiter, request bill, assistance and guest feedback."
        actions={
          <>
            <span className="hidden items-center gap-1.5 text-xs text-ink-2 sm:flex" title={connected ? 'Realtime connected' : 'Realtime reconnecting'}>
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: connected ? 'var(--success)' : 'var(--warning)' }} aria-hidden />
              {connected ? 'Live' : 'Reconnecting…'}
            </span>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => load()} disabled={!branchId}>
              Refresh
            </button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by status">
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={status === t.key}
              onClick={() => setStatus(t.key)}
              className={`badge cursor-pointer border px-3 py-1.5 text-xs ${status === t.key ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)] text-ink' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-xs text-ink-2">
          Type
          <select className="input !w-auto !py-1.5 !text-xs" value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by request type">
            <option value="">All types</option>
            {Object.entries(TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!branchId ? (
        <div className="card">
          <EmptyState title="Choose a branch" description="Select a branch in the top bar to see its service requests." />
        </div>
      ) : error ? (
        <div className="card">
          <ErrorState message={error} onRetry={() => load()} />
        </div>
      ) : !data ? (
        <div className="card">
          <SkeletonRows rows={4} />
        </div>
      ) : data.rows.length === 0 ? (
        <div className="card">
          <EmptyState
            title={status === 'OPEN' ? 'No open requests' : 'Nothing here'}
            description={status === 'OPEN' ? 'When a guest taps “Call waiter” or asks for the bill at their table, it shows up here instantly.' : 'Try another status or type filter.'}
          />
        </div>
      ) : (
        <ul className="space-y-3">
          {data.rows.map((r) => (
            <li key={r.id} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{TYPE_LABELS[r.type] ?? label(r.type)}</span>
                  <span className={`badge ${ORDER_STATUS_TONE[r.status] ?? 'badge-neutral'}`}>{label(r.status)}</span>
                  {r.rating !== null && (
                    <span aria-label={`Rating ${r.rating} out of 5`} className="text-sm" style={{ color: 'var(--gold)' }}>
                      {'★'.repeat(r.rating)}
                      <span className="opacity-35">{'★'.repeat(5 - r.rating)}</span>
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-sm text-ink-2">
                  {r.table?.name ?? r.guestLabel ?? 'Guest'}
                  {r.order ? ` · ${r.order.orderNumber} (${label(r.order.status)})` : ''}
                  {' · '}
                  {formatDate(r.createdAt, true)}
                </p>
                {r.message && <p className="mt-2 rounded-lg bg-surface-2/70 px-3 py-2 text-sm">“{r.message}”</p>}
                {r.handledBy && (
                  <p className="mt-1.5 text-xs text-ink-2">
                    Handled by {r.handledBy.firstName} {r.handledBy.lastName}
                    {r.acknowledgedAt ? ` · acknowledged ${formatDate(r.acknowledgedAt, true)}` : ''}
                    {r.resolvedAt ? ` · resolved ${formatDate(r.resolvedAt, true)}` : ''}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5 sm:flex-col sm:items-stretch">
                {canHandle ? (
                  (NEXT[r.status] ?? []).map((a, i) => (
                    <button
                      key={a.to}
                      type="button"
                      className={`btn btn-sm ${i === 0 && r.status !== 'RESOLVED' ? 'btn-gold' : 'btn-outline'}`}
                      disabled={busyId === r.id}
                      onClick={() => update(r, a.to)}
                    >
                      {busyId === r.id ? 'Saving…' : a.text}
                    </button>
                  ))
                ) : (
                  <span className="text-xs text-ink-2">View only</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {data && data.total > data.rows.length && <p className="mt-3 text-center text-xs text-ink-2">Showing {data.rows.length} of {data.total} requests</p>}
    </div>
  );
}
