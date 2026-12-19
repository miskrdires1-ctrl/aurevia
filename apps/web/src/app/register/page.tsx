'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { formatMinor } from '@/lib/format';
import type { Plan } from '@/lib/types';
import { useAuth } from '@/lib/auth';
import { AuthShell } from '@/components/AuthShell';
import { Field, Spinner } from '@/components/ui';

const BUSINESS_TYPES: Array<{ value: string; label: string }> = [
  { value: 'HOTEL_AND_RESTAURANT', label: 'Hotel & Restaurant' },
  { value: 'HOTEL', label: 'Hotel' },
  { value: 'RESTAURANT', label: 'Restaurant' },
  { value: 'CAFE', label: 'Café' },
  { value: 'OTHER', label: 'Other hospitality business' },
];

interface FormState {
  businessName: string;
  businessType: string;
  branchName: string;
  ownerFirstName: string;
  ownerLastName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  planCode: string;
}

const INITIAL: FormState = {
  businessName: '',
  businessType: 'HOTEL_AND_RESTAURANT',
  branchName: '',
  ownerFirstName: '',
  ownerLastName: '',
  email: '',
  phone: '',
  password: '',
  confirmPassword: '',
  planCode: 'PROFESSIONAL',
};

function passwordIssues(pw: string): string[] {
  const issues: string[] = [];
  if (pw.length < 10) issues.push('at least 10 characters');
  if (!/[a-z]/.test(pw)) issues.push('a lowercase letter');
  if (!/[A-Z]/.test(pw)) issues.push('an uppercase letter');
  if (!/\d/.test(pw)) issues.push('a number');
  return issues;
}

function RegisterForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { reload } = useAuth();
  const [form, setForm] = useState<FormState>(INITIAL);
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const requested = params.get('plan');
    api<Plan[]>('/plans', { skipRefresh: true })
      .then((list) => {
        setPlans(list);
        if (requested && list.some((p) => p.code === requested.toUpperCase())) {
          setForm((f) => ({ ...f, planCode: requested.toUpperCase() }));
        } else if (list.some((p) => p.code === f_defaultPlan)) {
          setForm((f) => ({ ...f, planCode: f_defaultPlan }));
        }
      })
      .catch((err) => setPlansError(err instanceof ApiError ? err.message : 'Unable to load plans'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const passwordHints = useMemo(() => passwordIssues(form.password), [form.password]);

  const validate = (): boolean => {
    const e: Partial<Record<keyof FormState, string>> = {};
    if (form.businessName.trim().length < 2) e.businessName = 'Enter your business name (at least 2 characters)';
    if (!form.ownerFirstName.trim()) e.ownerFirstName = 'First name is required';
    if (!form.ownerLastName.trim()) e.ownerLastName = 'Last name is required';
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) e.email = 'Enter a valid email address';
    if (passwordHints.length) e.password = `Password needs ${passwordHints.join(', ')}`;
    if (form.confirmPassword !== form.password) e.confirmPassword = 'Passwords do not match';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setSubmitError(null);
    if (!validate()) return;
    setSubmitting(true);
    try {
      await api('/auth/register-business', {
        method: 'POST',
        skipRefresh: true,
        body: {
          businessName: form.businessName.trim(),
          businessType: form.businessType,
          branchName: form.branchName.trim() || undefined,
          ownerFirstName: form.ownerFirstName.trim(),
          ownerLastName: form.ownerLastName.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || undefined,
          password: form.password,
          planCode: form.planCode,
        },
      });
      await reload();
      router.replace('/app');
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : 'Unable to create your account right now. Please try again.');
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <div>
        <p className="eyebrow">Get started</p>
        <h1 className="mt-2 text-3xl font-extrabold">Create your business account</h1>
        <p className="mt-2 text-sm text-ink-2">
          You&apos;ll get your own isolated workspace, a default branch and a free trial. Already registered?{' '}
          <Link href="/login" className="link">
            Sign in
          </Link>
        </p>

        <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
          {submitError && (
            <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
              {submitError}
            </div>
          )}

          <fieldset disabled={submitting} className="space-y-4">
            <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-2">Your business</legend>
            <Field label="Business name" htmlFor="businessName" error={errors.businessName}>
              <input id="businessName" className={`input ${errors.businessName ? 'input-error' : ''}`} value={form.businessName} onChange={set('businessName')} placeholder="e.g. Selam Hotel & Restaurant" autoComplete="organization" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Business type" htmlFor="businessType">
                <select id="businessType" className="input" value={form.businessType} onChange={set('businessType')}>
                  {BUSINESS_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="First branch name" htmlFor="branchName" hint="Optional — defaults to “Main Branch”">
                <input id="branchName" className="input" value={form.branchName} onChange={set('branchName')} placeholder="Main Branch" />
              </Field>
            </div>

            <legend className="!mb-2 pt-2 text-xs font-bold uppercase tracking-wider text-ink-2">Owner account</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="First name" htmlFor="ownerFirstName" error={errors.ownerFirstName}>
                <input id="ownerFirstName" className={`input ${errors.ownerFirstName ? 'input-error' : ''}`} value={form.ownerFirstName} onChange={set('ownerFirstName')} autoComplete="given-name" />
              </Field>
              <Field label="Last name" htmlFor="ownerLastName" error={errors.ownerLastName}>
                <input id="ownerLastName" className={`input ${errors.ownerLastName ? 'input-error' : ''}`} value={form.ownerLastName} onChange={set('ownerLastName')} autoComplete="family-name" />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Email address" htmlFor="regEmail" error={errors.email}>
                <input id="regEmail" type="email" className={`input ${errors.email ? 'input-error' : ''}`} value={form.email} onChange={set('email')} placeholder="you@yourbusiness.com" autoComplete="email" />
              </Field>
              <Field label="Phone" htmlFor="phone" hint="Optional">
                <input id="phone" className="input" value={form.phone} onChange={set('phone')} placeholder="+251 …" autoComplete="tel" />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Password" htmlFor="regPassword" error={errors.password} hint="10+ characters with upper, lower and a number">
                <input id="regPassword" type="password" className={`input ${errors.password ? 'input-error' : ''}`} value={form.password} onChange={set('password')} autoComplete="new-password" />
              </Field>
              <Field label="Confirm password" htmlFor="confirmPassword" error={errors.confirmPassword}>
                <input id="confirmPassword" type="password" className={`input ${errors.confirmPassword ? 'input-error' : ''}`} value={form.confirmPassword} onChange={set('confirmPassword')} autoComplete="new-password" />
              </Field>
            </div>
            {form.password && passwordHints.length > 0 && (
              <p className="text-xs text-ink-2" aria-live="polite">
                Still needed: {passwordHints.join(', ')}.
              </p>
            )}

            <legend className="!mb-2 pt-2 text-xs font-bold uppercase tracking-wider text-ink-2">Choose a plan</legend>
            {plansError && (
              <div role="alert" className="rounded-xl border border-line bg-surface-2 px-4 py-3 text-sm text-ink-2">
                Plans couldn&apos;t be loaded ({plansError}). You can still register on the default plan.
              </div>
            )}
            {!plans && !plansError && <div className="skeleton h-24 w-full" aria-hidden />}
            {plans && (
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Subscription plan">
                {plans.map((plan) => {
                  const active = form.planCode === plan.code;
                  return (
                    <label
                      key={plan.code}
                      className={`flex cursor-pointer flex-col rounded-xl border p-3 transition ${active ? 'border-[var(--gold)] bg-[rgba(214,173,89,0.08)] ring-2 ring-[var(--gold)]/40' : 'border-line hover:border-[var(--gold)]/60'}`}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-sm font-bold">
                          <input type="radio" name="planCode" value={plan.code} checked={active} onChange={set('planCode')} className="accent-[var(--gold)]" />
                          {plan.name}
                        </span>
                        <span className="text-xs font-semibold tabular text-ink-2">{plan.priceMonthlyMinor === 0 ? 'Custom' : `${formatMinor(plan.priceMonthlyMinor, plan.currency)}/mo`}</span>
                      </span>
                      <span className="mt-1 pl-6 text-xs text-ink-2">
                        {plan.trialDays}-day trial · {plan.maxBranches === null ? 'Unlimited branches' : `${plan.maxBranches} branch${plan.maxBranches > 1 ? 'es' : ''}`}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            <button type="submit" className="btn btn-gold w-full py-3" disabled={submitting}>
              {submitting ? <Spinner size={16} /> : null}
              {submitting ? 'Creating your workspace…' : 'Create account & start trial'}
            </button>
            <p className="text-center text-xs text-ink-2">By creating an account you agree to use the platform lawfully and keep your credentials secure.</p>
          </fieldset>
        </form>
      </div>
    </AuthShell>
  );
}

const f_defaultPlan = 'PROFESSIONAL';

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="p-10 text-sm text-ink-2">Loading…</div>}>
      <RegisterForm />
    </Suspense>
  );
}
