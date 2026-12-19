'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatDate, formatMinor } from '@/lib/format';
import { varianceTone, type RegisterRow, type ShiftDetail, type ShiftRow } from '@/lib/finance';
import type { Paginated } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, Field, SkeletonRows, Spinner } from '@/components/ui';
import { BranchScopeToggle, FinanceBadge, Pager, type BranchScope } from './shared';

const PAGE_SIZE = 10;

// ── New register ─────────────────────────────────────────────────────────────

function NewRegisterModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { branches, branchId } = useBranch();
  const [registerBranchId, setRegisterBranchId] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRegisterBranchId(branchId ?? '');
    setName('');
    setCode('');
    setError(null);
  }, [open, branchId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!registerBranchId) {
      setError('Choose a branch for this register');
      return;
    }
    if (name.trim().length < 2) {
      setError('Enter a register name (at least 2 characters)');
      return;
    }
    if (!/^[A-Z0-9_-]{1,20}$/.test(code.trim())) {
      setError('Code must be 1–20 characters of A–Z, 0–9, underscore or dash');
      return;
    }
    setSaving(true);
    try {
      const created = await api<RegisterRow>('/pos/registers', {
        method: 'POST',
        body: { branchId: registerBranchId, name: name.trim(), code: code.trim() },
      });
      toast.success(`Cash register “${created.name}” created`);
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create the register');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New cash register"
      description="A register is a till or POS station. Cashiers open shifts on registers."
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="new-register-form" className="btn btn-gold" disabled={saving}>
            {saving ? <Spinner size={16} /> : null}
            {saving ? 'Creating…' : 'Create register'}
          </button>
        </>
      }
    >
      <form id="new-register-form" onSubmit={submit} className="space-y-4 text-sm">
        <Field label="Branch" htmlFor="register-branch">
          <select id="register-branch" className="input" value={registerBranchId} onChange={(e) => setRegisterBranchId(e.target.value)}>
            <option value="">Choose a branch…</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="register-name">
            <input id="register-name" className="input" maxLength={80} autoComplete="off" placeholder="e.g. Front counter" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Code" htmlFor="register-code" hint="Short unique code, e.g. POS-1.">
            <input
              id="register-code"
              className="input font-mono uppercase"
              maxLength={20}
              autoComplete="off"
              placeholder="POS-1"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
            />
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

// ── Shift detail ─────────────────────────────────────────────────────────────

function ShiftDetailModal({ shiftId, currency, onClose }: { shiftId: string | null; currency: string; onClose: () => void }) {
  const [detail, setDetail] = useState<ShiftDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!shiftId) return;
    setLoading(true);
    setError(null);
    api<ShiftDetail>(`/pos/shifts/${shiftId}`)
      .then(setDetail)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load the shift'))
      .finally(() => setLoading(false));
  }, [shiftId]);

  useEffect(() => {
    if (!shiftId) return;
    setDetail(null);
    load();
  }, [shiftId, load]);

  return (
    <Modal
      open={shiftId !== null}
      onClose={onClose}
      wide
      title="Shift reconciliation"
      description={detail ? `${detail.registerName} (${detail.registerCode}) · ${detail.branchName} · cashier ${detail.cashierName}` : undefined}
      footer={
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Close
        </button>
      }
    >
      {loading && !detail ? (
        <SkeletonRows rows={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !detail ? null : (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-ink-2">
              Opened {formatDate(detail.openedAt, true)}
              {detail.closedAt ? ` · closed ${formatDate(detail.closedAt, true)}` : ''}
            </div>
            <FinanceBadge status={detail.status} />
          </div>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-line bg-surface-2 p-3">
              <dt className="label !mb-0">Opening float</dt>
              <dd className="tabular font-bold">{formatMinor(detail.openingFloatMinor, currency)}</dd>
            </div>
            <div className="rounded-xl border border-line bg-surface-2 p-3">
              <dt className="label !mb-0">Expected cash</dt>
              <dd className="tabular font-bold">{formatMinor(detail.expectedCashMinor, currency)}</dd>
            </div>
            <div className="rounded-xl border border-line bg-surface-2 p-3">
              <dt className="label !mb-0">Counted cash</dt>
              <dd className="tabular font-bold">{detail.countedCashMinor === null ? '—' : formatMinor(detail.countedCashMinor, currency)}</dd>
            </div>
            <div className="rounded-xl border border-line bg-surface-2 p-3">
              <dt className="label !mb-0">Cash variance</dt>
              <dd className={`tabular font-bold ${varianceTone(detail.varianceMinor)}`}>{detail.varianceMinor === null ? '—' : formatMinor(detail.varianceMinor, currency)}</dd>
            </div>
          </dl>

          <div>
            <h3 className="mb-2 font-bold">Tender breakdown</h3>
            <div className="table-wrap rounded-xl border border-line">
              <table className="table">
                <thead>
                  <tr>
                    <th>Method</th>
                    <th className="text-right">Opening</th>
                    <th className="text-right">Payments</th>
                    <th className="text-right">Refunds</th>
                    <th className="text-right">Expected</th>
                    <th className="text-right">Counted</th>
                    <th className="text-right">Variance</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.methods.map((m) => (
                    <tr key={m.methodKind}>
                      <td className="font-medium">
                        {m.label}
                        <span className="block text-[11px] text-ink-2">
                          {m.paymentsCount} payment{m.paymentsCount === 1 ? '' : 's'} · {m.refundsCount} refund{m.refundsCount === 1 ? '' : 's'}
                        </span>
                      </td>
                      <td className="tabular text-right">{formatMinor(m.openingFloatMinor, currency)}</td>
                      <td className="tabular text-right">{formatMinor(m.paymentsMinor, currency)}</td>
                      <td className="tabular text-right">{formatMinor(m.refundsMinor, currency)}</td>
                      <td className="tabular text-right font-semibold">{formatMinor(m.expectedMinor, currency)}</td>
                      <td className="tabular text-right">{m.countedMinor === null ? '—' : formatMinor(m.countedMinor, currency)}</td>
                      <td className={`tabular text-right font-semibold ${varianceTone(m.varianceMinor)}`}>{m.varianceMinor === null ? '—' : formatMinor(m.varianceMinor, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {detail.reconciliationRecords.length > 0 && (
            <div>
              <h3 className="mb-2 font-bold">Reconciliation snapshot</h3>
              <ul className="space-y-1.5 rounded-xl border border-line bg-surface-2 p-3 text-xs">
                {detail.reconciliationRecords.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{r.methodKind === 'CASH' ? 'Cash' : detail.methods.find((m) => m.methodKind === r.methodKind)?.label ?? r.methodKind}</strong> · expected {formatMinor(r.expectedMinor, currency)} · counted{' '}
                      {formatMinor(r.countedMinor, currency)}
                      {r.notes ? ` · ${r.notes}` : ''}
                    </span>
                    <span className={`tabular font-semibold ${varianceTone(r.varianceMinor)}`}>
                      {formatMinor(r.varianceMinor, currency)} · {formatDate(r.reconciledAt, true)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {detail.notes && (
            <p className="text-xs text-ink-2">
              <strong>Notes:</strong> {detail.notes}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

// ── Tab ──────────────────────────────────────────────────────────────────────

export function ShiftsTab() {
  const toast = useToast();
  const { me, hasPermission } = useAuth();
  const { branches, branchId } = useBranch();
  const currency = me?.tenant?.currency ?? 'ETB';
  const canManage = hasPermission('finance:manage');
  const activeBranchName = branches.find((b) => b.id === branchId)?.name ?? '';

  // Registers
  const [registers, setRegisters] = useState<RegisterRow[] | null>(null);
  const [registersError, setRegistersError] = useState<string | null>(null);
  const [newRegisterOpen, setNewRegisterOpen] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadRegisters = useCallback(() => {
    setRegistersError(null);
    api<RegisterRow[]>('/pos/registers')
      .then(setRegisters)
      .catch((err) => setRegistersError(err instanceof ApiError ? err.message : 'Unable to load registers'));
  }, []);

  useEffect(() => {
    loadRegisters();
  }, [loadRegisters]);

  const toggleRegister = async (r: RegisterRow) => {
    setTogglingId(r.id);
    try {
      await api<RegisterRow>(`/pos/registers/${r.id}`, { method: 'PATCH', body: { isActive: !r.isActive } });
      toast.success(r.isActive ? `Register “${r.name}” deactivated` : `Register “${r.name}” reactivated`);
      loadRegisters();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to update the register');
    } finally {
      setTogglingId(null);
    }
  };

  // Shifts
  const [scope, setScope] = useState<BranchScope>('active');
  const [status, setStatus] = useState<'' | 'OPEN' | 'CLOSED'>('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<ShiftRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const seq = useMemo(() => ({ n: 0 }), []);

  const loadShifts = useCallback(
    (silent = false) => {
      if (!silent) {
        setError(null);
        setLoading(true);
      }
      const n = ++seq.n;
      const query: Record<string, string | number | undefined> = { page, pageSize: PAGE_SIZE };
      if (scope === 'active' && branchId) query.branchId = branchId;
      if (status) query.status = status;
      api<Paginated<ShiftRow>>('/pos/shifts', { query })
        .then((res) => {
          if (n === seq.n) setData(res);
        })
        .catch((err) => {
          if (n === seq.n) setError(err instanceof ApiError ? err.message : 'Unable to load shifts');
        })
        .finally(() => {
          if (n === seq.n) setLoading(false);
        });
    },
    [scope, branchId, status, page, seq],
  );

  useEffect(() => {
    loadShifts();
  }, [loadShifts]);

  return (
    <div className="space-y-8">
      {/* Registers */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Cash registers</h2>
            <p className="text-xs text-ink-2">Tills and POS stations. Cashiers open a shift on an active register that has no open shift.</p>
          </div>
          {canManage && (
            <button type="button" className="btn btn-gold btn-sm" onClick={() => setNewRegisterOpen(true)}>
              + New register
            </button>
          )}
        </div>
        <div className="card overflow-hidden">
          {registersError ? (
            <ErrorState message={registersError} onRetry={loadRegisters} />
          ) : !registers ? (
            <SkeletonRows rows={3} />
          ) : registers.length === 0 ? (
            <EmptyState
              title="No registers yet"
              description="Create a cash register for each till or POS station so shifts and cash drawers can be reconciled."
              action={
                canManage ? (
                  <button type="button" className="btn btn-gold btn-sm" onClick={() => setNewRegisterOpen(true)}>
                    + New register
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Register</th>
                    <th>Branch</th>
                    <th>Status</th>
                    <th className="hidden sm:table-cell">Open shift</th>
                    {canManage && <th className="text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {registers.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <span className="font-semibold">{r.name}</span>
                        <span className="block font-mono text-[11px] text-ink-2">{r.code}</span>
                      </td>
                      <td>{r.branchName}</td>
                      <td>
                        <span className={`badge ${r.isActive ? 'badge-success' : 'badge-neutral'}`}>{r.isActive ? 'Active' : 'Inactive'}</span>
                      </td>
                      <td className="hidden text-xs text-ink-2 sm:table-cell">
                        {r.openShift ? (
                          <>
                            <span className="font-medium text-ink">{r.openShift.cashierName}</span> · opened {formatDate(r.openShift.openedAt, true)} · float {formatMinor(r.openShift.openingFloatMinor, currency)}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      {canManage && (
                        <td className="text-right">
                          <button type="button" className="btn btn-outline btn-sm" disabled={togglingId === r.id} onClick={() => toggleRegister(r)}>
                            {togglingId === r.id ? <Spinner size={14} /> : null}
                            {r.isActive ? 'Deactivate' : 'Reactivate'}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Shifts */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Cashier shifts</h2>
            <p className="text-xs text-ink-2">Every closed shift keeps an immutable reconciliation snapshot of expected vs counted cash and tenders.</p>
          </div>
        </div>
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
                setStatus(e.target.value as '' | 'OPEN' | 'CLOSED');
                setPage(1);
              }}
            >
              <option value="">All shifts</option>
              <option value="OPEN">Open</option>
              <option value="CLOSED">Closed</option>
            </select>
          </label>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => loadShifts()}>
            Refresh
          </button>
        </div>
        <div className="card overflow-hidden">
          {loading && !data ? (
            <SkeletonRows rows={5} />
          ) : error ? (
            <ErrorState message={error} onRetry={() => loadShifts()} />
          ) : !data || data.total === 0 ? (
            <EmptyState title="No shifts found" description="Shifts appear here when a cashier opens a register in the POS terminal." />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Register</th>
                      <th className="hidden sm:table-cell">Branch</th>
                      <th>Cashier</th>
                      <th>Opened</th>
                      <th className="hidden lg:table-cell">Closed</th>
                      <th className="text-right">Expected cash</th>
                      <th className="hidden text-right md:table-cell">Counted</th>
                      <th className="text-right">Variance</th>
                      <th>Status</th>
                      <th className="w-20" />
                    </tr>
                  </thead>
                  <tbody className={loading ? 'opacity-60' : ''}>
                    {data.rows.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <span className="font-semibold">{s.registerName}</span>
                          <span className="block font-mono text-[11px] text-ink-2">{s.registerCode}</span>
                        </td>
                        <td className="hidden sm:table-cell">{s.branchName}</td>
                        <td>{s.cashierName}</td>
                        <td className="whitespace-nowrap text-ink-2">{formatDate(s.openedAt, true)}</td>
                        <td className="hidden whitespace-nowrap text-ink-2 lg:table-cell">{s.closedAt ? formatDate(s.closedAt, true) : '—'}</td>
                        <td className="tabular text-right font-semibold">{formatMinor(s.expectedCashMinor, currency)}</td>
                        <td className="tabular hidden text-right md:table-cell">{s.countedCashMinor === null ? '—' : formatMinor(s.countedCashMinor, currency)}</td>
                        <td className={`tabular text-right font-semibold ${varianceTone(s.varianceMinor)}`}>{s.varianceMinor === null ? '—' : formatMinor(s.varianceMinor, currency)}</td>
                        <td>
                          <FinanceBadge status={s.status} />
                        </td>
                        <td className="text-right">
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => setDetailId(s.id)}>
                            View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} pageSize={PAGE_SIZE} total={data.total} loading={loading} onPage={setPage} />
            </>
          )}
        </div>
      </section>

      <NewRegisterModal open={newRegisterOpen} onClose={() => setNewRegisterOpen(false)} onDone={loadRegisters} />
      <ShiftDetailModal shiftId={detailId} currency={currency} onClose={() => setDetailId(null)} />
    </div>
  );
}
