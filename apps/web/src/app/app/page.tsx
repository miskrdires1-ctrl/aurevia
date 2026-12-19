'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { bpsToPercent, daysUntil, formatDate, humanizeAction } from '@/lib/format';
import { featureLabel } from '@/lib/features';
import type { AuditLogRow, Paginated, TenantSettings } from '@/lib/types';
import { PageHeader, ErrorState, SkeletonRows, StatusBadge, EmptyState } from '@/components/ui';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function OverviewPage() {
  const { me, hasPermission } = useAuth();
  const [tenant, setTenant] = useState<TenantSettings | null>(null);
  const [activity, setActivity] = useState<AuditLogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activityError, setActivityError] = useState<string | null>(null);
  const canReadSettings = hasPermission('settings:read');
  const canReadAudit = hasPermission('audit:read');

  const load = useCallback(() => {
    setError(null);
    setActivityError(null);
    if (canReadSettings) {
      api<TenantSettings>('/tenants/current')
        .then(setTenant)
        .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load business settings'));
    }
    if (canReadAudit) {
      api<Paginated<AuditLogRow>>('/audit-logs', { query: { page: 1, pageSize: 6 } })
        .then((res) => setActivity(res.rows))
        .catch((err) => setActivityError(err instanceof ApiError ? err.message : 'Unable to load recent activity'));
    }
  }, [canReadSettings, canReadAudit]);

  useEffect(() => {
    load();
  }, [load]);

  if (!me?.tenant) return null;

  const subscription = me.subscription;
  const branchCount = tenant?.counts.branches ?? me.branches.length;
  const userCount = tenant?.counts.users ?? null;
  const trialDays = daysUntil(subscription?.trialEndsAt ?? subscription?.currentPeriodEnd);
  const enabledFeatures = Object.entries(subscription?.features ?? {})
    .filter(([, v]) => v === true)
    .map(([k]) => k);

  const profileComplete = Boolean(me.tenant.phone && me.tenant.email && me.tenant.address);

  const checklist = [
    { label: 'Business profile completed (phone, email, address)', done: profileComplete, href: canReadSettings ? '/app/settings' : null },
    { label: 'At least one active branch configured', done: branchCount >= 1, href: hasPermission('branches:read') ? '/app/branches' : null },
    { label: 'Invite your team', done: (userCount ?? 1) > 1, href: hasPermission('users:read') ? '/app/team' : null },
  ];

  return (
    <div>
      <PageHeader
        title={`${greeting()}, ${me.user.firstName}`}
        subtitle={`Here is what is happening at ${me.tenant.name}.`}
      />

      {error && (
        <div className="card mb-6">
          <ErrorState message={error} onRetry={load} />
        </div>
      )}

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-2">Subscription</p>
          {subscription ? (
            <>
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="font-[family-name:var(--font-display)] text-2xl font-extrabold">{subscription.planName}</p>
                <StatusBadge status={subscription.status} />
              </div>
              <p className="mt-2 text-xs text-ink-2">
                {subscription.status === 'TRIALING' && trialDays !== null
                  ? trialDays > 0
                    ? `Trial ends in ${trialDays} day${trialDays === 1 ? '' : 's'} (${formatDate(subscription.trialEndsAt)})`
                    : 'Trial ends today'
                  : subscription.currentPeriodEnd
                    ? `Current period ends ${formatDate(subscription.currentPeriodEnd)}`
                    : 'Active subscription'}
              </p>
            </>
          ) : (
            <p className="mt-3 text-sm text-ink-2">No subscription on file</p>
          )}
        </div>

        <div className="card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-2">Branches</p>
          <p className="mt-2 font-[family-name:var(--font-display)] text-2xl font-extrabold tabular">
            {branchCount}
            {subscription?.maxBranches != null && <span className="text-base font-semibold text-ink-2"> / {subscription.maxBranches}</span>}
          </p>
          <p className="mt-2 text-xs text-ink-2">{subscription?.maxBranches == null ? 'Unlimited branches on your plan' : 'Branches allowed on your plan'}</p>
        </div>

        <div className="card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-2">Team members</p>
          <p className="mt-2 font-[family-name:var(--font-display)] text-2xl font-extrabold tabular">
            {userCount === null ? '—' : userCount}
            {subscription?.maxUsers != null && <span className="text-base font-semibold text-ink-2"> / {subscription.maxUsers}</span>}
          </p>
          <p className="mt-2 text-xs text-ink-2">{subscription?.maxUsers == null ? 'Unlimited users on your plan' : 'Users allowed on your plan'}</p>
        </div>

        <div className="card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-2">Tax &amp; service</p>
          <p className="mt-2 font-[family-name:var(--font-display)] text-2xl font-extrabold tabular">{bpsToPercent(me.tenant.taxRateBps)}%</p>
          <p className="mt-2 text-xs text-ink-2">VAT · Service charge {bpsToPercent(me.tenant.serviceChargeBps)}%</p>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        {/* Recent activity */}
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <div>
              <h2 className="text-base font-bold">Recent activity</h2>
              <p className="text-xs text-ink-2">Latest entries from the immutable audit trail</p>
            </div>
            {canReadAudit && (
              <Link href="/app/audit" className="btn btn-outline btn-sm">
                View all
              </Link>
            )}
          </div>
          {!canReadAudit ? (
            <EmptyState title="Audit log not available" description="Your role does not include permission to view audit records." />
          ) : activityError ? (
            <ErrorState message={activityError} onRetry={load} />
          ) : !activity ? (
            <SkeletonRows rows={5} />
          ) : activity.length === 0 ? (
            <EmptyState title="No activity yet" description="Actions such as sign-ins, user changes and settings updates will appear here." />
          ) : (
            <ul className="divide-y divide-line">
              {activity.map((row) => (
                <li key={row.id} className="flex items-start gap-3 px-5 py-3.5">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--gold)]" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{humanizeAction(row.action)}</p>
                    <p className="truncate text-xs text-ink-2">
                      {row.entityType ? `${row.entityType}` : 'System'}
                      {row.entityId ? ` · ${row.entityId.slice(0, 8)}…` : ''}
                      {row.ipAddress ? ` · ${row.ipAddress}` : ''}
                    </p>
                  </div>
                  <time className="shrink-0 text-xs tabular text-ink-2" dateTime={row.createdAt}>
                    {formatDate(row.createdAt, true)}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-6">
          {/* Setup checklist */}
          <section className="card p-5">
            <h2 className="text-base font-bold">Get set up</h2>
            <p className="text-xs text-ink-2">Finish these steps to get the most out of AUREVIA</p>
            <ul className="mt-4 space-y-3">
              {checklist.map((item) => (
                <li key={item.label} className="flex items-start gap-3">
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                      item.done ? 'bg-[var(--success)] text-white' : 'border border-line text-transparent'
                    }`}
                    aria-hidden
                  >
                    ✓
                  </span>
                  <span className={`flex-1 text-sm ${item.done ? 'text-ink-2 line-through decoration-line' : 'font-medium'}`}>{item.label}</span>
                  {!item.done && item.href && (
                    <Link href={item.href} className="link text-xs">
                      Open
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {/* Plan features */}
          <section className="card p-5">
            <h2 className="text-base font-bold">Included in {subscription?.planName ?? 'your plan'}</h2>
            {enabledFeatures.length === 0 ? (
              <p className="mt-3 text-sm text-ink-2">No feature flags recorded for this subscription.</p>
            ) : (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {enabledFeatures.map((f) => (
                  <span key={f} className="badge badge-neutral">
                    {featureLabel(f)}
                  </span>
                ))}
              </div>
            )}
            {subscription && subscription.maxRooms !== null && (
              <p className="mt-3 text-xs text-ink-2">Room limit on this plan: {subscription.maxRooms === 0 ? 'not included' : subscription.maxRooms}.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
