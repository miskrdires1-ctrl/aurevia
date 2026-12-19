'use client';

import { useState } from 'react';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui';
import { ExpensesTab } from '@/components/finance/ExpensesTab';
import { LedgerTab } from '@/components/finance/LedgerTab';
import { PaymentsTab } from '@/components/finance/PaymentsTab';
import { ProvidersTab } from '@/components/finance/ProvidersTab';
import { RefundsTab } from '@/components/finance/RefundsTab';
import { ShiftsTab } from '@/components/finance/ShiftsTab';

type TabKey = 'payments' | 'refunds' | 'expenses' | 'shifts' | 'ledger' | 'providers';

const TABS: Array<{ key: TabKey; label: string; hint: string; anyPermission: string[] }> = [
  { key: 'payments', label: 'Payments', hint: 'Every payment recorded across cash, bank transfer and provider methods.', anyPermission: ['payments:read'] },
  { key: 'refunds', label: 'Refunds', hint: 'Refund requests, approvals and payouts.', anyPermission: ['finance:read'] },
  { key: 'expenses', label: 'Expenses', hint: 'Operating costs recorded against a branch or the whole business.', anyPermission: ['finance:read'] },
  { key: 'shifts', label: 'Shifts & registers', hint: 'Cash registers and cashier shift reconciliation.', anyPermission: ['finance:read'] },
  { key: 'ledger', label: 'Ledger', hint: 'Append-only record of every financial event.', anyPermission: ['finance:read'] },
  { key: 'providers', label: 'Payment methods', hint: 'Configure cash, bank transfer and provider-backed payment adapters.', anyPermission: ['payments:read'] },
];

export default function FinancePage() {
  const { me, hasPermission } = useAuth();
  const permitted = TABS.filter((t) => t.anyPermission.some((p) => hasPermission(p)));
  const [selected, setSelected] = useState<TabKey | null>(null);
  const active = selected && permitted.some((t) => t.key === selected) ? selected : (permitted[0]?.key ?? null);
  const activeTab = TABS.find((t) => t.key === active);

  if (!me) return null;

  if (permitted.length === 0) {
    return (
      <div>
        <PageHeader title="Finance" />
        <div className="card p-8 text-center">
          <h3 className="text-base font-bold">You don&apos;t have access to finance</h3>
          <p className="mt-1 text-sm text-ink-2">Finance is available to roles with finance or payments permissions, such as cashiers, accountants, managers and business owners.</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Finance"
        subtitle="Payments, refunds, expenses, cashier shifts, the ledger and payment methods. Every figure is calculated by the server in integer minor units."
      />

      <div className="mb-4 flex flex-wrap gap-1.5 border-b border-line pb-3" role="tablist" aria-label="Finance sections">
        {permitted.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`finance-tab-${t.key}`}
            aria-selected={active === t.key}
            aria-controls={`finance-panel-${t.key}`}
            onClick={() => setSelected(t.key)}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
              active === t.key ? 'bg-[var(--brand)] text-[#f8f7f3]' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab && (
        <p className="mb-4 text-xs text-ink-2">{activeTab.hint}</p>
      )}

      {active && (
        <div role="tabpanel" id={`finance-panel-${active}`} aria-labelledby={`finance-tab-${active}`}>
          {active === 'payments' && <PaymentsTab />}
          {active === 'refunds' && <RefundsTab />}
          {active === 'expenses' && <ExpensesTab />}
          {active === 'shifts' && <ShiftsTab />}
          {active === 'ledger' && <LedgerTab />}
          {active === 'providers' && <ProvidersTab />}
        </div>
      )}
    </div>
  );
}
