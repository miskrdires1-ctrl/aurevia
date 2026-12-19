'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { formatMinor } from '@/lib/format';
import type { MeResponse, Plan } from '@/lib/types';
import { ThemeToggle } from '@/components/ThemeToggle';
import { BrandMark } from '@/components/Logo';
import { FEATURE_LABELS } from '@/lib/features';


const PILLARS = [
  {
    title: 'Restaurant service, reimagined',
    body: 'Guests scan a table QR code, browse a beautiful digital menu and order in seconds. Waiters, kitchen and cash desk stay in sync in real time.',
    icon: 'M4 5h16v14H4z M8 9h8 M8 13h5',
  },
  {
    title: 'Hotel operations in one flow',
    body: 'Rooms, reservations, check-in and check-out, housekeeping and room service — with availability locks that make double bookings impossible.',
    icon: 'M3 21V8l9-5 9 5v13 M9 21v-6h6v6',
  },
  {
    title: 'Finance you can reconcile',
    body: 'Integer-exact billing, cashier shifts, split payments, verified payment webhooks, refunds and an immutable ledger. No simulated payments, ever.',
    icon: 'M12 2v20 M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  },
  {
    title: 'Stock & purchasing that keep up',
    body: 'Recipes deduct ingredients automatically and atomically as dishes are sold. Low-stock alerts, waste, purchase orders and valuation are always current.',
    icon: 'M21 8l-9-5-9 5v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8',
  },
  {
    title: 'Insight without overreach',
    body: 'AI-assisted summaries, demand forecasts and anomaly hints computed from your own tenant-scoped data — read-only by design, never able to move money.',
    icon: 'M3 3v18h18 M7 15l4-5 3 3 4-6',
  },
  {
    title: 'Secure multi-tenant SaaS',
    body: 'Argon2id passwords, rotating refresh sessions, backend-enforced permissions, PostgreSQL row-level security and a complete audit trail.',
    icon: 'M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z M9 12l2 2 4-4',
  },
];

export default function LandingPage() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);

  const loadPlans = () => {
    setPlansError(null);
    api<Plan[]>('/plans', { skipRefresh: true })
      .then(setPlans)
      .catch((err) => setPlansError(err instanceof ApiError ? err.message : 'Unable to load plans'));
  };

  useEffect(() => {
    loadPlans();
    api<MeResponse>('/auth/me', { skipRefresh: true })
      .then(() => setSignedIn(true))
      .catch(() => setSignedIn(false));
  }, []);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line/70 bg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" aria-label="AUREVIA home">
            <BrandMark size={32} />
          </Link>
          <nav className="hidden items-center gap-6 text-sm font-medium text-ink-2 md:flex" aria-label="Main">
            <a href="#platform" className="hover:text-ink">Platform</a>
            <a href="#pricing" className="hover:text-ink">Pricing</a>
          </nav>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {signedIn ? (
              <Link href="/app" className="btn btn-gold btn-sm">Open dashboard</Link>
            ) : (
              <>
                <Link href="/login" className="btn btn-ghost btn-sm">Sign in</Link>
                <Link href="/register" className="btn btn-gold btn-sm">Start free trial</Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden bg-[#171615] text-[#f8f7f3]">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(700px 480px at 18% 0%, rgba(214,173,89,0.22), transparent 60%), radial-gradient(620px 500px at 95% 100%, rgba(214,173,89,0.10), transparent 60%)',
          }}
        />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:py-28">
          <div>
            <p className="eyebrow !text-[#d6ad59]">Hotel &amp; Restaurant Management Ecosystem</p>
            <h1 className="mt-4 font-[family-name:var(--font-display)] text-4xl font-extrabold leading-[1.08] sm:text-5xl lg:text-[3.4rem]">
              Run your hotel and restaurant with <span className="text-[#e9c77d]">quiet confidence.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-[#b7b2a8] sm:text-lg">
              AUREVIA connects the guest&apos;s phone, the waiter&apos;s floor, the kitchen, the cash desk, the front desk and the back office into
              one beautifully coherent platform — built for Ethiopian hospitality businesses and beyond.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/register" className="btn btn-gold px-5 py-3 text-base">Start your 14-day free trial</Link>
              <a href="#platform" className="btn px-5 py-3 text-base text-[#f8f7f3] border border-[#3d3a35] hover:bg-[#292724]">Explore the platform</a>
            </div>
            <p className="mt-4 text-xs text-[#8d887f]">No credit card required · Set up in minutes · Amharic &amp; English</p>
          </div>

          <div className="relative mx-auto w-full max-w-sm">
            <div className="rounded-[26px] border border-[#2f2c27] bg-[#1d1c1a]/90 p-6 shadow-[0_30px_80px_rgba(0,0,0,0.5)] backdrop-blur">
              <div className="flex justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/branding/emblem-transparent.png" alt="AUREVIA emblem" width={148} height={148} />
              </div>
              <p className="mt-4 text-center font-[family-name:var(--font-display)] text-xl font-extrabold tracking-[0.34em] text-[#e9c77d]">AUREVIA</p>
              <p className="mt-1 text-center text-xs tracking-[0.18em] text-[#8d887f] uppercase">Hospitality, beautifully connected.</p>
              <div className="mt-6 grid grid-cols-3 gap-2 text-center text-[11px] text-[#b7b2a8]">
                {['QR ordering', 'Kitchen display', 'POS & payments', 'Rooms & front desk', 'Inventory', 'Analytics'].map((x) => (
                  <span key={x} className="rounded-lg border border-[#2f2c27] bg-[#171615] px-2 py-2">{x}</span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Pillars */}
      <section id="platform" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20 sm:px-6">
        <div className="max-w-2xl">
          <p className="eyebrow">The platform</p>
          <h2 className="mt-2 text-3xl font-extrabold sm:text-4xl">Everything the shift needs. Nothing it doesn&apos;t.</h2>
          <p className="mt-3 text-base text-ink-2">
            Every module shares one data model, one permission system and one design language, so information never has to be re-entered or
            reconciled by hand.
          </p>
        </div>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {PILLARS.map((p) => (
            <article key={p.title} className="card p-6">
              <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-[#171615] text-[#e9c77d]">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={p.icon} />
                </svg>
              </div>
              <h3 className="text-base font-bold">{p.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-2">{p.body}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="scroll-mt-20 border-t border-line bg-surface-2/50">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="max-w-2xl">
            <p className="eyebrow">Pricing</p>
            <h2 className="mt-2 text-3xl font-extrabold sm:text-4xl">Plans that grow with your property</h2>
            <p className="mt-3 text-base text-ink-2">Prices in Ethiopian Birr, billed monthly. Every plan starts with a free trial.</p>
          </div>

          {plansError && (
            <div role="alert" className="card mt-8 flex flex-wrap items-center justify-between gap-3 p-5">
              <p className="text-sm text-ink-2">We couldn&apos;t load the plans right now: {plansError}</p>
              <button className="btn btn-outline btn-sm" onClick={loadPlans}>Try again</button>
            </div>
          )}

          {!plans && !plansError && (
            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4" aria-hidden>
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="card p-6">
                  <div className="skeleton h-5 w-24" />
                  <div className="skeleton mt-4 h-9 w-32" />
                  <div className="skeleton mt-5 h-4 w-full" />
                  <div className="skeleton mt-2 h-4 w-5/6" />
                  <div className="skeleton mt-6 h-10 w-full" />
                </div>
              ))}
            </div>
          )}

          {plans && (
            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
              {plans.map((plan) => {
                const featured = plan.code === 'BUSINESS';
                return (
                  <article key={plan.code} className={`card relative flex flex-col p-6 ${featured ? 'ring-2 ring-[var(--gold)]' : ''}`}>
                    {featured && (
                      <span className="badge badge-gold absolute -top-3 left-6">Most popular</span>
                    )}
                    <h3 className="text-lg font-bold">{plan.name}</h3>
                    <p className="mt-1 min-h-[40px] text-sm text-ink-2">{plan.description}</p>
                    <div className="mt-4">
                      {plan.priceMonthlyMinor === 0 ? (
                        <p className="font-[family-name:var(--font-display)] text-3xl font-extrabold">Custom</p>
                      ) : (
                        <p className="font-[family-name:var(--font-display)] text-3xl font-extrabold tabular">
                          {formatMinor(plan.priceMonthlyMinor, plan.currency)}
                          <span className="text-sm font-medium text-ink-2"> / month</span>
                        </p>
                      )}
                      <p className="mt-1 text-xs text-ink-2">
                        {plan.trialDays}-day free trial · {plan.maxBranches === null ? 'Unlimited branches' : `${plan.maxBranches} branch${plan.maxBranches > 1 ? 'es' : ''}`}
                        {plan.maxUsers !== null ? ` · up to ${plan.maxUsers} users` : ''}
                      </p>
                    </div>
                    <ul className="mt-5 flex-1 space-y-2 text-sm">
                      {FEATURE_LABELS.map(([key, label]) => {
                        const included = Boolean(plan.features?.[key]);
                        return (
                          <li key={key} className={`flex items-start gap-2 ${included ? '' : 'text-ink-2/60'}`}>
                            <span aria-hidden className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${included ? 'bg-[var(--gold)] text-[#171615]' : 'border border-line text-transparent'}`}>
                              ✓
                            </span>
                            <span className={included ? '' : 'line-through decoration-line'}>{label}</span>
                          </li>
                        );
                      })}
                    </ul>
                    <Link href={`/register?plan=${plan.code}`} className={`btn mt-6 w-full ${featured ? 'btn-gold' : 'btn-dark'}`}>
                      {plan.priceMonthlyMinor === 0 ? 'Talk to us' : 'Start free trial'}
                    </Link>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm text-ink-2 sm:flex-row sm:px-6">
          <BrandMark size={26} />
          <p>© {new Date().getFullYear()} AUREVIA · Hospitality, beautifully connected.</p>
        </div>
      </footer>
    </div>
  );
}
