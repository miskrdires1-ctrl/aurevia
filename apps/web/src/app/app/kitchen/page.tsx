'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { useRealtime } from '@/lib/realtime';
import { ORDER_STATUS_TONE, label, orderTypeLabel, type KitchenTicketRow, type StationRef } from '@/lib/restaurant';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, PageHeader, SkeletonRows } from '@/components/ui';

const COLUMNS: Array<{ status: 'QUEUED' | 'PREPARING' | 'READY'; title: string; hint: string }> = [
  { status: 'QUEUED', title: 'Queued', hint: 'Waiting to start' },
  { status: 'PREPARING', title: 'Preparing', hint: 'On the line' },
  { status: 'READY', title: 'Ready', hint: 'Ready to serve' },
];

const NEXT_ACTION: Record<string, { to: 'PREPARING' | 'READY' | 'COMPLETED'; text: string; cls: string }> = {
  QUEUED: { to: 'PREPARING', text: 'Start', cls: 'btn-gold' },
  PREPARING: { to: 'READY', text: 'Mark ready', cls: 'btn-gold' },
  READY: { to: 'COMPLETED', text: 'Done', cls: 'btn-dark' },
};

function elapsedLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function dueInfo(ticket: KitchenTicketRow, now: number): { text: string; tone: 'ok' | 'warn' | 'late' } {
  if (!ticket.dueAt) return { text: '', tone: 'ok' };
  const diff = new Date(ticket.dueAt).getTime() - now;
  const mins = Math.round(Math.abs(diff) / 60000);
  if (diff >= 0) return { text: mins <= 2 ? 'Due now' : `Due in ${mins}m`, tone: mins <= 2 ? 'warn' : 'ok' };
  const lateMin = Math.floor(-diff / 60000);
  if (lateMin < 10) return { text: `Late by ${lateMin || 1}m`, tone: 'warn' };
  return { text: `Late by ${lateMin}m`, tone: 'late' };
}

export default function KitchenPage() {
  const toast = useToast();
  const { me, hasPermission } = useAuth();
  const { branchId } = useBranch();
  const canUpdate = hasPermission('kitchen:update');

  const [stations, setStations] = useState<StationRef[] | null>(null);
  const [stationId, setStationId] = useState<string>('');
  const [tickets, setTickets] = useState<KitchenTicketRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!branchId) return;
    api<StationRef[]>('/kitchen/stations', { query: { branchId } })
      .then(setStations)
      .catch(() => setStations([]));
  }, [branchId]);

  const load = useCallback(
    (silent = false) => {
      if (!branchId) return;
      if (!silent) setError(null);
      api<KitchenTicketRow[]>('/kitchen/tickets', { query: { branchId, ...(stationId ? { stationId } : {}) } })
        .then(setTickets)
        .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load the kitchen queue'));
    },
    [branchId, stationId],
  );

  useEffect(() => {
    setTickets(null);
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
    const poll = setInterval(() => load(true), 30000);
    return () => clearInterval(poll);
  }, [branchId, load]);

  const { connected } = useRealtime(
    {
      'kitchen.ticket.updated': scheduleRefresh,
      'order.created': scheduleRefresh,
      'order.confirmed': scheduleRefresh,
      'order.cancelled': scheduleRefresh,
    },
    Boolean(branchId),
  );

  const changeStatus = async (ticket: KitchenTicketRow, status: 'PREPARING' | 'READY' | 'COMPLETED') => {
    setBusyId(ticket.id);
    try {
      await api(`/kitchen/tickets/${ticket.id}/status`, { method: 'PATCH', body: { status } });
      load(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to update the ticket');
      load(true);
    } finally {
      setBusyId(null);
    }
  };

  const setPriority = async (ticket: KitchenTicketRow, priority: 'NORMAL' | 'HIGH' | 'URGENT') => {
    setBusyId(ticket.id);
    try {
      await api(`/kitchen/tickets/${ticket.id}/priority`, { method: 'PATCH', body: { priority } });
      load(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to update priority');
    } finally {
      setBusyId(null);
    }
  };

  const grouped = useMemo(() => {
    const map: Record<string, KitchenTicketRow[]> = { QUEUED: [], PREPARING: [], READY: [] };
    for (const t of tickets ?? []) {
      if (map[t.status]) map[t.status].push(t);
    }
    return map;
  }, [tickets]);

  const totalActive = (tickets ?? []).length;
  const lateCount = (tickets ?? []).filter((t) => dueInfo(t, now).tone === 'late').length;

  return (
    <div>
      <PageHeader
        title="Kitchen display"
        subtitle="Live tickets by station. Start, finish and prioritise dishes as they are prepared."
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

      {!branchId ? (
        <div className="card">
          <EmptyState title="Choose a branch" description="Select a branch in the top bar to open its kitchen display." />
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter kitchen tickets by station">
            <button
              type="button"
              role="tab"
              aria-selected={stationId === ''}
              onClick={() => setStationId('')}
              className={`badge cursor-pointer border px-3 py-1.5 text-xs ${stationId === '' ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)] text-ink' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
            >
              All stations
            </button>
            {(stations ?? []).map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={stationId === s.id}
                onClick={() => setStationId(s.id)}
                className={`badge cursor-pointer border px-3 py-1.5 text-xs ${stationId === s.id ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)] text-ink' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
              >
                {s.name} <span className="font-mono opacity-70">{s.code}</span>
              </button>
            ))}
            {totalActive > 0 && (
              <span className="ml-auto text-xs text-ink-2">
                {totalActive} active ticket{totalActive === 1 ? '' : 's'}
                {lateCount > 0 && (
                  <span className="ml-2 font-semibold" style={{ color: 'var(--warning)' }}>
                    {lateCount} running late
                  </span>
                )}
              </span>
            )}
          </div>

          {error ? (
            <div className="card">
              <ErrorState message={error} onRetry={() => load()} />
            </div>
          ) : !tickets ? (
            <div className="grid gap-4 lg:grid-cols-3">
              {COLUMNS.map((c) => (
                <div key={c.status} className="card overflow-hidden">
                  <div className="border-b border-line px-4 py-3 text-sm font-bold">{c.title}</div>
                  <SkeletonRows rows={2} />
                </div>
              ))}
            </div>
          ) : totalActive === 0 ? (
            <div className="card">
              <EmptyState
                title="All caught up"
                description="There are no active kitchen tickets for this selection. New orders will appear here automatically."
              />
            </div>
          ) : (
            <div className="grid items-start gap-4 md:grid-cols-3">
              {COLUMNS.map((col) => (
                <section key={col.status} aria-label={`${col.title} tickets`} className="rounded-2xl border border-line bg-surface-2/50 p-2.5">
                  <header className="flex items-baseline justify-between px-1.5 pb-2 pt-1">
                    <h2 className="text-sm font-bold">
                      {col.title} <span className="ml-1 rounded-full bg-surface px-2 py-0.5 text-xs text-ink-2 tabular">{grouped[col.status].length}</span>
                    </h2>
                    <span className="text-[11px] text-ink-2">{col.hint}</span>
                  </header>
                  <div className="space-y-2.5">
                    {grouped[col.status].length === 0 && <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-ink-2">Nothing here</p>}
                    {grouped[col.status].map((t) => {
                      const due = dueInfo(t, now);
                      const action = NEXT_ACTION[t.status];
                      const elapsed = elapsedLabel(now - new Date(t.createdAt).getTime());
                      const lateTone = due.tone === 'late' ? 'var(--danger)' : due.tone === 'warn' ? 'var(--warning)' : undefined;
                      return (
                        <article
                          key={t.id}
                          className="rounded-xl border bg-surface p-3 shadow-[var(--shadow-card)]"
                          style={{ borderColor: t.priority === 'URGENT' ? 'var(--danger)' : lateTone ?? 'var(--line)' }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-mono text-sm font-bold">{t.ticketNumber}</p>
                              <p className="text-xs text-ink-2">
                                {t.order ? `${orderTypeLabel(t.order.type)} · ${t.order.orderNumber}` : ''}
                                {t.order?.table ? ` · ${t.order.table.name}` : ''}
                                {t.order?.guestCount ? ` · ${t.order.guestCount} guests` : ''}
                              </p>
                            </div>
                            <div className="shrink-0 text-right">
                              <p className="tabular text-sm font-bold" aria-label={`Elapsed ${elapsed}`}>
                                {elapsed}
                              </p>
                              {due.text && (
                                <p className="text-[11px] font-semibold" style={{ color: lateTone ?? 'var(--ink-2)' }}>
                                  {due.text}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <span className={`badge ${ORDER_STATUS_TONE[t.priority] ?? 'badge-neutral'}`}>{t.priority === 'NORMAL' ? 'Normal' : label(t.priority)}</span>
                            {t.station && <span className="badge badge-neutral">{t.station.name}</span>}
                            {t.order?.source === 'GUEST_QR' && <span className="badge badge-gold">Guest QR</span>}
                          </div>

                          {(t.notes || t.order?.notes) && (
                            <p className="mt-2 rounded-lg px-2.5 py-1.5 text-xs" style={{ background: 'color-mix(in srgb, var(--warning) 12%, transparent)' }}>
                              Note: {t.order?.notes || t.notes}
                            </p>
                          )}

                          <ul className="mt-2 divide-y divide-[var(--line)] border-y border-line">
                            {t.items.map((it) => (
                              <li key={it.id} className="py-1.5 text-sm">
                                <span className="tabular mr-1.5 font-bold">{it.quantity}×</span>
                                <span className="font-medium">{it.nameSnapshot}</span>
                                {it.modifiersText && <span className="block pl-6 text-xs text-ink-2">{it.modifiersText}</span>}
                                {it.specialInstructions && <span className="block pl-6 text-xs italic text-ink-2">“{it.specialInstructions}”</span>}
                              </li>
                            ))}
                          </ul>

                          {canUpdate && (
                            <div className="mt-2.5 flex items-center gap-2">
                              <select
                                aria-label={`Priority for ticket ${t.ticketNumber}`}
                                className="input !w-auto !py-1.5 !text-xs"
                                value={t.priority}
                                disabled={busyId === t.id}
                                onChange={(e) => setPriority(t, e.target.value as 'NORMAL' | 'HIGH' | 'URGENT')}
                              >
                                <option value="NORMAL">Normal</option>
                                <option value="HIGH">High</option>
                                <option value="URGENT">Urgent</option>
                              </select>
                              {action && (
                                <button type="button" className={`btn btn-sm ml-auto ${action.cls}`} disabled={busyId === t.id} onClick={() => changeStatus(t, action.to)}>
                                  {busyId === t.id ? 'Saving…' : action.text}
                                </button>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}

          {me && !canUpdate && (
            <p className="mt-4 text-center text-xs text-ink-2">Your role can view the kitchen display but not update tickets.</p>
          )}
        </>
      )}
    </div>
  );
}
