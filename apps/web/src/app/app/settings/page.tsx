'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { bpsToPercent, formatMinor, percentToBps } from '@/lib/format';
import type { TenantSettings } from '@/lib/types';
import { useToast } from '@/components/Toast';
import { ErrorState, Field, PageHeader, SkeletonRows, StatusBadge } from '@/components/ui';

const TIMEZONES = ['Africa/Addis_Ababa', 'Africa/Nairobi', 'Africa/Djibouti', 'Africa/Khartoum', 'Africa/Cairo', 'UTC'];

interface SettingsForm {
  name: string;
  phone: string;
  email: string;
  address: string;
  currency: string;
  timezone: string;
  locale: string;
  taxPercent: string;
  servicePercent: string;
  logoUrl: string;
}

export default function SettingsPage() {
  const { me, reload, hasPermission } = useAuth();
  const toast = useToast();
  const canUpdate = hasPermission('settings:update');
  const [tenant, setTenant] = useState<TenantSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const fillForm = (t: TenantSettings): SettingsForm => ({
    name: t.name,
    phone: t.phone ?? '',
    email: t.email ?? '',
    address: t.address ?? '',
    currency: t.currency,
    timezone: t.timezone,
    locale: t.locale,
    taxPercent: bpsToPercent(t.taxRateBps),
    servicePercent: bpsToPercent(t.serviceChargeBps),
    logoUrl: t.logoUrl ?? '',
  });

  const load = useCallback(() => {
    setError(null);
    api<TenantSettings>('/tenants/current')
      .then((t) => {
        setTenant(t);
        setForm(fillForm(t));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load business settings'));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const set = (key: keyof SettingsForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = e.target.value;
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setErrors((prev) => ({ ...prev, [key]: '' }));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const fe: Record<string, string> = {};
    if (form.name.trim().length < 2) fe.name = 'Business name must be at least 2 characters';
    if (form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim())) fe.email = 'Enter a valid email address';
    if (!/^[A-Za-z]{3}$/.test(form.currency.trim())) fe.currency = 'Use a 3-letter ISO currency code, e.g. ETB';
    const tax = percentToBps(form.taxPercent);
    if (tax === null) fe.taxPercent = 'Enter a percentage between 0 and 100';
    const svc = percentToBps(form.servicePercent);
    if (svc === null) fe.servicePercent = 'Enter a percentage between 0 and 100';
    setErrors(fe);
    if (Object.keys(fe).length) return;

    setSaving(true);
    setSaveError(null);
    try {
      const updated = await api<TenantSettings>('/tenants/current', {
        method: 'PATCH',
        body: {
          name: form.name.trim(),
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
          address: form.address.trim() || null,
          currency: form.currency.trim().toUpperCase(),
          timezone: form.timezone,
          locale: form.locale,
          taxRateBps: tax,
          serviceChargeBps: svc,
          logoUrl: form.logoUrl.trim() || null,
        },
      });
      setTenant(updated);
      setForm(fillForm(updated));
      await reload();
      toast.success('Business settings saved');
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Unable to save settings');
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    if (!tenant) return;
    setForm(fillForm(tenant));
    setErrors({});
    setSaveError(null);
  };

  if (error) {
    return (
      <div>
        <PageHeader title="Business settings" />
        <div className="card">
          <ErrorState message={error} onRetry={load} />
        </div>
      </div>
    );
  }

  const dirty = tenant && form ? JSON.stringify(form) !== JSON.stringify(fillForm(tenant)) : false;

  return (
    <div>
      <PageHeader title="Business settings" subtitle="Profile, regional preferences and the tax and service defaults used when billing." />

      <div className="grid gap-6 lg:grid-cols-[1.4fr_0.6fr]">
        <div className="card p-5 sm:p-6">
          {!form ? (
            <SkeletonRows rows={8} />
          ) : (
            <form onSubmit={save} className="space-y-5" noValidate>
              {saveError && (
                <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
                  {saveError}
                </div>
              )}
              {!canUpdate && (
                <div className="rounded-xl border border-line bg-surface-2 px-4 py-3 text-sm text-ink-2">
                  Your role can view these settings but not change them. Ask a business owner to update them.
                </div>
              )}
              <fieldset disabled={!canUpdate || saving} className="space-y-5">
                <div>
                  <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-ink-2">Profile</h2>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Business name" htmlFor="s-name" error={errors.name} className="sm:col-span-2">
                      <input id="s-name" className={`input ${errors.name ? 'input-error' : ''}`} value={form.name} onChange={set('name')} />
                    </Field>
                    <Field label="Phone" htmlFor="s-phone">
                      <input id="s-phone" className="input" value={form.phone} onChange={set('phone')} placeholder="+251 …" />
                    </Field>
                    <Field label="Email" htmlFor="s-email" error={errors.email}>
                      <input id="s-email" type="email" className={`input ${errors.email ? 'input-error' : ''}`} value={form.email} onChange={set('email')} />
                    </Field>
                    <Field label="Address" htmlFor="s-address" className="sm:col-span-2">
                      <input id="s-address" className="input" value={form.address} onChange={set('address')} placeholder="Street, city" />
                    </Field>
                    <Field label="Logo URL" htmlFor="s-logo" hint="Optional https link used on receipts and guest pages" className="sm:col-span-2">
                      <input id="s-logo" type="url" className="input" value={form.logoUrl} onChange={set('logoUrl')} placeholder="https://…" />
                    </Field>
                  </div>
                </div>

                <div className="border-t border-line pt-5">
                  <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-ink-2">Regional &amp; currency</h2>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Currency" htmlFor="s-currency" error={errors.currency} hint="3-letter code">
                      <input id="s-currency" className={`input font-mono uppercase ${errors.currency ? 'input-error' : ''}`} maxLength={3} value={form.currency} onChange={set('currency')} />
                    </Field>
                    <Field label="Timezone" htmlFor="s-tz">
                      <select id="s-tz" className="input" value={form.timezone} onChange={set('timezone')}>
                        {Array.from(new Set([form.timezone, ...TIMEZONES])).map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Language" htmlFor="s-locale" hint="Amharic translation is being rolled out across modules">
                      <select id="s-locale" className="input" value={form.locale} onChange={set('locale')}>
                        <option value="en">English</option>
                        <option value="am">አማርኛ (Amharic)</option>
                      </select>
                    </Field>
                  </div>
                </div>

                <div className="border-t border-line pt-5">
                  <h2 className="mb-1 text-sm font-bold uppercase tracking-wider text-ink-2">Billing defaults</h2>
                  <p className="mb-3 text-xs text-ink-2">Applied when orders and bills are calculated on the server. Individual menu items may override the tax rate.</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="VAT / tax rate (%)" htmlFor="s-tax" error={errors.taxPercent} hint="e.g. 15 for Ethiopia&apos;s standard VAT">
                      <input id="s-tax" type="number" min={0} max={100} step="0.01" className={`input tabular ${errors.taxPercent ? 'input-error' : ''}`} value={form.taxPercent} onChange={set('taxPercent')} />
                    </Field>
                    <Field label="Service charge (%)" htmlFor="s-svc" error={errors.servicePercent} hint="Optional, applied after discounts">
                      <input id="s-svc" type="number" min={0} max={100} step="0.01" className={`input tabular ${errors.servicePercent ? 'input-error' : ''}`} value={form.servicePercent} onChange={set('servicePercent')} />
                    </Field>
                  </div>
                </div>

                {canUpdate && (
                  <div className="flex items-center justify-end gap-2 border-t border-line pt-5">
                    <button type="button" className="btn btn-outline" onClick={reset} disabled={!dirty || saving}>
                      Discard changes
                    </button>
                    <button type="submit" className="btn btn-gold" disabled={!dirty || saving}>
                      {saving ? 'Saving…' : 'Save settings'}
                    </button>
                  </div>
                )}
              </fieldset>
            </form>
          )}
        </div>

        <div className="space-y-6">
          <section className="card p-5">
            <h2 className="text-base font-bold">Workspace</h2>
            {!tenant ? (
              <SkeletonRows rows={3} />
            ) : (
              <dl className="mt-3 space-y-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-2">Status</dt>
                  <dd>
                    <StatusBadge status={tenant.status} />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-2">Workspace slug</dt>
                  <dd className="font-mono text-xs">{tenant.slug}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-2">Business type</dt>
                  <dd className="capitalize">{tenant.businessType.replace(/_/g, ' ').toLowerCase()}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-2">Branches</dt>
                  <dd className="tabular">{tenant.counts.branches}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-2">Users</dt>
                  <dd className="tabular">{tenant.counts.users}</dd>
                </div>
              </dl>
            )}
          </section>

          <section className="card p-5">
            <h2 className="text-base font-bold">Subscription</h2>
            {!tenant?.subscription ? (
              <p className="mt-2 text-sm text-ink-2">No subscription information.</p>
            ) : (
              <dl className="mt-3 space-y-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-2">Plan</dt>
                  <dd className="font-semibold">{tenant.subscription.planName}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-2">Status</dt>
                  <dd>
                    <StatusBadge status={tenant.subscription.status} />
                  </dd>
                </div>
                {tenant.subscription.plan?.priceMonthlyMinor ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-2">Monthly price</dt>
                    <dd className="tabular">{formatMinor(tenant.subscription.plan.priceMonthlyMinor, me?.tenant?.currency ?? 'ETB')}</dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-2">Branch limit</dt>
                  <dd className="tabular">{tenant.subscription.maxBranches ?? 'Unlimited'}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-2">User limit</dt>
                  <dd className="tabular">{tenant.subscription.maxUsers ?? 'Unlimited'}</dd>
                </div>
              </dl>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
