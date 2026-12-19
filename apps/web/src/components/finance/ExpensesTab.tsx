'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatDate, formatMinor } from '@/lib/format';
import { todayUtc, type ExpenseRow, type ExpenseStatus } from '@/lib/finance';
import { majorToMinor } from '@/lib/restaurant';
import type { Paginated } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, Field, SkeletonRows, Spinner } from '@/components/ui';
import { BranchScopeToggle, FinanceBadge, Pager, formatDay, staffName, type BranchScope } from './shared';

const PAGE_SIZE = 10;

const CATEGORY_SUGGESTIONS = ['Rent', 'Utilities', 'Salaries', 'Supplies', 'Maintenance', 'Marketing', 'Transport', 'Other'];

function RecordExpenseModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { branches, branchId } = useBranch();
  const [expenseBranchId, setExpenseBranchId] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayUtc());
  const [paidFrom, setPaidFrom] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setExpenseBranchId(branchId ?? '');
    setCategory('');
    setDescription('');
    setAmountInput('');
    setExpenseDate(todayUtc());
    setPaidFrom('');
    setError(null);
  }, [open, branchId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (category.trim().length < 2) {
      setError('Enter a category (at least 2 characters)');
      return;
    }
    if (description.trim().length < 2) {
      setError('Enter a description (at least 2 characters)');
      return;
    }
    const amountMinor = majorToMinor(amountInput);
    if (amountMinor === null || amountMinor <= 0) {
      setError('Enter an amount greater than zero');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)) {
      setError('Choose the expense date');
      return;
    }
    if (paidFrom.trim().length > 60) {
      setError('Paid from must be 60 characters or fewer');
      return;
    }
    setSaving(true);
    try {
      await api<ExpenseRow>('/expenses', {
        method: 'POST',
        body: {
          ...(expenseBranchId ? { branchId: expenseBranchId } : {}),
          category: category.trim(),
          description: description.trim(),
          amountMinor,
          expenseDate,
          ...(paidFrom.trim() ? { paidFrom: paidFrom.trim() } : {}),
        },
      });
      toast.success('Expense recorded — it needs approval before it counts in profit');
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to record the expense');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Record expense"
      description="A recorded expense waits for approval by a different user. Approving it posts the debit to the ledger and counts it against profit in reports."
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="record-expense-form" className="btn btn-gold" disabled={saving}>
            {saving ? <Spinner size={16} /> : null}
            {saving ? 'Saving…' : 'Record expense'}
          </button>
        </>
      }
    >
      <form id="record-expense-form" onSubmit={submit} className="space-y-4 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Branch" htmlFor="expense-branch" hint="Choose company-wide for costs not tied to one branch.">
            <select id="expense-branch" className="input" value={expenseBranchId} onChange={(e) => setExpenseBranchId(e.target.value)}>
              <option value="">Company-wide (no branch)</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Category" htmlFor="expense-category">
            <input id="expense-category" className="input" list="expense-category-list" maxLength={60} autoComplete="off" placeholder="e.g. Utilities" value={category} onChange={(e) => setCategory(e.target.value)} />
            <datalist id="expense-category-list">
              {CATEGORY_SUGGESTIONS.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
          <Field label="Description" htmlFor="expense-description" className="sm:col-span-2">
            <input id="expense-description" className="input" maxLength={240} autoComplete="off" placeholder="What was paid for" value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label="Amount" htmlFor="expense-amount">
            <input id="expense-amount" className="input tabular" inputMode="decimal" autoComplete="off" placeholder="0.00" value={amountInput} onChange={(e) => setAmountInput(e.target.value)} />
          </Field>
          <Field label="Expense date" htmlFor="expense-date">
            <input id="expense-date" type="date" className="input" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} />
          </Field>
          <Field label="Paid from (optional)" htmlFor="expense-paid-from" hint="e.g. Cash drawer, Bank account, Telebirr.">
            <input id="expense-paid-from" className="input" maxLength={60} autoComplete="off" value={paidFrom} onChange={(e) => setPaidFrom(e.target.value)} />
          </Field>
        </div>
        {error && (
          <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

export function ExpensesTab() {
  const toast = useToast();
  const { me, hasPermission } = useAuth();
  const { branches, branchId } = useBranch();
  const currency = me?.tenant?.currency ?? 'ETB';
  const canManage = hasPermission('finance:manage');
  const activeBranchName = branches.find((b) => b.id === branchId)?.name ?? '';

  const [scope, setScope] = useState<BranchScope>('active');
  const [status, setStatus] = useState<'' | ExpenseStatus>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<ExpenseRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [voiding, setVoiding] = useState<ExpenseRow | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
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
      if (status) query.status = status;
      if (from) query.from = from;
      if (to) query.to = to;
      api<Paginated<ExpenseRow>>('/expenses', { query })
        .then((res) => {
          if (n === seq.n) setData(res);
        })
        .catch((err) => {
          if (n === seq.n) setError(err instanceof ApiError ? err.message : 'Unable to load expenses');
        })
        .finally(() => {
          if (n === seq.n) setLoading(false);
        });
    },
    [scope, branchId, status, from, to, page, seq],
  );

  useEffect(() => {
    load();
  }, [load]);

  const approve = async (expense: ExpenseRow) => {
    setBusyId(expense.id);
    try {
      await api<ExpenseRow>(`/expenses/${expense.id}/approve`, { method: 'POST' });
      toast.success(`Expense approved — ${formatMinor(expense.amountMinor, expense.currency || currency)} (${expense.category})`);
      load(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to approve the expense');
    } finally {
      setBusyId(null);
    }
  };

  const submitVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voiding) return;
    setVoidError(null);
    setBusyId(voiding.id);
    try {
      await api<ExpenseRow>(`/expenses/${voiding.id}/void`, { method: 'POST', body: voidReason.trim() ? { reason: voidReason.trim() } : {} });
      toast.success('Expense voided — it no longer counts in reports');
      setVoiding(null);
      setVoidReason('');
      load(true);
    } catch (err) {
      setVoidError(err instanceof ApiError ? err.message : 'Unable to void the expense');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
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
          Status
          <select
            className="input !w-auto !py-1.5 !text-xs"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as '' | ExpenseStatus);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            <option value="RECORDED">Recorded — awaiting approval</option>
            <option value="APPROVED">Approved</option>
            <option value="VOID">Void</option>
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
        {canManage && (
          <button type="button" className="btn btn-gold btn-sm ml-auto" onClick={() => setCreateOpen(true)}>
            + Record expense
          </button>
        )}
      </div>

      <div className="card overflow-hidden">
        {loading && !data ? (
          <SkeletonRows rows={6} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => load()} />
        ) : !data || data.total === 0 ? (
          <EmptyState
            title="No expenses found"
            description={
              scope === 'active'
                ? 'Expenses recorded for the selected branch appear here. Company-wide expenses are visible under “All branches”.'
                : 'Record rent, utilities, salaries and other operating costs so reports can calculate net profit.'
            }
            action={
              canManage ? (
                <button type="button" className="btn btn-gold btn-sm" onClick={() => setCreateOpen(true)}>
                  + Record expense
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
                    <th>Date</th>
                    <th>Category</th>
                    <th className="hidden sm:table-cell">Description</th>
                    <th className="hidden md:table-cell">Branch</th>
                    <th>Status</th>
                    <th className="text-right">Amount</th>
                    <th className="hidden lg:table-cell">Recorded by</th>
                    {canManage && <th className="text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className={loading ? 'opacity-60' : ''}>
                  {data.rows.map((e) => {
                    const isOwn = e.createdBy?.id === me?.user.id;
                    return (
                      <tr key={e.id} className={e.status === 'VOID' ? 'opacity-60' : ''}>
                        <td className="whitespace-nowrap tabular">{formatDay(e.expenseDate)}</td>
                        <td className="font-medium">{e.category}</td>
                        <td className="hidden max-w-[260px] sm:table-cell">
                          <span className="block truncate" title={e.description}>
                            {e.description}
                          </span>
                          {e.paidFrom && <span className="block text-xs text-ink-2">Paid from {e.paidFrom}</span>}
                          {e.status === 'VOID' && e.voidReason && <span className="block text-xs text-ink-2">Void reason: {e.voidReason}</span>}
                        </td>
                        <td className="hidden md:table-cell">{e.branch ? e.branch.name : <span className="text-ink-2">Company-wide</span>}</td>
                        <td>
                          <FinanceBadge status={e.status} />
                        </td>
                        <td className={`tabular text-right font-semibold ${e.status === 'VOID' ? 'line-through' : ''}`}>{formatMinor(e.amountMinor, e.currency || currency)}</td>
                        <td className="hidden lg:table-cell">
                          {staffName(e.createdBy)}
                          <span className="block text-[11px] text-ink-2">{formatDate(e.createdAt, true)}</span>
                        </td>
                        {canManage && (
                          <td className="text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {e.status === 'RECORDED' && !isOwn && (
                                <button type="button" className="btn btn-gold btn-sm" disabled={busyId === e.id} onClick={() => approve(e)}>
                                  {busyId === e.id ? <Spinner size={14} /> : null}
                                  Approve
                                </button>
                              )}
                              {e.status === 'RECORDED' && isOwn && <span className="text-[11px] text-ink-2">Needs another approver</span>}
                              {e.status !== 'VOID' && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  style={{ color: 'var(--danger)' }}
                                  disabled={busyId === e.id}
                                  onClick={() => {
                                    setVoiding(e);
                                    setVoidReason('');
                                    setVoidError(null);
                                  }}
                                >
                                  Void
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} loading={loading} onPage={setPage} />
          </>
        )}
      </div>

      <RecordExpenseModal open={createOpen} onClose={() => setCreateOpen(false)} onDone={() => load(true)} />

      <Modal
        open={voiding !== null}
        onClose={() => setVoiding(null)}
        title="Void expense"
        description={voiding ? `${voiding.category} · ${formatMinor(voiding.amountMinor, voiding.currency || currency)} · ${formatDay(voiding.expenseDate)}` : undefined}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setVoiding(null)} disabled={busyId !== null}>
              Cancel
            </button>
            <button type="submit" form="void-expense-form" className="btn btn-danger" disabled={busyId !== null}>
              {busyId !== null ? <Spinner size={16} /> : null}
              Void expense
            </button>
          </>
        }
      >
        <form id="void-expense-form" onSubmit={submitVoid} className="space-y-4 text-sm">
          <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
            Voiding keeps the expense in the ledger and audit trail but removes it from expense totals and profit. This cannot be undone.
          </p>
          <Field label="Reason (optional)" htmlFor="void-expense-reason">
            <input id="void-expense-reason" className="input" maxLength={240} autoComplete="off" placeholder="e.g. Duplicate entry" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
          </Field>
          {voidError && (
            <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
              {voidError}
            </p>
          )}
        </form>
      </Modal>
    </div>
  );
}
