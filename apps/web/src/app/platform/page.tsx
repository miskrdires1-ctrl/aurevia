'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMinor } from '@/lib/format';
import type { Paginated, PlatformOverview, PlatformTenantRow } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { ThemeToggle } from '@/components/ThemeToggle';
import { EmptyState, ErrorState, Field, PageHeader, SkeletonRows, Spinner, StatusBadge } from '@/components/ui';

const PAGE_SIZE = 15;
type TenantStatus = PlatformTenantRow['status'];

const STATUS_FILTERS: Array<{ value: '' | TenantStatus; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'ARCHIVED', label: 'Archived' },
];

export default function PlatformPage() {
  const router = useRouter();
  const { me, loading, reload, logout } = useAuth();

  useEffect(() => {
    if (loading) return;
    if (!me) router.replace('/login');
    else if (!me.user.isPlatformAdmin) router.replace('/app');
  }, [loading, me, router]);

  if (loading || !me?.user.isPlatformAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner size={26} className="text-gold" />
        <span className="sr-only">Loading platform console…</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/branding/emblem-transparent.png" alt="" width={32} height={32} className="rounded-lg" />
            <div className="leading-tight">
              <p className="font-[family-name:var(--font-display)] text-sm font-extrabold tracking-[0.24em]">AUREVIA</p>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-gold">Platform console</p>
            </div>
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            <ThemeToggle />
            <span className="hidden text-sm text-ink-2 md:inline">{me.user.email}</span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={async () => {
                await logout();
                router.replace('/login');
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1240px] px-4 py-7 sm:px-6">
        <Console />
      </main>
    </div>
  );
}

function Console() {
  const reloadSession = useAuth().reload;
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [tenants, setTenants] = useState<Paginated<PlatformTenantRow> | null>(null);
  const [tenantsLoading, setTenantsLoading] = useState(true);
  const [tenantsError, setTenantsError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'' | TenantStatus>('');
  const [page, setPage] = useState(1);

  const [target, setTarget] = useState<{ tenant: PlatformTenantRow; next: TenantStatus } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadOverview = useCallback(() => {
    setOverviewError(null);
    api<PlatformOverview>('/platform/overview')
      .then(setOverview)
      .catch((err) => setOverviewError(err instanceof ApiError ? err.message : 'Unable to load platform overview'));
  }, []);

  const loadTenants = useCallback(() => {
    setTenantsLoading(true);
    setTenantsError(null);
    api<Paginated<PlatformTenantRow>>('/platform/tenants', {
      query: { page, pageSize: PAGE_SIZE, search: search || undefined, status: status || undefined },
    })
      .then(setTenants)
      .catch((err) => setTenantsError(err instanceof ApiError ? err.message : 'Unable to load businesses'))
      .finally(() => setTenantsLoading(false));
  }, [page, search, status]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshKey]);

  useEffect(() => {
    loadTenants();
  }, [loadTenants, refreshKey]);

  const totalPages = tenants ? Math.max(1, Math.ceil(tenants.total / tenants.pageSize)) : 1;

  const confirmAction = async () => {
    if (!target) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await api(`/platform/tenants/${target.tenant.id}/status`, { method: 'PATCH', body: { status: target.next } });
      setTarget(null);
      setRefreshKey((k) => k + 1);
      void reloadSession();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to update the business status');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="Platform overview" subtitle="Every business on AUREVIA, their subscriptions and platform revenue." actions={<button type="button" className="btn btn-outline btn-sm" onClick={() => setRefreshKey((k) => k + 1)}>Refresh</button>} />

      {overviewError ? (
        <div className="card mb-6">
          <ErrorState message={overviewError} onRetry={loadOverview} />
        </div>
      ) : !overview ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card p-5">
              <div className="skeleton mb-3 h-3 w-24" />
              <div className="skeleton h-8 w-20" />
            </div>
          ))}
        </div>
      ) : (
        <div className="mb-6 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Businesses" value={overview.tenants.total} sub={Object.entries(overview.tenants.byStatus).filter(([, n]) => n > 0).map(([s, n]) => `${n} ${s.toLowerCase()}`).join(' · ') || 'None yet'} />
            <Stat label="Active subscriptions" value={overview.activeSubscriptions} sub={Object.entries(overview.subscriptions.byStatus).filter(([, n]) => n > 0).map(([s, n]) => `${n} ${s.replace(/_/g, ' ').toLowerCase()}`).join(' · ') || 'None yet'} />
            <Stat label="Monthly recurring revenue" value={formatMinor(overview.mrrMinor, overview.currency)} sub="Active paid subscriptions only; trials excluded" />
            <Stat label="People & locations" value={overview.users} suffix={`users · ${overview.branches} branches`} sub="Across all businesses" />
          </div>
          <div className="card p-5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-ink-2">Subscriptions by plan</h2>
            {overview.subscriptions.byPlan.length === 0 ? (
              <p className="mt-3 text-sm text-ink-2">No subscriptions yet.</p>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {overview.subscriptions.byPlan.map((p) => (
                  <div key={p.planCode} className="rounded-xl border border-line bg-surface-2 px-4 py-3">
                    <p className="text-xs font-semibold uppercase tracking-wider text-ink-2">{p.planName}</p>
                    <p className="mt-1 text-2xl font-extrabold tabular">{p.count}</p>
                    <p className="font-mono text-[11px] text-ink-2">{p.planCode}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
          <Field label="Search" htmlFor="p-search" className="min-w-[220px] flex-1">
            <input id="p-search" className="input" placeholder="Business name or slug" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </Field>
          <Field label="Status" htmlFor="p-status">
            <select
              id="p-status"
              className="input"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as '' | TenantStatus);
                setPage(1);
              }}
            >
              {STATUS_FILTERS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {tenantsLoading && !tenants ? (
          <SkeletonRows rows={7} />
        ) : tenantsError ? (
          <ErrorState message={tenantsError} onRetry={loadTenants} />
        ) : !tenants || tenants.rows.length === 0 ? (
          <EmptyState title="No businesses found" description={search || status ? 'No businesses match the current search and status filter.' : 'Businesses that register on AUREVIA will appear here.'} />
        ) : (
          <>
            <div className={`table-wrap ${tenantsLoading ? 'opacity-60' : ''}`}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th className="hidden sm:table-cell">Status</th>
                    <th>Plan</th>
                    <th className="hidden md:table-cell">Subscription</th>
                    <th className="hidden lg:table-cell">Size</th>
                    <th className="hidden xl:table-cell">Joined</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {tenants.rows.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <p className="font-semibold">{t.name}</p>
                        <p className="font-mono text-[11px] text-ink-2">{t.slug}</p>
                      </td>
                      <td className="hidden sm:table-cell">
                        <StatusBadge status={t.status} />
                      </td>
                      <td>
                        {t.subscription ? (
                          <>
                            <span className="font-medium">{t.subscription.planName}</span>
                            <span className="block font-mono text-[11px] text-ink-2">{t.subscription.planCode}</span>
                          </>
                        ) : (
                          <span className="text-ink-2">—</span>
                        )}
                      </td>
                      <td className="hidden md:table-cell">
                        {t.subscription ? (
                          <>
                            <StatusBadge status={t.subscription.status} />
                            {(t.subscription.status === 'TRIALING' ? t.subscription.trialEndsAt : t.subscription.currentPeriodEnd) && (
                              <span className="block text-xs text-ink-2">
                                {t.subscription.status === 'TRIALING' ? 'Trial ends ' : 'Renews '}
                                {formatDate(t.subscription.status === 'TRIALING' ? t.subscription.trialEndsAt : t.subscription.currentPeriodEnd)}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-ink-2">—</span>
                        )}
                      </td>
                      <td className="hidden whitespace-nowrap text-ink-2 tabular lg:table-cell">
                        {t.users} users · {t.branches} branches
                      </td>
                      <td className="hidden whitespace-nowrap text-ink-2 xl:table-cell">{formatDate(t.createdAt)}</td>
                      <td>
                        <div className="flex justify-end gap-1">
                          {t.status === 'ACTIVE' && (
                            <button type="button" className="btn btn-sm btn-outline" style={{ color: 'var(--danger)' }} onClick={() => { setActionError(null); setTarget({ tenant: t, next: 'SUSPENDED' }); }}>
                              Suspend
                            </button>
                          )}
                          {t.status === 'SUSPENDED' && (
                            <button type="button" className="btn btn-sm btn-gold" onClick={() => { setActionError(null); setTarget({ tenant: t, next: 'ACTIVE' }); }}>
                              Reactivate
                            </button>
                          )}
                          {t.status !== 'ARCHIVED' && (
                            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setActionError(null); setTarget({ tenant: t, next: 'ARCHIVED' }); }}>
                              Archive
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
              <span className="text-ink-2 tabular">
                {tenants.total === 0 ? '0' : `${(tenants.page - 1) * tenants.pageSize + 1}–${Math.min(tenants.page * tenants.pageSize, tenants.total)}`} of {tenants.total} businesses
              </span>
              <div className="flex items-center gap-2">
                <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1 || tenantsLoading} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </button>
                <span className="tabular text-ink-2">
                  Page {page} of {totalPages}
                </span>
                <button type="button" className="btn btn-outline btn-sm" disabled={page >= totalPages || tenantsLoading} onClick={() => setPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      <Modal
        open={!!target}
        onClose={() => !actionBusy && setTarget(null)}
        title={target ? `${target.next === 'ACTIVE' ? 'Reactivate' : target.next === 'SUSPENDED' ? 'Suspend' : 'Archive'} ${target.tenant.name}?` : ''}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setTarget(null)} disabled={actionBusy}>
              Cancel
            </button>
            <button
              type="button"
              className={`btn ${target?.next === 'ACTIVE' ? 'btn-gold' : target?.next === 'SUSPENDED' ? 'btn-danger' : 'btn-dark'}`}
              onClick={confirmAction}
              disabled={actionBusy}
            >
              {actionBusy && <Spinner size={15} />}
              {target?.next === 'ACTIVE' ? 'Reactivate business' : target?.next === 'SUSPENDED' ? 'Suspend business' : 'Archive business'}
            </button>
          </>
        }
      >
        {actionError && (
          <div role="alert" className="mb-4 rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
            {actionError}
          </div>
        )}
        <ActionExplanation next={target?.next} />
      </Modal>
    </div>
  );
}

function ActionExplanation({ next }: { next?: TenantStatus }) {
  if (next === 'SUSPENDED') {
    return (
      <div className="space-y-2 text-sm">
        <p>Suspending blocks every session of this business immediately:</p>
        <ul className="list-disc space-y-1 pl-5 text-ink-2">
          <li>Existing access and refresh tokens stop working at once.</li>
          <li>Staff cannot sign in until the business is reactivated.</li>
          <li>No data is deleted — everything is restored on reactivation.</li>
        </ul>
      </div>
    );
  }
  if (next === 'ARCHIVED') {
    return (
      <div className="space-y-2 text-sm">
        <p>Archiving marks this business as permanently closed on the platform.</p>
        <ul className="list-disc space-y-1 pl-5 text-ink-2">
          <li>Staff sessions are revoked and sign-in is blocked.</li>
          <li>Records are retained for audit and accounting obligations.</li>
          <li>It can be reactivated later if the business returns.</li>
        </ul>
      </div>
    );
  }
  return (
    <div className="space-y-2 text-sm">
      <p>Reactivating restores sign-in for this business&apos;s staff and resumes its subscription according to its billing status.</p>
    </div>
  );
}

function Stat({ label, value, sub, suffix }: { label: string; value: number | string; sub?: string; suffix?: string }) {
  const display = useMemo(() => (typeof value === 'number' ? value.toLocaleString('en-US') : value), [value]);
  return (
    <div className="card p-5">
      <p className="text-xs font-semibold uppercase tracking-wider text-ink-2">{label}</p>
      <p className="mt-2 truncate text-2xl font-extrabold tabular" title={display}>
        {display}
        {suffix && <span className="ml-1.5 text-sm font-medium text-ink-2">{suffix}</span>}
      </p>
      {sub && <p className="mt-1 text-xs text-ink-2">{sub}</p>}
    </div>
  );
}
