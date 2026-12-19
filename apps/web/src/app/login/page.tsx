'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AuthShell } from '@/components/AuthShell';
import { Field, Spinner } from '@/components/ui';

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; firstName: string; lastName: string; tenantId: string | null; isPlatformAdmin: boolean };
}

export default function LoginPage() {
  const router = useRouter();
  const { reload } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fe: { email?: string; password?: string } = {};
    if (!email.trim()) fe.email = 'Email is required';
    else if (!/^\S+@\S+\.\S+$/.test(email.trim())) fe.email = 'Enter a valid email address';
    if (!password) fe.password = 'Password is required';
    setFieldErrors(fe);
    if (Object.keys(fe).length) return;

    setSubmitting(true);
    setError(null);
    try {
      const res = await api<LoginResponse>('/auth/login', { method: 'POST', body: { email: email.trim(), password }, skipRefresh: true });
      await reload();
      router.replace(res.user.isPlatformAdmin ? '/platform' : '/app');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in right now. Please try again.');
      setSubmitting(false);
    }
  };

  const fillDemo = () => {
    setEmail('owner@demo.aurevia.app');
    setPassword('AureviaDemo#2026');
    setFieldErrors({});
  };

  return (
    <AuthShell>
      <div>
        <p className="eyebrow">Welcome back</p>
        <h1 className="mt-2 text-3xl font-extrabold">Sign in to AUREVIA</h1>
        <p className="mt-2 text-sm text-ink-2">Access your business dashboard, kitchen display, POS or the platform console.</p>

        <form onSubmit={submit} className="mt-8 space-y-4" noValidate>
          {error && (
            <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
              {error}
            </div>
          )}

          <Field label="Email address" htmlFor="email" error={fieldErrors.email}>
            <input
              id="email"
              type="email"
              autoComplete="email"
              className={`input ${fieldErrors.email ? 'input-error' : ''}`}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@yourbusiness.com"
              aria-invalid={Boolean(fieldErrors.email)}
              disabled={submitting}
            />
          </Field>

          <Field label="Password" htmlFor="password" error={fieldErrors.password}>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className={`input pr-16 ${fieldErrors.password ? 'input-error' : ''}`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Your password"
                aria-invalid={Boolean(fieldErrors.password)}
                disabled={submitting}
              />
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-semibold text-ink-2 hover:text-ink"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                tabIndex={-1}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </Field>

          <button type="submit" className="btn btn-gold w-full py-3" disabled={submitting}>
            {submitting ? <Spinner size={16} /> : null}
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 text-sm text-ink-2">
          <span>
            New to AUREVIA?{' '}
            <Link href="/register" className="link">
              Create your business account
            </Link>
          </span>
        </div>

        <div className="mt-8 rounded-xl border border-dashed border-line bg-surface-2/60 px-4 py-3 text-xs text-ink-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Exploring the demo environment?</span>
            <button type="button" className="link" onClick={fillDemo}>
              Use demo owner account
            </button>
          </div>
          <p className="mt-1">Demo owner: owner@demo.aurevia.app · Platform admin: admin@aurevia.app</p>
        </div>
      </div>
    </AuthShell>
  );
}
