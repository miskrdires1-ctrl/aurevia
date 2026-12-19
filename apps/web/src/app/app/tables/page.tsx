'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatDate, formatMinor } from '@/lib/format';
import { useRealtime } from '@/lib/realtime';
import { ORDER_STATUS_TONE, label, type DiningTable, type QrCodeRow, type StaffRef } from '@/lib/restaurant';
import type { Paginated, StaffUser } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, Field, PageHeader, SkeletonRows, Spinner } from '@/components/ui';

const STATUSES: DiningTable['status'][] = ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'CLEANING', 'OUT_OF_SERVICE'];
const STATUS_TONE: Record<string, string> = {
  AVAILABLE: 'badge-success',
  OCCUPIED: 'badge-gold',
  RESERVED: 'badge-neutral',
  CLEANING: 'badge-warning',
  OUT_OF_SERVICE: 'badge-danger',
};

interface TableForm {
  name: string;
  code: string;
  capacity: string;
  zone: string;
  isActive: boolean;
}

export default function TablesPage() {
  const toast = useToast();
  const { hasPermission } = useAuth();
  const { branchId } = useBranch();

  const canUpdate = hasPermission('tables:update');
  const canCreateQr = hasPermission('qr:create');
  const canRevokeQr = hasPermission('qr:revoke');
  const canListUsers = hasPermission('users:read');
  const canAssign = hasPermission('orders:update');

  const [tables, setTables] = useState<DiningTable[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusBusy, setStatusBusy] = useState<string | null>(null);

  // Create/edit
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<DiningTable | null>(null);
  const [form, setForm] = useState<TableForm>({ name: '', code: '', capacity: '4', zone: '', isActive: true });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof TableForm, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<DiningTable | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Details (QR + waiters)
  const [detailId, setDetailId] = useState<string | null>(null);
  const [qrCodes, setQrCodes] = useState<QrCodeRow[] | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [includeRevoked, setIncludeRevoked] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrImage, setQrImage] = useState<Record<string, string>>({});
  const [staff, setStaff] = useState<StaffUser[] | null>(null);
  const [waiterId, setWaiterId] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);

  const load = useCallback(
    (silent = false) => {
      if (!branchId) return;
      if (!silent) setError(null);
      api<DiningTable[]>('/tables', { query: { branchId } })
        .then(setTables)
        .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load tables'));
    },
    [branchId],
  );

  useEffect(() => {
    setTables(null);
    load();
  }, [load]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefresh = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => load(true), 300);
  }, [load]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  useRealtime(
    {
      'table.status_changed': scheduleRefresh,
      'order.created': scheduleRefresh,
      'order.completed': scheduleRefresh,
      'order.cancelled': scheduleRefresh,
      'waiter.assignment_changed': scheduleRefresh,
      'waiter.assigned': scheduleRefresh,
    },
    Boolean(branchId),
  );

  const detail = useMemo(() => tables?.find((t) => t.id === detailId) ?? null, [tables, detailId]);

  const loadQr = useCallback(
    (tableId: string, withRevoked: boolean, silent = false) => {
      if (!silent) setQrError(null);
      api<QrCodeRow[]>('/qr-codes', { query: { tableId, includeRevoked: String(withRevoked) } })
        .then(setQrCodes)
        .catch((err) => setQrError(err instanceof ApiError ? err.message : 'Unable to load QR codes'));
    },
    [],
  );

  useEffect(() => {
    if (!detailId) {
      setQrCodes(null);
      return;
    }
    setQrCodes(null);
    setIncludeRevoked(false);
    setQrError(null);
    setAssignError(null);
    setWaiterId('');
  }, [detailId]);

  useEffect(() => {
    if (!detailId) return;
    loadQr(detailId, includeRevoked, includeRevoked);
  }, [detailId, includeRevoked, loadQr]);

  useEffect(() => {
    if (!detailId || !canListUsers) return;
    if (staff) return;
    api<Paginated<StaffUser>>('/users', { query: { status: 'ACTIVE', pageSize: 100 } })
      .then((res) => setStaff(res.rows))
      .catch(() => setStaff([]));
  }, [detailId, canListUsers, staff]);

  // Render QR images whenever the visible QR set changes
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const qr of qrCodes ?? []) {
        if (qrImage[qr.token]) continue;
        try {
          const url = await QRCode.toDataURL(qr.guestUrl, { width: 320, margin: 2, color: { dark: '#171615', light: '#ffffff' } });
          if (!cancelled) setQrImage((prev) => ({ ...prev, [qr.token]: url }));
        } catch {
          // leave the image missing; the link is still shown
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [qrCodes, qrImage]);

  // ── Table CRUD ─────────────────────────────────────────────────────────────
  const openCreate = () => {
    setEditing(null);
    setForm({ name: '', code: '', capacity: '4', zone: '', isActive: true });
    setFieldErrors({});
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (t: DiningTable) => {
    setEditing(t);
    setForm({ name: t.name, code: t.code, capacity: String(t.capacity ?? 4), zone: t.zone ?? '', isActive: t.isActive });
    setFieldErrors({});
    setFormError(null);
    setFormOpen(true);
  };

  const saveTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) return;
    const fe: Partial<Record<keyof TableForm, string>> = {};
    if (form.name.trim().length < 1) fe.name = 'Table name is required';
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(form.code.trim())) fe.code = 'Code must be 1–20 characters (letters, numbers, - or _)';
    const cap = Number(form.capacity);
    if (!Number.isInteger(cap) || cap < 1 || cap > 100) fe.capacity = 'Capacity must be between 1 and 100';
    setFieldErrors(fe);
    if (Object.keys(fe).length) return;
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await api(`/tables/${editing.id}`, {
          method: 'PATCH',
          body: { name: form.name.trim(), code: form.code.trim(), capacity: cap, zone: form.zone.trim() || undefined, isActive: form.isActive },
        });
        toast.success(`Table “${form.name.trim()}” updated`);
      } else {
        await api('/tables', {
          method: 'POST',
          body: { branchId, name: form.name.trim(), code: form.code.trim(), capacity: cap, zone: form.zone.trim() || undefined },
        });
        toast.success(`Table “${form.name.trim()}” created`);
      }
      setFormOpen(false);
      load(true);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save the table');
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (t: DiningTable, status: DiningTable['status']) => {
    setStatusBusy(t.id);
    try {
      await api(`/tables/${t.id}/status`, { method: 'PATCH', body: { status } });
      toast.success(`${t.name} → ${label(status)}`);
      load(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to change the table status');
    } finally {
      setStatusBusy(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await api(`/tables/${deleting.id}`, { method: 'DELETE' });
      toast.success(`Table “${deleting.name}” removed`);
      if (detailId === deleting.id) setDetailId(null);
      setDeleting(null);
      load(true);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Unable to remove the table');
    } finally {
      setDeleteBusy(false);
    }
  };

  // ── QR actions ─────────────────────────────────────────────────────────────
  const generateQr = async () => {
    if (!detail) return;
    setQrBusy(true);
    setQrError(null);
    try {
      await api('/qr-codes', { method: 'POST', body: { tableId: detail.id } });
      toast.success(`New QR code for ${detail.name}`);
      loadQr(detail.id, includeRevoked);
      load(true);
    } catch (err) {
      setQrError(err instanceof ApiError ? err.message : 'Unable to create the QR code');
    } finally {
      setQrBusy(false);
    }
  };

  const revokeQr = async (qr: QrCodeRow) => {
    if (!detail) return;
    setQrBusy(true);
    setQrError(null);
    try {
      await api(`/qr-codes/${qr.id}/revoke`, { method: 'POST', body: {} });
      toast.success('QR code revoked — guests can no longer use it');
      loadQr(detail.id, includeRevoked);
      load(true);
    } catch (err) {
      setQrError(err instanceof ApiError ? err.message : 'Unable to revoke the QR code');
    } finally {
      setQrBusy(false);
    }
  };

  const rotateQr = async (qr: QrCodeRow) => {
    if (!detail) return;
    setQrBusy(true);
    setQrError(null);
    try {
      await api(`/qr-codes/${qr.id}/rotate`, { method: 'POST', body: {} });
      toast.success('QR code rotated — the old link is now inactive');
      loadQr(detail.id, includeRevoked);
      load(true);
    } catch (err) {
      setQrError(err instanceof ApiError ? err.message : 'Unable to rotate the QR code');
    } finally {
      setQrBusy(false);
    }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Guest link copied');
    } catch {
      toast.info(url);
    }
  };

  // ── Waiter assignment ──────────────────────────────────────────────────────
  const assignWaiter = async () => {
    if (!detail || !branchId || !waiterId) return;
    setAssignBusy(true);
    setAssignError(null);
    try {
      await api('/waiter-assignments', { method: 'POST', body: { branchId, waiterId, tableId: detail.id } });
      toast.success('Waiter assigned');
      setWaiterId('');
      load(true);
    } catch (err) {
      setAssignError(err instanceof ApiError ? err.message : 'Unable to assign the waiter');
    } finally {
      setAssignBusy(false);
    }
  };

  const endAssignment = async (assignmentId: string) => {
    setAssignBusy(true);
    setAssignError(null);
    try {
      await api(`/waiter-assignments/${assignmentId}`, { method: 'DELETE' });
      toast.success('Assignment ended');
      load(true);
    } catch (err) {
      setAssignError(err instanceof ApiError ? err.message : 'Unable to end the assignment');
    } finally {
      setAssignBusy(false);
    }
  };

  const activeQr = (qrCodes ?? []).filter((q) => q.isRedeemable);
  const otherQr = (qrCodes ?? []).filter((q) => !q.isRedeemable);
  const waiterOptions = useMemo(() => (staff ?? []).filter((u) => u.status === 'ACTIVE'), [staff]);
  const staffRef = (w: StaffRef) => `${w.firstName} ${w.lastName}`.trim() || w.email || 'Waiter';

  return (
    <div>
      <PageHeader
        title="Tables & QR"
        subtitle="Dining tables, their status and the secure QR codes guests scan to order."
        actions={
          canUpdate ? (
            <button type="button" className="btn btn-gold" onClick={openCreate} disabled={!branchId}>
              + New table
            </button>
          ) : null
        }
      />

      {!branchId ? (
        <div className="card">
          <EmptyState title="Choose a branch" description="Select a branch in the top bar to manage its tables." />
        </div>
      ) : error ? (
        <div className="card">
          <ErrorState message={error} onRetry={() => load()} />
        </div>
      ) : !tables ? (
        <div className="card">
          <SkeletonRows rows={4} />
        </div>
      ) : tables.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No tables yet"
            description="Create your first table to start taking QR orders."
            action={canUpdate ? <button type="button" className="btn btn-gold btn-sm" onClick={openCreate}>+ New table</button> : undefined}
          />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tables.map((t) => (
            <article key={t.id} className="card flex flex-col p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-bold">
                    {t.name} <span className="font-mono text-xs font-medium text-ink-2">{t.code}</span>
                  </h2>
                  <p className="text-xs text-ink-2">
                    {t.capacity} seats{t.zone ? ` · ${t.zone}` : ''}
                  </p>
                </div>
                <span className={`badge ${STATUS_TONE[t.status] ?? 'badge-neutral'}`}>{label(t.status)}</span>
              </div>

              <div className="mt-3 space-y-1.5 text-xs">
                {t.waiterAssignments.length > 0 ? (
                  <p className="text-ink-2">
                    <span className="font-semibold text-ink">Waiter:</span> {t.waiterAssignments.map((a) => staffRef(a.waiter)).join(', ')}
                  </p>
                ) : (
                  <p className="text-ink-2">No waiter assigned</p>
                )}
                {t.orders.length > 0 ? (
                  <ul className="space-y-1">
                    {t.orders.map((o) => (
                      <li key={o.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2/70 px-2.5 py-1.5">
                        <span className="font-mono font-semibold">{o.orderNumber}</span>
                        <span className="flex items-center gap-1.5">
                          <span className="tabular text-ink-2">{formatMinor(o.totalMinor, o.currency)}</span>
                          <span className={`badge ${ORDER_STATUS_TONE[o.status] ?? 'badge-neutral'}`}>{label(o.status)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-ink-2">No active orders</p>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
                {canUpdate && (
                  <>
                    <label className="sr-only" htmlFor={`status-${t.id}`}>
                      Change status of {t.name}
                    </label>
                    <select
                      id={`status-${t.id}`}
                      className="input !w-auto !py-1.5 !text-xs"
                      value={t.status}
                      disabled={statusBusy === t.id}
                      onChange={(e) => changeStatus(t, e.target.value as DiningTable['status'])}
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {label(s)}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <button type="button" className="btn btn-outline btn-sm ml-auto" onClick={() => setDetailId(t.id)}>
                  QR & details
                </button>
                {canUpdate && (
                  <>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEdit(t)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ color: 'var(--danger)' }}
                      onClick={() => {
                        setDeleteError(null);
                        setDeleting(t);
                      }}
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* ── Create / edit table ─────────────────────────────────────────────── */}
      <Modal
        open={formOpen}
        title={editing ? `Edit ${editing.name}` : 'New table'}
        onClose={() => !saving && setFormOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </button>
            <button type="submit" form="table-form" className="btn btn-gold" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create table'}
            </button>
          </>
        }
      >
        <form id="table-form" onSubmit={saveTable} className="space-y-4" noValidate>
          {formError && (
            <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
              {formError}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Table name" htmlFor="tb-name" error={fieldErrors.name}>
              <input id="tb-name" className={`input ${fieldErrors.name ? 'input-error' : ''}`} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Table 9" disabled={saving} />
            </Field>
            <Field label="Code" htmlFor="tb-code" error={fieldErrors.code} hint="Short code, e.g. T09">
              <input id="tb-code" className={`input font-mono ${fieldErrors.code ? 'input-error' : ''}`} value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="T09" disabled={saving} />
            </Field>
            <Field label="Capacity" htmlFor="tb-cap" error={fieldErrors.capacity}>
              <input id="tb-cap" className={`input tabular ${fieldErrors.capacity ? 'input-error' : ''}`} inputMode="numeric" value={form.capacity} onChange={(e) => setForm((f) => ({ ...f, capacity: e.target.value.replace(/\D/g, '').slice(0, 3) }))} disabled={saving} />
            </Field>
            <Field label="Zone" htmlFor="tb-zone" hint="e.g. Main Hall, Terrace, VIP">
              <input id="tb-zone" className="input" value={form.zone} onChange={(e) => setForm((f) => ({ ...f, zone: e.target.value }))} disabled={saving} />
            </Field>
          </div>
          {editing && (
            <label className="flex items-center gap-3 rounded-xl border border-line bg-surface-2/60 px-4 py-3 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--gold)]" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} disabled={saving} />
              <span>
                <span className="font-semibold">Table is active</span>
                <span className="block text-xs text-ink-2">Inactive tables keep their history but cannot receive new orders.</span>
              </span>
            </label>
          )}
        </form>
      </Modal>

      {/* ── Remove table ────────────────────────────────────────────────────── */}
      <Modal
        open={Boolean(deleting)}
        title="Remove table"
        onClose={() => !deleteBusy && setDeleting(null)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setDeleting(null)} disabled={deleteBusy}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmDelete} disabled={deleteBusy}>
              {deleteBusy ? 'Removing…' : 'Remove table'}
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-2">
          Remove <span className="font-semibold text-ink">{deleting?.name}</span>? Its QR codes are revoked and the table disappears from service. Historical orders are kept.
        </p>
        {deleteError && (
          <p role="alert" className="mt-3 rounded-lg px-3 py-2 text-sm" style={{ background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
            {deleteError}
          </p>
        )}
      </Modal>

      {/* ── Table details: QR + waiter ──────────────────────────────────────── */}
      <Modal
        open={Boolean(detailId)}
        title={detail ? `${detail.name} — QR & waiter` : 'Table'}
        description={detail ? `${detail.capacity} seats${detail.zone ? ` · ${detail.zone}` : ''} · ${label(detail.status)}` : undefined}
        onClose={() => setDetailId(null)}
        wide
      >
        {!detail ? (
          <div className="flex justify-center py-8">
            <Spinner size={20} />
          </div>
        ) : (
          <div className="space-y-6">
            {/* QR */}
            <section>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold">QR ordering code</h3>
                <label className="flex items-center gap-2 text-xs text-ink-2">
                  <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--gold)]" checked={includeRevoked} onChange={(e) => setIncludeRevoked(e.target.checked)} />
                  Show revoked codes
                </label>
              </div>
              {qrError && (
                <p role="alert" className="mb-2 rounded-lg px-3 py-2 text-sm" style={{ background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
                  {qrError}
                </p>
              )}
              {!qrCodes ? (
                <SkeletonRows rows={2} />
              ) : activeQr.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center">
                  <p className="text-sm text-ink-2">This table has no active QR code.</p>
                  {canCreateQr && (
                    <button type="button" className="btn btn-gold btn-sm mt-3" onClick={generateQr} disabled={qrBusy}>
                      {qrBusy ? 'Generating…' : 'Generate QR code'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {activeQr.map((qr) => (
                    <div key={qr.id} className="flex flex-col gap-4 rounded-xl border border-line bg-surface-2/40 p-4 sm:flex-row">
                      <div className="mx-auto w-[168px] shrink-0 rounded-xl bg-white p-2 shadow-[var(--shadow-card)] sm:mx-0">
                        {qrImage[qr.token] ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={qrImage[qr.token]} alt={`QR code for ${qr.label ?? detail.name}`} width={152} height={152} className="h-[152px] w-[152px]" />
                        ) : (
                          <div className="flex h-[152px] w-[152px] items-center justify-center text-ink-2">
                            <Spinner size={20} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-2">
                        <p className="text-sm font-semibold">{qr.label ?? detail.name}</p>
                        <p className="break-all rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink-2">{qr.guestUrl}</p>
                        <p className="text-xs text-ink-2">
                          Created {formatDate(qr.createdAt, true)}
                          {qr.expiresAt ? ` · Expires ${formatDate(qr.expiresAt, true)}` : ' · No expiry'}
                        </p>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => copyLink(qr.guestUrl)}>
                            Copy link
                          </button>
                          <a className="btn btn-outline btn-sm" href={qr.guestUrl} target="_blank" rel="noreferrer">
                            Open guest menu
                          </a>
                          {canRevokeQr && (
                            <>
                              <button type="button" className="btn btn-outline btn-sm" onClick={() => rotateQr(qr)} disabled={qrBusy}>
                                Rotate
                              </button>
                              <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => revokeQr(qr)} disabled={qrBusy}>
                                Revoke
                              </button>
                            </>
                          )}
                        </div>
                        <p className="text-[11px] text-ink-2">Rotate issues a new link and invalidates this one. Revoke disables it permanently.</p>
                      </div>
                    </div>
                  ))}
                  {canCreateQr && (
                    <button type="button" className="btn btn-outline btn-sm" onClick={generateQr} disabled={qrBusy}>
                      {qrBusy ? 'Working…' : '+ Additional QR code'}
                    </button>
                  )}
                </div>
              )}

              {otherQr.length > 0 && (
                <div className="mt-3">
                  <p className="mb-1.5 text-xs font-semibold text-ink-2">Inactive / revoked codes</p>
                  <ul className="space-y-1">
                    {otherQr.map((qr) => (
                      <li key={qr.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-xs text-ink-2">
                        <span className="font-mono">{qr.token.slice(0, 10)}…</span>
                        <span className="badge badge-danger">{qr.revokedAt ? 'Revoked' : 'Inactive'}</span>
                        <span>{qr.label}</span>
                        <span className="ml-auto">{formatDate(qr.revokedAt ?? qr.createdAt, true)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Waiters */}
            <section className="border-t border-line pt-4">
              <h3 className="mb-2 text-sm font-bold">Waiter assignment</h3>
              {assignError && (
                <p role="alert" className="mb-2 rounded-lg px-3 py-2 text-sm" style={{ background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
                  {assignError}
                </p>
              )}
              {detail.waiterAssignments.length === 0 ? (
                <p className="text-sm text-ink-2">No waiter is assigned to this table right now.</p>
              ) : (
                <ul className="space-y-1.5">
                  {detail.waiterAssignments.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                      <span>
                        <span className="font-medium">{staffRef(a.waiter)}</span>
                        {a.waiter.email && <span className="ml-2 text-xs text-ink-2">{a.waiter.email}</span>}
                      </span>
                      {canAssign && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => endAssignment(a.id)} disabled={assignBusy}>
                          End assignment
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {canAssign && canListUsers && waiterOptions.length > 0 && (
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <div className="min-w-[220px] flex-1">
                    <label className="label" htmlFor="assign-waiter">
                      Assign a waiter
                    </label>
                    <select id="assign-waiter" className="input" value={waiterId} onChange={(e) => setWaiterId(e.target.value)} disabled={assignBusy}>
                      <option value="">Select staff member…</option>
                      {waiterOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.firstName} {u.lastName} ({u.roleCodes.join(', ').toLowerCase() || 'staff'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button type="button" className="btn btn-gold" onClick={assignWaiter} disabled={!waiterId || assignBusy}>
                    {assignBusy ? 'Assigning…' : 'Assign'}
                  </button>
                </div>
              )}
              {canAssign && !canListUsers && <p className="mt-2 text-xs text-ink-2">Waiter assignments are created automatically when a waiter takes an order.</p>}
            </section>
          </div>
        )}
      </Modal>
    </div>
  );
}
