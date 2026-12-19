'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, initials } from '@/lib/format';
import type { Paginated, Permission, Role, StaffUser } from '@/lib/types';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, Field, PageHeader, SkeletonRows, StatusBadge } from '@/components/ui';

type Tab = 'users' | 'roles';

const STATUS_OPTIONS = ['ACTIVE', 'SUSPENDED', 'DISABLED'] as const;

function passwordProblem(pw: string): string | null {
  const missing: string[] = [];
  if (pw.length < 10) missing.push('at least 10 characters');
  if (!/[a-z]/.test(pw)) missing.push('a lowercase letter');
  if (!/[A-Z]/.test(pw)) missing.push('an uppercase letter');
  if (!/\d/.test(pw)) missing.push('a number');
  return missing.length ? `Password needs ${missing.join(', ')}` : null;
}

export default function TeamPage() {
  const { me, reload, hasPermission } = useAuth();
  const toast = useToast();
  const canReadUsers = hasPermission('users:read');
  const canReadRoles = hasPermission('roles:read');
  const canCreateUsers = hasPermission('users:create');
  const canUpdateUsers = hasPermission('users:update');
  const canAssignRoles = hasPermission('users:assign_role');
  const canManageRoles = hasPermission('roles:manage');

  const [tab, setTab] = useState<Tab>(canReadUsers ? 'users' : 'roles');

  // Users state
  const [users, setUsers] = useState<Paginated<StaffUser> | null>(null);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  // Roles state
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [rolesError, setRolesError] = useState<string | null>(null);

  const loadRoles = useCallback(() => {
    if (!canReadRoles && !canAssignRoles && !canCreateUsers) return;
    setRolesError(null);
    api<Role[]>('/roles')
      .then(setRoles)
      .catch((err) => setRolesError(err instanceof ApiError ? err.message : 'Unable to load roles'));
  }, [canReadRoles, canAssignRoles, canCreateUsers]);

  const loadUsers = useCallback(() => {
    if (!canReadUsers) return;
    setUsersError(null);
    api<Paginated<StaffUser>>('/users', { query: { page, pageSize: 10, search: debouncedSearch, role: roleFilter, status: statusFilter } })
      .then(setUsers)
      .catch((err) => setUsersError(err instanceof ApiError ? err.message : 'Unable to load team members'));
  }, [canReadUsers, page, debouncedSearch, roleFilter, statusFilter]);

  useEffect(() => {
    loadRoles();
  }, [loadRoles]);

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setDebouncedSearch(search.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  // ── Create user modal ────────────────────────────────────────────────────
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ email: '', firstName: '', lastName: '', phone: '', password: '', roleCodes: ['WAITER'] as string[] });
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [createError, setCreateError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);

  const openCreate = () => {
    setCreateForm({ email: '', firstName: '', lastName: '', phone: '', password: '', roleCodes: ['WAITER'] });
    setCreateErrors({});
    setCreateError(null);
    setCreateOpen(true);
  };

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const fe: Record<string, string> = {};
    if (!/^\S+@\S+\.\S+$/.test(createForm.email.trim())) fe.email = 'Enter a valid email address';
    if (!createForm.firstName.trim()) fe.firstName = 'First name is required';
    if (!createForm.lastName.trim()) fe.lastName = 'Last name is required';
    const pw = passwordProblem(createForm.password);
    if (pw) fe.password = pw;
    if (!createForm.roleCodes.length) fe.roleCodes = 'Choose at least one role';
    setCreateErrors(fe);
    if (Object.keys(fe).length) return;
    setCreateBusy(true);
    setCreateError(null);
    try {
      await api('/users', {
        method: 'POST',
        body: {
          email: createForm.email.trim(),
          firstName: createForm.firstName.trim(),
          lastName: createForm.lastName.trim(),
          phone: createForm.phone.trim() || undefined,
          password: createForm.password,
          roleCodes: createForm.roleCodes,
        },
      });
      toast.success(`${createForm.firstName.trim()} was added to your team`);
      setCreateOpen(false);
      loadUsers();
      loadRoles();
      await reload();
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : 'Unable to create the user');
    } finally {
      setCreateBusy(false);
    }
  };

  // ── Edit user modal ──────────────────────────────────────────────────────
  const [editUser, setEditUser] = useState<StaffUser | null>(null);
  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', phone: '', status: 'ACTIVE' });
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  const openEdit = (u: StaffUser) => {
    setEditUser(u);
    setEditForm({ firstName: u.firstName, lastName: u.lastName, phone: u.phone ?? '', status: u.status });
    setEditErrors({});
    setEditError(null);
  };

  const submitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUser) return;
    const fe: Record<string, string> = {};
    if (!editForm.firstName.trim()) fe.firstName = 'First name is required';
    if (!editForm.lastName.trim()) fe.lastName = 'Last name is required';
    setEditErrors(fe);
    if (Object.keys(fe).length) return;
    setEditBusy(true);
    setEditError(null);
    try {
      await api(`/users/${editUser.id}`, {
        method: 'PATCH',
        body: { firstName: editForm.firstName.trim(), lastName: editForm.lastName.trim(), phone: editForm.phone.trim() || undefined, status: editForm.status },
      });
      toast.success('Team member updated');
      setEditUser(null);
      loadUsers();
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Unable to update the user');
    } finally {
      setEditBusy(false);
    }
  };

  // ── Assign roles modal ───────────────────────────────────────────────────
  const [assignUser, setAssignUser] = useState<StaffUser | null>(null);
  const [assignSelection, setAssignSelection] = useState<string[]>([]);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);

  const openRoles = (u: StaffUser) => {
    setAssignUser(u);
    setAssignSelection(u.roleCodes);
    setAssignError(null);
  };

  const submitRoles = async () => {
    if (!assignUser) return;
    if (!assignSelection.length) {
      setAssignError('A user must have at least one role');
      return;
    }
    setAssignBusy(true);
    setAssignError(null);
    try {
      await api(`/users/${assignUser.id}/roles`, { method: 'PUT', body: { roleCodes: assignSelection } });
      toast.success('Roles updated');
      setAssignUser(null);
      loadUsers();
      loadRoles();
    } catch (err) {
      setAssignError(err instanceof ApiError ? err.message : 'Unable to update roles');
    } finally {
      setAssignBusy(false);
    }
  };

  // ── Reset password modal ─────────────────────────────────────────────────
  const [pwUser, setPwUser] = useState<StaffUser | null>(null);
  const [pwForm, setPwForm] = useState({ newPassword: '', confirm: '' });
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  const openPw = (u: StaffUser) => {
    setPwUser(u);
    setPwForm({ newPassword: '', confirm: '' });
    setPwError(null);
  };

  const submitPw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwUser) return;
    const problem = passwordProblem(pwForm.newPassword);
    if (problem) return setPwError(problem);
    if (pwForm.newPassword !== pwForm.confirm) return setPwError('Passwords do not match');
    setPwBusy(true);
    setPwError(null);
    try {
      await api(`/users/${pwUser.id}/reset-password`, { method: 'POST', body: { newPassword: pwForm.newPassword } });
      toast.success(`Password reset for ${pwUser.firstName}. Their existing sessions were signed out.`);
      setPwUser(null);
    } catch (err) {
      setPwError(err instanceof ApiError ? err.message : 'Unable to reset the password');
    } finally {
      setPwBusy(false);
    }
  };

  // ── Edit role permissions modal ──────────────────────────────────────────
  const [permRole, setPermRole] = useState<Role | null>(null);
  const [permSelection, setPermSelection] = useState<Set<string>>(new Set());
  const [permSearch, setPermSearch] = useState('');
  const [permError, setPermError] = useState<string | null>(null);
  const [permBusy, setPermBusy] = useState(false);

  const permissionCatalog = useMemo<Permission[]>(() => {
    const map = new Map<string, Permission>();
    for (const role of roles ?? []) for (const p of role.permissions) map.set(p.code, p);
    return Array.from(map.values()).sort((a, b) => a.module.localeCompare(b.module) || a.code.localeCompare(b.code));
  }, [roles]);

  const catalogByModule = useMemo(() => {
    const q = permSearch.trim().toLowerCase();
    const groups = new Map<string, Permission[]>();
    for (const p of permissionCatalog) {
      if (q && !`${p.code} ${p.name} ${p.module}`.toLowerCase().includes(q)) continue;
      const list = groups.get(p.module) ?? [];
      list.push(p);
      groups.set(p.module, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [permissionCatalog, permSearch]);

  const openPerm = (role: Role) => {
    setPermRole(role);
    setPermSelection(new Set(role.permissionCodes));
    setPermSearch('');
    setPermError(null);
  };

  const togglePerm = (code: string) => {
    setPermSelection((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const toggleModule = (module: string, codes: string[], on: boolean) => {
    setPermSelection((prev) => {
      const next = new Set(prev);
      for (const c of codes) {
        if (on) next.add(c);
        else next.delete(c);
      }
      return next;
    });
  };

  const submitPerm = async () => {
    if (!permRole) return;
    setPermBusy(true);
    setPermError(null);
    try {
      await api(`/roles/${permRole.id}/permissions`, { method: 'PATCH', body: { permissionCodes: Array.from(permSelection).sort() } });
      toast.success(`Permissions updated for ${permRole.name}`);
      setPermRole(null);
      loadRoles();
      await reload();
    } catch (err) {
      setPermError(err instanceof ApiError ? err.message : 'Unable to update permissions');
    } finally {
      setPermBusy(false);
    }
  };

  const roleOptions = roles ?? [];
  const totalPages = users ? Math.max(1, Math.ceil(users.total / users.pageSize)) : 1;
  const maxUsers = me?.subscription?.maxUsers ?? null;

  return (
    <div>
      <PageHeader
        title="Team & roles"
        subtitle="Invite staff, assign responsibilities and control exactly what each role can do. Permissions are enforced on the server for every request."
        actions={
          canCreateUsers && tab === 'users' ? (
            <button type="button" className="btn btn-gold" onClick={openCreate}>
              + Add team member
            </button>
          ) : null
        }
      />

      <div className="mb-5 flex gap-1 border-b border-line" role="tablist" aria-label="Team sections">
        {canReadUsers && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'users'}
            onClick={() => setTab('users')}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold transition ${tab === 'users' ? 'border-[var(--gold)] text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}
          >
            Team members
          </button>
        )}
        {canReadRoles && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'roles'}
            onClick={() => setTab('roles')}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold transition ${tab === 'roles' ? 'border-[var(--gold)] text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}
          >
            Roles &amp; permissions
          </button>
        )}
      </div>

      {tab === 'users' && canReadUsers && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <input
              type="search"
              className="input !w-auto min-w-[220px] flex-1 sm:max-w-xs"
              placeholder="Search name or email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search team members"
            />
            <select
              className="input !w-auto"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by role"
            >
              <option value="">All roles</option>
              {roleOptions.map((r) => (
                <option key={r.id} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
            <select
              className="input !w-auto"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by status"
            >
              <option value="">All statuses</option>
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0) + s.slice(1).toLowerCase()}
                </option>
              ))}
            </select>
            {users && (
              <span className="ml-auto text-xs text-ink-2 tabular">
                {users.total} member{users.total === 1 ? '' : 's'}
                {maxUsers !== null ? ` · plan limit ${maxUsers}` : ''}
              </span>
            )}
          </div>

          <div className="card overflow-hidden">
            {usersError ? (
              <ErrorState message={usersError} onRetry={loadUsers} />
            ) : !users ? (
              <SkeletonRows rows={5} />
            ) : users.rows.length === 0 ? (
              <EmptyState
                title="No team members match"
                description="Adjust your filters or invite a new colleague."
                action={canCreateUsers ? <button className="btn btn-gold btn-sm" onClick={openCreate}>+ Add team member</button> : undefined}
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Roles</th>
                      <th>Status</th>
                      <th>Last sign-in</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.rows.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div className="flex items-center gap-3">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#171615] text-xs font-bold text-[#e9c77d]">{initials(u.firstName, u.lastName)}</span>
                            <div className="min-w-0">
                              <p className="truncate font-semibold">
                                {u.firstName} {u.lastName}
                                {u.id === me?.user.id && <span className="ml-1.5 text-xs font-normal text-ink-2">(you)</span>}
                              </p>
                              <p className="truncate text-xs text-ink-2">{u.email}</p>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1">
                            {u.roles.length ? u.roles.map((r) => <span key={r.id} className="badge badge-neutral">{r.name}</span>) : <span className="text-xs text-ink-2">No role</span>}
                          </div>
                        </td>
                        <td>
                          <StatusBadge status={u.status} />
                        </td>
                        <td className="text-sm tabular text-ink-2">{u.lastLoginAt ? formatDate(u.lastLoginAt, true) : 'Never'}</td>
                        <td>
                          <div className="flex items-center justify-end gap-1.5">
                            {canUpdateUsers && (
                              <>
                                <button type="button" className="btn btn-outline btn-sm" onClick={() => openEdit(u)}>
                                  Edit
                                </button>
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => openPw(u)}>
                                  Reset password
                                </button>
                              </>
                            )}
                            {canAssignRoles && (
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => openRoles(u)}>
                                Roles
                              </button>
                            )}
                            {!canUpdateUsers && !canAssignRoles && <span className="text-xs text-ink-2">View only</span>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {users && users.total > users.pageSize && (
              <div className="flex items-center justify-between border-t border-line px-4 py-3 text-xs text-ink-2">
                <span className="tabular">
                  Page {users.page} of {totalPages}
                </span>
                <div className="flex gap-1.5">
                  <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    Previous
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'roles' && canReadRoles && (
        <>
          {rolesError ? (
            <div className="card">
              <ErrorState message={rolesError} onRetry={loadRoles} />
            </div>
          ) : !roles ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="card p-5">
                  <div className="skeleton h-5 w-32" />
                  <div className="skeleton mt-3 h-4 w-full" />
                  <div className="skeleton mt-2 h-4 w-2/3" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {roles.map((role) => {
                const fixed = role.code === 'BUSINESS_OWNER';
                return (
                  <article key={role.id} className="card flex flex-col p-5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-base font-bold">{role.name}</h3>
                      {fixed ? <span className="badge badge-gold">Full access</span> : <span className="badge badge-neutral tabular">{role.permissionCodes.length} perms</span>}
                    </div>
                    <p className="mt-1.5 flex-1 text-sm text-ink-2">{role.description || 'Custom role'}</p>
                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                      <span className="text-xs text-ink-2 tabular">
                        {role.userCount} member{role.userCount === 1 ? '' : 's'}
                      </span>
                      {canManageRoles && !fixed ? (
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => openPerm(role)}>
                          Edit permissions
                        </button>
                      ) : (
                        <span className="text-xs text-ink-2">{fixed ? 'Fixed by design' : 'View only'}</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Create user */}
      <Modal
        open={createOpen}
        title="Add team member"
        description="They can sign in immediately with the password you set. Share it securely."
        onClose={() => !createBusy && setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setCreateOpen(false)} disabled={createBusy}>
              Cancel
            </button>
            <button type="submit" form="create-user-form" className="btn btn-gold" disabled={createBusy}>
              {createBusy ? 'Creating…' : 'Create account'}
            </button>
          </>
        }
      >
        <form id="create-user-form" onSubmit={submitCreate} className="space-y-4" noValidate>
          {createError && (
            <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
              {createError}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First name" htmlFor="cu-first" error={createErrors.firstName}>
              <input id="cu-first" className={`input ${createErrors.firstName ? 'input-error' : ''}`} value={createForm.firstName} onChange={(e) => setCreateForm((f) => ({ ...f, firstName: e.target.value }))} disabled={createBusy} />
            </Field>
            <Field label="Last name" htmlFor="cu-last" error={createErrors.lastName}>
              <input id="cu-last" className={`input ${createErrors.lastName ? 'input-error' : ''}`} value={createForm.lastName} onChange={(e) => setCreateForm((f) => ({ ...f, lastName: e.target.value }))} disabled={createBusy} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" htmlFor="cu-email" error={createErrors.email}>
              <input id="cu-email" type="email" className={`input ${createErrors.email ? 'input-error' : ''}`} value={createForm.email} onChange={(e) => setCreateForm((f) => ({ ...f, email: e.target.value }))} disabled={createBusy} />
            </Field>
            <Field label="Phone" htmlFor="cu-phone" hint="Optional">
              <input id="cu-phone" className="input" value={createForm.phone} onChange={(e) => setCreateForm((f) => ({ ...f, phone: e.target.value }))} disabled={createBusy} />
            </Field>
          </div>
          <Field label="Temporary password" htmlFor="cu-password" error={createErrors.password} hint="10+ characters with upper, lower and a number">
            <input id="cu-password" type="text" autoComplete="off" className={`input font-mono ${createErrors.password ? 'input-error' : ''}`} value={createForm.password} onChange={(e) => setCreateForm((f) => ({ ...f, password: e.target.value }))} disabled={createBusy} />
          </Field>
          <Field label="Roles" error={createErrors.roleCodes}>
            <div className="grid max-h-52 gap-1.5 overflow-y-auto rounded-xl border border-line p-3 sm:grid-cols-2">
              {roleOptions
                .filter((r) => canAssignRoles || r.code !== 'BUSINESS_OWNER')
                .map((r) => (
                  <label key={r.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[var(--gold)]"
                      checked={createForm.roleCodes.includes(r.code)}
                      onChange={(e) =>
                        setCreateForm((f) => ({
                          ...f,
                          roleCodes: e.target.checked ? [...f.roleCodes, r.code] : f.roleCodes.filter((c) => c !== r.code),
                        }))
                      }
                      disabled={createBusy}
                    />
                    {r.name}
                  </label>
                ))}
            </div>
          </Field>
        </form>
      </Modal>

      {/* Edit user */}
      <Modal
        open={Boolean(editUser)}
        title={editUser ? `Edit ${editUser.firstName} ${editUser.lastName}` : 'Edit'}
        onClose={() => !editBusy && setEditUser(null)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setEditUser(null)} disabled={editBusy}>
              Cancel
            </button>
            <button type="submit" form="edit-user-form" className="btn btn-gold" disabled={editBusy}>
              {editBusy ? 'Saving…' : 'Save changes'}
            </button>
          </>
        }
      >
        <form id="edit-user-form" onSubmit={submitEdit} className="space-y-4" noValidate>
          {editError && (
            <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
              {editError}
            </div>
          )}
          <p className="text-sm text-ink-2">{editUser?.email}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First name" htmlFor="eu-first" error={editErrors.firstName}>
              <input id="eu-first" className={`input ${editErrors.firstName ? 'input-error' : ''}`} value={editForm.firstName} onChange={(e) => setEditForm((f) => ({ ...f, firstName: e.target.value }))} disabled={editBusy} />
            </Field>
            <Field label="Last name" htmlFor="eu-last" error={editErrors.lastName}>
              <input id="eu-last" className={`input ${editErrors.lastName ? 'input-error' : ''}`} value={editForm.lastName} onChange={(e) => setEditForm((f) => ({ ...f, lastName: e.target.value }))} disabled={editBusy} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Phone" htmlFor="eu-phone">
              <input id="eu-phone" className="input" value={editForm.phone} onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))} disabled={editBusy} />
            </Field>
            <Field label="Account status" htmlFor="eu-status" hint="Suspending or disabling signs the member out everywhere">
              <select id="eu-status" className="input" value={editForm.status} onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))} disabled={editBusy}>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0) + s.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </form>
      </Modal>

      {/* Assign roles */}
      <Modal
        open={Boolean(assignUser)}
        title={assignUser ? `Roles for ${assignUser.firstName} ${assignUser.lastName}` : 'Roles'}
        description="A member can hold several roles; their permissions are the combination of all of them."
        onClose={() => !assignBusy && setAssignUser(null)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setAssignUser(null)} disabled={assignBusy}>
              Cancel
            </button>
            <button type="button" className="btn btn-gold" onClick={submitRoles} disabled={assignBusy}>
              {assignBusy ? 'Saving…' : 'Save roles'}
            </button>
          </>
        }
      >
        {!roles ? (
          <SkeletonRows rows={4} />
        ) : (
          <div className="space-y-1.5">
            {roles.map((r) => {
              const checked = assignSelection.includes(r.code);
              const locked = r.code === 'BUSINESS_OWNER' && !canAssignRoles;
              return (
                <label key={r.id} className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${checked ? 'border-[var(--gold)] bg-[rgba(214,173,89,0.07)]' : 'border-line'}`}>
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-[var(--gold)]"
                    checked={checked}
                    disabled={assignBusy || locked || r.code === 'GUEST'}
                    onChange={(e) => setAssignSelection((prev) => (e.target.checked ? [...prev, r.code] : prev.filter((c) => c !== r.code)))}
                  />
                  <span>
                    <span className="font-semibold">{r.name}</span>
                    {r.code === 'GUEST' && <span className="ml-1.5 badge badge-neutral">Automatic</span>}
                    <span className="block text-xs text-ink-2">{r.description}</span>
                  </span>
                </label>
              );
            })}
          </div>
        )}
        {assignError && <p className="mt-3 text-sm" style={{ color: 'var(--danger)' }} role="alert">{assignError}</p>}
        {assignUser && assignUser.id === me?.user.id && (
          <p className="mt-3 text-xs text-ink-2">You cannot change your own roles. Ask another owner or manager with role-assignment permission.</p>
        )}
      </Modal>

      {/* Reset password */}
      <Modal
        open={Boolean(pwUser)}
        title={pwUser ? `Reset password for ${pwUser.firstName} ${pwUser.lastName}` : 'Reset password'}
        description="All of their existing sessions will be revoked immediately."
        onClose={() => !pwBusy && setPwUser(null)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setPwUser(null)} disabled={pwBusy}>
              Cancel
            </button>
            <button type="submit" form="reset-pw-form" className="btn btn-gold" disabled={pwBusy}>
              {pwBusy ? 'Resetting…' : 'Reset password'}
            </button>
          </>
        }
      >
        <form id="reset-pw-form" onSubmit={submitPw} className="space-y-4" noValidate>
          {pwError && (
            <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
              {pwError}
            </div>
          )}
          <Field label="New password" htmlFor="rp-pw" hint="10+ characters with upper, lower and a number">
            <input id="rp-pw" type="text" autoComplete="off" className="input font-mono" value={pwForm.newPassword} onChange={(e) => setPwForm((f) => ({ ...f, newPassword: e.target.value }))} disabled={pwBusy} />
          </Field>
          <Field label="Confirm new password" htmlFor="rp-confirm">
            <input id="rp-confirm" type="text" autoComplete="off" className="input font-mono" value={pwForm.confirm} onChange={(e) => setPwForm((f) => ({ ...f, confirm: e.target.value }))} disabled={pwBusy} />
          </Field>
        </form>
      </Modal>

      {/* Edit role permissions */}
      <Modal
        open={Boolean(permRole)}
        title={permRole ? `Permissions · ${permRole.name}` : 'Permissions'}
        description="Changes apply immediately to every member holding this role."
        onClose={() => !permBusy && setPermRole(null)}
        wide
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setPermRole(null)} disabled={permBusy}>
              Cancel
            </button>
            <button type="button" className="btn btn-gold" onClick={submitPerm} disabled={permBusy}>
              {permBusy ? 'Saving…' : `Save (${permSelection.size} selected)`}
            </button>
          </>
        }
      >
        {permError && (
          <div role="alert" className="mb-4 rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
            {permError}
          </div>
        )}
        <input type="search" className="input mb-4" placeholder="Filter permissions…" value={permSearch} onChange={(e) => setPermSearch(e.target.value)} aria-label="Filter permissions" />
        {catalogByModule.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-2">No permissions match “{permSearch}”.</p>
        ) : (
          <div className="space-y-4">
            {catalogByModule.map(([module, perms]) => {
              const codes = perms.map((p) => p.code);
              const allOn = codes.every((c) => permSelection.has(c));
              return (
                <fieldset key={module} className="rounded-xl border border-line p-3">
                  <legend className="flex items-center gap-2 px-1 text-xs font-bold uppercase tracking-wider text-ink-2">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-[var(--gold)]"
                      checked={allOn}
                      onChange={(e) => toggleModule(module, codes, e.target.checked)}
                      aria-label={`Toggle all ${module} permissions`}
                    />
                    {module.replace(/_/g, ' ')}
                  </legend>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {perms.map((p) => (
                      <label key={p.code} className="flex items-start gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--gold)]" checked={permSelection.has(p.code)} onChange={() => togglePerm(p.code)} />
                        <span>
                          <span className="font-medium">{p.name}</span>
                          <span className="block font-mono text-[11px] text-ink-2">{p.code}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </div>
        )}
      </Modal>
    </div>
  );
}
