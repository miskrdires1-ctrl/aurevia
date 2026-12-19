'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate } from '@/lib/format';
import type { Branch } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, Field, PageHeader, SkeletonRows, StatusBadge } from '@/components/ui';

const TIMEZONES = ['Africa/Addis_Ababa', 'Africa/Nairobi', 'Africa/Djibouti', 'Africa/Khartoum', 'Africa/Cairo', 'UTC'];

interface BranchForm {
  name: string;
  code: string;
  address: string;
  phone: string;
  timezone: string;
  isActive: boolean;
}

const EMPTY_FORM: BranchForm = { name: '', code: '', address: '', phone: '', timezone: 'Africa/Addis_Ababa', isActive: true };

export default function BranchesPage() {
  const { me, hasPermission, reload } = useAuth();
  const toast = useToast();
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Branch | null>(null);
  const [form, setForm] = useState<BranchForm>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof BranchForm, string>>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState<Branch | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  const canCreate = hasPermission('branches:create');
  const canUpdate = hasPermission('branches:update');
  const canDelete = hasPermission('branches:delete');
  const maxBranches = me?.subscription?.maxBranches ?? null;

  const load = useCallback(() => {
    setError(null);
    api<Branch[]>('/branches')
      .then(setBranches)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load branches'));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const limitReached = useMemo(() => maxBranches !== null && (branches?.length ?? 0) >= maxBranches, [branches, maxBranches]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, timezone: me?.tenant?.timezone ?? 'Africa/Addis_Ababa' });
    setFieldErrors({});
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (branch: Branch) => {
    setEditing(branch);
    setForm({
      name: branch.name,
      code: branch.code,
      address: branch.address ?? '',
      phone: branch.phone ?? '',
      timezone: branch.timezone ?? me?.tenant?.timezone ?? 'Africa/Addis_Ababa',
      isActive: branch.isActive,
    });
    setFieldErrors({});
    setFormError(null);
    setModalOpen(true);
  };

  const set = <K extends keyof BranchForm>(key: K, value: BranchForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const fe: Partial<Record<keyof BranchForm, string>> = {};
    if (form.name.trim().length < 2) fe.name = 'Branch name must be at least 2 characters';
    if (!editing && !/^[A-Za-z0-9_-]{2,20}$/.test(form.code.trim())) fe.code = 'Code must be 2–20 characters (letters, numbers, - or _)';
    setFieldErrors(fe);
    if (Object.keys(fe).length) return;

    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await api(`/branches/${editing.id}`, {
          method: 'PATCH',
          body: {
            name: form.name.trim(),
            address: form.address.trim() || undefined,
            phone: form.phone.trim() || undefined,
            timezone: form.timezone || undefined,
            isActive: form.isActive,
          },
        });
        toast.success(`Branch “${form.name.trim()}” updated`);
      } else {
        await api('/branches', {
          method: 'POST',
          body: {
            name: form.name.trim(),
            code: form.code.trim().toUpperCase(),
            address: form.address.trim() || undefined,
            phone: form.phone.trim() || undefined,
            timezone: form.timezone || undefined,
          },
        });
        toast.success(`Branch “${form.name.trim()}” created`);
        await reload();
      }
      setModalOpen(false);
      load();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save the branch');
    } finally {
      setSaving(false);
    }
  };

  const confirmArchive = async () => {
    if (!archiving) return;
    setArchiveBusy(true);
    try {
      await api(`/branches/${archiving.id}`, { method: 'DELETE' });
      toast.success(`Branch “${archiving.name}” archived`);
      setArchiving(null);
      await reload();
      load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to archive the branch');
    } finally {
      setArchiveBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Branches"
        subtitle="Locations that belong to your business. Each branch gets its own service operations."
        actions={
          canCreate ? (
            <button type="button" className="btn btn-gold" onClick={openCreate} disabled={limitReached} title={limitReached ? 'Plan limit reached' : undefined}>
              + New branch
            </button>
          ) : null
        }
      />

      {limitReached && canCreate && (
        <div className="mb-4 rounded-xl border border-line bg-surface-2 px-4 py-3 text-sm text-ink-2">
          You&apos;ve reached your plan&apos;s limit of {maxBranches} branch{maxBranches === 1 ? '' : 'es'}. Upgrade your plan to add more locations.
        </div>
      )}

      <div className="card overflow-hidden">
        {error ? (
          <ErrorState message={error} onRetry={load} />
        ) : !branches ? (
          <SkeletonRows rows={3} />
        ) : branches.length === 0 ? (
          <EmptyState
            title="No branches yet"
            description="Create your first branch to start configuring services."
            action={canCreate ? <button className="btn btn-gold btn-sm" onClick={openCreate}>+ New branch</button> : undefined}
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Code</th>
                  <th>Contact</th>
                  <th>Timezone</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {branches.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <p className="font-semibold">{b.name}</p>
                      {b.address && <p className="text-xs text-ink-2">{b.address}</p>}
                    </td>
                    <td>
                      <span className="badge badge-neutral font-mono">{b.code}</span>
                    </td>
                    <td className="text-sm text-ink-2">{b.phone || '—'}</td>
                    <td className="text-sm text-ink-2">{b.timezone || '—'}</td>
                    <td>
                      <StatusBadge status={b.isActive ? 'ACTIVE' : 'DISABLED'} />
                    </td>
                    <td className="text-sm tabular text-ink-2">{formatDate(b.createdAt)}</td>
                    <td>
                      <div className="flex items-center justify-end gap-1.5">
                        {canUpdate && (
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => openEdit(b)}>
                            Edit
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => setArchiving(b)}>
                            Archive
                          </button>
                        )}
                        {!canUpdate && !canDelete && <span className="text-xs text-ink-2">View only</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={modalOpen}
        title={editing ? `Edit ${editing.name}` : 'New branch'}
        description={editing ? 'Update branch details and availability.' : 'Add a new location to your business.'}
        onClose={() => !saving && setModalOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </button>
            <button type="submit" form="branch-form" className="btn btn-gold" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create branch'}
            </button>
          </>
        }
      >
        <form id="branch-form" onSubmit={save} className="space-y-4" noValidate>
          {formError && (
            <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
              {formError}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Branch name" htmlFor="br-name" error={fieldErrors.name} className="sm:col-span-2">
              <input id="br-name" className={`input ${fieldErrors.name ? 'input-error' : ''}`} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Bole Main" disabled={saving} />
            </Field>
            <Field label="Branch code" htmlFor="br-code" error={fieldErrors.code} hint={editing ? 'Codes are permanent once created' : 'Short unique code, e.g. MAIN or BOL01'}>
              <input id="br-code" className={`input font-mono uppercase ${fieldErrors.code ? 'input-error' : ''}`} value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="BOL01" disabled={saving || Boolean(editing)} />
            </Field>
            <Field label="Timezone" htmlFor="br-tz">
              <select id="br-tz" className="input" value={form.timezone} onChange={(e) => set('timezone', e.target.value)} disabled={saving}>
                {Array.from(new Set([form.timezone, ...TIMEZONES])).map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Phone" htmlFor="br-phone">
              <input id="br-phone" className="input" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+251 …" disabled={saving} />
            </Field>
            <Field label="Address" htmlFor="br-address">
              <input id="br-address" className="input" value={form.address} onChange={(e) => set('address', e.target.value)} placeholder="Street, city" disabled={saving} />
            </Field>
          </div>
          {editing && (
            <label className="flex items-center gap-3 rounded-xl border border-line bg-surface-2/60 px-4 py-3 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--gold)]" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} disabled={saving} />
              <span>
                <span className="font-semibold">Branch is active</span>
                <span className="block text-xs text-ink-2">Inactive branches keep their history but stop accepting new operations.</span>
              </span>
            </label>
          )}
        </form>
      </Modal>

      <Modal
        open={Boolean(archiving)}
        title="Archive branch"
        onClose={() => !archiveBusy && setArchiving(null)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setArchiving(null)} disabled={archiveBusy}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmArchive} disabled={archiveBusy}>
              {archiveBusy ? 'Archiving…' : 'Archive branch'}
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-2">
          Archive <span className="font-semibold text-ink">{archiving?.name}</span>? Historical data is preserved, but the branch will no longer appear in
          selectors or accept new operations. You cannot archive your last remaining branch.
        </p>
      </Modal>
    </div>
  );
}
