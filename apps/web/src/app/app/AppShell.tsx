'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth, useRequireAuth } from '@/lib/auth';
import { BranchProvider, useBranch } from '@/lib/branch';
import { ThemeToggle } from '@/components/ThemeToggle';
import { BrandMark } from '@/components/Logo';
import { Spinner, StatusBadge } from '@/components/ui';
import { daysUntil, initials } from '@/lib/format';

interface NavItem {
  href: string;
  label: string;
  icon: string;
  anyPermission?: string[];
  feature?: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const ICONS: Record<string, string> = {
  overview: 'M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z',
  orders: 'M6 2h12a2 2 0 0 1 2 2v18l-3-2-3 2-3-2-3 2-3-2V4a2 2 0 0 1 2-2zM8 7h8M8 11h8M8 15h5',
  kitchen: 'M12 22c4 0 7-3 7-7 0-3-2-5-4-7-1 2-2 2-3 1 0-2-1-4-3-6 0 4-4 6-4 12 0 4 3 7 7 7z',
  tables: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  menu: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 19.5A2.5 2.5 0 0 0 6.5 22H20V2H6.5A2.5 2.5 0 0 0 4 4.5v15z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0',
  branches: 'M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6',
  team: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  audit: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 13h6M9 17h6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.14.5.53.9 1.01 1.1',
  pos: 'M2 5h20v14H2zM2 10h20M6 15h4',
  finance: 'M3 21h18M4 10h16M5 10v11M9 10v11M15 10v11M19 10v11M12 3 2 8h20z',
  reports: 'M3 3v18h18M7 16v-5M12 16V8M17 16v-8',
  kpi: 'M12 14l3.5-3.5M20.5 15a9 9 0 1 0-17 0M12 21h.01',
};

/**
 * Roles that work in the web console. Everyone else (waiters, kitchen staff, cashiers,
 * receptionists, housekeeping, maintenance) uses the AUREVIA mobile app.
 */
const WEB_CONSOLE_ROLES = new Set(['BUSINESS_OWNER', 'GENERAL_MANAGER', 'HOTEL_MANAGER', 'RESTAURANT_MANAGER', 'ACCOUNTANT', 'INVENTORY_MANAGER']);

const NAV_GROUPS: NavGroup[] = [
  { label: 'Workspace', items: [{ href: '/app', label: 'Overview', icon: 'overview' }] },
  {
    label: 'Operations',
    items: [
      { href: '/app/orders', label: 'Orders', icon: 'orders', anyPermission: ['orders:read'] },
      { href: '/app/kitchen', label: 'Kitchen display', icon: 'kitchen', anyPermission: ['kitchen:read'] },
      { href: '/app/tables', label: 'Tables & QR', icon: 'tables', anyPermission: ['tables:read', 'qr:read'] },
      { href: '/app/menu', label: 'Menu', icon: 'menu', anyPermission: ['menu:read'] },
      { href: '/app/service-requests', label: 'Service requests', icon: 'bell', anyPermission: ['orders:read'] },
    ],
  },
  {
    label: 'Finance',
    items: [
      { href: '/app/pos', label: 'POS terminal', icon: 'pos', anyPermission: ['pos:use'] },
      { href: '/app/finance', label: 'Finance', icon: 'finance', anyPermission: ['finance:read', 'payments:read'] },
      { href: '/app/reports', label: 'Reports', icon: 'reports', anyPermission: ['reports:read'] },
      { href: '/app/kpi', label: 'KPIs', icon: 'kpi', anyPermission: ['reports:read', 'analytics:read'] },
    ],
  },
  {
    label: 'Administration',
    items: [
      { href: '/app/branches', label: 'Branches', icon: 'branches', anyPermission: ['branches:read'] },
      { href: '/app/team', label: 'Team & roles', icon: 'team', anyPermission: ['users:read', 'roles:read'] },
      { href: '/app/audit', label: 'Audit log', icon: 'audit', anyPermission: ['audit:read'] },
      { href: '/app/settings', label: 'Business settings', icon: 'settings', anyPermission: ['settings:read'] },
    ],
  },
];

function Sidebar({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  const { me, hasPermission } = useAuth();
  const subscription = me?.subscription;

  const groups = useMemo(
    () =>
      NAV_GROUPS.map((g) => ({
        ...g,
        items: g.items.filter((item) => {
          if (item.anyPermission && !hasPermission(...item.anyPermission)) {
            // "any of" semantics for navigation visibility
            if (!me) return false;
            if (!me.user.isPlatformAdmin && !item.anyPermission.some((p) => me.permissions.includes(p))) return false;
          }
          return true;
        }),
      })).filter((g) => g.items.length > 0),
    [hasPermission, me],
  );

  const trialDays = daysUntil(subscription?.trialEndsAt ?? subscription?.currentPeriodEnd);

  return (
    <div className="flex h-full flex-col bg-[#171615] text-[#f8f7f3]">
      <div className="flex h-16 items-center px-5">
        <Link href="/app" onClick={onNavigate} aria-label="AUREVIA dashboard">
          <BrandMark dark size={30} />
        </Link>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label="Dashboard navigation">
        {groups.map((group) => (
          <div key={group.label} className="mb-5">
            <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#77736c]">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = item.href === '/app' ? pathname === '/app' : pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                        active ? 'bg-[#292724] text-[#e9c77d]' : 'text-[#b7b2a8] hover:bg-[#22201e] hover:text-[#f8f7f3]'
                      }`}
                    >
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d={ICONS[item.icon] ?? ICONS.overview} />
                      </svg>
                      <span className="flex-1">{item.label}</span>
                      {active && <span className="h-1.5 w-1.5 rounded-full bg-[#d6ad59]" aria-hidden />}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {me?.tenant && subscription && (
        <div className="m-3 rounded-xl border border-[#2c2a26] bg-[#1d1c1a] p-4">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#77736c]">Subscription</p>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-[#f8f7f3]">{subscription.planName}</span>
            <span className="rounded-full bg-[#292724] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#e9c77d]">{subscription.status.replace('_', ' ')}</span>
          </div>
          {subscription.status === 'TRIALING' && trialDays !== null && (
            <p className="mt-2 text-xs text-[#b7b2a8]">
              {trialDays > 0 ? `${trialDays} day${trialDays === 1 ? '' : 's'} left in your trial` : 'Your trial ends today'}
            </p>
          )}
          {subscription.status === 'ACTIVE' && subscription.currentPeriodEnd && (
            <p className="mt-2 text-xs text-[#b7b2a8]">Renews {new Date(subscription.currentPeriodEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
          )}
        </div>
      )}
    </div>
  );
}

function Topbar({ onOpenMenu, pathname }: { onOpenMenu: () => void; pathname: string }) {
  const { me, logout } = useAuth();
  const { branches, branchId, setBranchId } = useBranch();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  if (!me) return null;
  const tenant = me.tenant;

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur-md sm:px-6">
      <button type="button" className="btn btn-ghost -ml-2 px-2 lg:hidden" onClick={onOpenMenu} aria-label="Open navigation menu">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>

      <div className="hidden min-w-0 items-center gap-2 text-sm text-ink-2 md:flex">
        <span className="truncate font-medium text-ink">{tenant?.name ?? 'Platform console'}</span>
      </div>

      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        {branches.length > 0 && (
          <label className="hidden items-center gap-2 sm:flex">
            <span className="sr-only">Active branch</span>
            <select
              className="input !w-auto !py-1.5 !text-xs font-medium"
              value={branchId ?? ''}
              onChange={(e) => setBranchId(e.target.value || null)}
              aria-label="Active branch"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} · {b.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <span className="hidden text-xs text-ink-2 xl:inline">
          {new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
        </span>

        <ThemeToggle />

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-2 rounded-full border border-line py-1 pl-1 pr-2 transition hover:border-[var(--gold)]"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#171615] text-[11px] font-bold text-[#e9c77d]">
              {initials(me.user.firstName, me.user.lastName)}
            </span>
            <span className="hidden max-w-[120px] truncate text-sm font-medium sm:inline">{me.user.firstName}</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {menuOpen && (
            <div role="menu" className="animate-fade-up absolute right-0 top-11 w-64 rounded-xl border border-line bg-surface p-2 shadow-[var(--shadow-pop)]">
              <div className="border-b border-line px-3 py-2.5">
                <p className="truncate text-sm font-bold">
                  {me.user.firstName} {me.user.lastName}
                </p>
                <p className="truncate text-xs text-ink-2">{me.user.email}</p>
                <p className="mt-1.5 text-[11px] text-ink-2">{me.roles.join(' · ').replace(/_/g, ' ').toLowerCase() || 'Platform administrator'}</p>
              </div>
              {tenant && (
                <Link href="/app/settings" role="menuitem" className="mt-1 block rounded-lg px-3 py-2 text-sm hover:bg-surface-2" onClick={() => setMenuOpen(false)}>
                  Business settings
                </Link>
              )}
              <button role="menuitem" type="button" onClick={handleLogout} className="mt-0.5 block w-full rounded-lg px-3 py-2 text-left text-sm font-medium" style={{ color: 'var(--danger)' }}>
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { me, loading } = useRequireAuth();
  const { logout } = useAuth();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = usePathname() || '/app';

  if (loading || !me) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-ink-2">
        <Spinner size={26} />
        <p className="text-sm">Preparing your workspace…</p>
      </div>
    );
  }

  const floorOnly = !me.user.isPlatformAdmin && me.roles.length > 0 && !me.roles.some((r) => WEB_CONSOLE_ROLES.has(r));
  if (floorOnly) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg px-6 text-center">
        <BrandMark size={36} />
        <h1 className="text-xl font-extrabold">Use the AUREVIA mobile app</h1>
        <p className="max-w-md text-sm text-ink-2">
          Waiter, kitchen, cashier and front-desk workspaces live in the AUREVIA mobile app. The web console is for the business owner, managers, finance and inventory.
        </p>
        <p className="text-xs text-ink-2">Signed in as {me.user.email}</p>
        <button
          type="button"
          className="btn btn-dark"
          onClick={async () => {
            await logout();
            router.replace('/login');
          }}
        >
          Sign out
        </button>
      </div>
    );
  }

  return (
    <BranchProvider>
      <div className="flex min-h-screen">
        <aside className="hidden w-[248px] shrink-0 lg:block">
          <div className="fixed inset-y-0 left-0 w-[248px]">
            <Sidebar pathname={pathname} />
          </div>
        </aside>

        {drawerOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-black/50" onClick={() => setDrawerOpen(false)} aria-hidden />
            <div className="absolute inset-y-0 left-0 w-[268px] shadow-[var(--shadow-pop)]">
              <Sidebar pathname={pathname} onNavigate={() => setDrawerOpen(false)} />
            </div>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar onOpenMenu={() => setDrawerOpen(true)} pathname={pathname} />
          <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>
        </div>
      </div>
    </BranchProvider>
  );
}
