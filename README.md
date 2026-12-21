# AUREVIA — Premium Hotel & Restaurant Management Ecosystem

**Hospitality, beautifully connected.**

AUREVIA is a multi-tenant SaaS platform that connects the guest's phone, the waiter's floor, the kitchen, the cash desk, the front desk and the back office into one coherent system: QR ordering, kitchen display, POS & payments, rooms & reservations, housekeeping, inventory & recipes, staff, reports and read-only AI insights.

The product is delivered in four surfaces that share one design language (dark `#171615`, gold `#D6AD59`, warm `#F8F7F3`):

| Surface | Location | Purpose |
| --- | --- | --- |
| **AUREVIA MANAGE** | `apps/web` (Next.js 15) | Responsive dashboard for owners, managers and platform admins |
| **AUREVIA API** | `apps/api` (NestJS 11 + Prisma + PostgreSQL) | Multi-tenant backend, source of truth for all data, permissions and money |
| **AUREVIA MOBILE** | `apps/android` (Kotlin, Compose, Room) | Offline-first staff app for waiters, kitchen, cashiers and reception; debug APK at `dist/AUREVIA-Mobile-v1.1-debug.apk` ([release](https://github.com/miskrdires1-ctrl/aurevia/releases/tag/v1.1.0)) |
| **AUREVIA GUEST** | `apps/web/src/app/guest/[token]` | Tokenised web ordering experience opened from a table QR code: menu with per-item prep minutes, configurator, cart, live order tracking with ETA, payment instructions with the business's Telebirr / CBE Birr / BOA / bank account numbers, waiter / bill requests and feedback |

Brand assets (gold emblem extracted from the provided logo, lockups and icons) are in `branding/`.

## Live demo

**https://porcelain-demands-oem-wholesale.trycloudflare.com** — a public preview of AUREVIA MANAGE (web console + API) served through a Cloudflare Quick Tunnel from the development machine. The preview is temporary: the address changes if the tunnel process restarts. The Next.js console proxies `/api/v1` to the NestJS API on the same origin, so sign-in cookies stay first-party.

- Guest QR example (VIP Lounge 1, Bole Main): **https://porcelain-demands-oem-wholesale.trycloudflare.com/guest/aAC71aGPM2a5hXLgB9foF178m61Ps3SP**

- Sign in with the demo owner **owner@demo.aurevia.app** / **AureviaDemo#2026** (or the *Use demo owner account* button on `/login`). Staff accounts `waiter@`, `kitchen@`, `cashier@`, `frontdesk@`, `gm@`, `finance@demo.aurevia.app` share the same password; the platform-admin password is rotated in hosted demos.
- For a permanent `*.vercel.app` deployment (Next.js console + serverless NestJS API + Neon PostgreSQL), see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). The repository ships `vercel.json`, `api/index.js` and `apps/api/src/serverless.ts` for it.

## End-to-end service flow (QR → kitchen → waiter → cashier → proof → KPI)

1. **Guest scans the table QR** — the menu shows every dish with its preparation time in minutes; the guest adds items to a cart (tax computed by the server), places the order and immediately sees the live status timeline and ETA ("About 15 min · Estimated ready by …").
2. **Order goes straight to kitchen and waiter** — guest orders are auto-confirmed and a kitchen ticket is created automatically. The kitchen advances it Queued → Preparing → Ready (the guest's page updates live); the waiter delivers and marks the order Served.
3. **Cashier sends the bill to the guest** — from POS the cashier sends a payment request; the guest's phone shows "Pay your bill" with the amount and the configured account numbers (Telebirr, CBE Birr, Bank of Abyssinia, CBE bank transfer), editable under Finance → Payment methods.
4. **Cashier marks the money received** — this records a real verified payment (method + transaction reference, idempotency key `payreq-<id>`), issues a receipt, settles the bill and completes the order. A second receive is rejected (409).
5. **Waiter photographs the transaction** — in the Android app the waiter takes a photo of the guest's confirmation SMS/transaction; it is downscaled, JPEG-compressed and uploaded as the payment request's proof document (server checks the image magic bytes and size). The cashier sees the photo on the bill in POS and can enlarge it; the photo is served `no-store` with auth.
6. **KPIs (`/app/kpi`)** — owner/manager dashboard: order timings (acknowledge, kitchen prep, serve, dining, total), kitchen on-time %, guest QR share, payment requests sent/received, **proof coverage %** and awaiting-proof count, average time to receive and to proof per cashier, collections by method (labelled money collected — not profit), waiter stats and guest feedback with ratings and comments. The **owner sees every branch** and an owner-only branch comparison; a **manager is scoped to their own branch**.
7. **Roles** — owners, managers, finance and inventory use the web console; waiter, kitchen, cashier and front-desk use the Android APK (floor-staff accounts signing in on the web are shown "Use the AUREVIA mobile app").
8. **Guest feedback** — after paying, the guest can rate the visit (1–5 stars) and leave a comment; it appears under the KPIs for the branch.

## Repository layout

```
apps/
  api/        NestJS API — auth, RBAC, tenants, branches, users, roles, audit, platform,
              restaurant (menu, QR codes, tables, orders, kitchen display, service requests,
              waiter assignments, public guest endpoints), finance (POS registers, shifts,
              bills, discounts, split bills, payments + provider adapters + signed webhooks,
              receipts, refunds, expenses, append-only ledger, finance reports),
              realtime Socket.IO gateway
              prisma/schema.prisma (71 models), migrations (4), seed.ts, test (unit + e2e)
  web/        Next.js App Router — landing, login, register, /guest/[token] guest app,
              /app dashboard (overview, branches, team, settings, audit, menu, orders,
              kitchen, tables & QR, service requests, POS, finance, reports), /platform console
  android/    AUREVIA MOBILE (Gradle project, package com.aurevia.app)
branding/     Emblem and lockups used by web and Android
dist/         Built APKs
docs/         ARCHITECTURE.md, DECISIONS.md (ADRs), ERD.md, API.md, openapi.json
```

## Getting started

Requirements: Node.js ≥ 20 (developed on 24), npm 11. Docker is optional (embedded PostgreSQL is used locally).

```bash
npm install
cp .env.example apps/api/.env     # adjust secrets; see below

# 1. Start PostgreSQL
#    a) Local, zero-install (embedded PostgreSQL on port 54329):
npm run db:dev                  # keep this terminal running
#    b) or Docker:  docker compose up -d postgres

# 2. Apply migrations and seed
npm run db:migrate
npm run db:seed

# 3. Run the apps in two terminals
npm run dev:api                 # http://localhost:4000  (docs at /api/docs)
npm run dev:web                 # http://localhost:3000
```

The API reads `apps/api/.env` (copy it from `.env.example` and replace the `CHANGE_ME` values). For the embedded PostgreSQL instance use `postgresql://postgres:postgres@localhost:54329/aurevia?schema=public` for both `DATABASE_URL` and `DIRECT_DATABASE_URL` in development; with Docker use port `5432`.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` / `DIRECT_DATABASE_URL` | Runtime (RLS-restricted `aurevia_app` role) and migration connections |
| `JWT_ACCESS_SECRET` | HS256 signing secret for access tokens (set a long random value) |
| `JWT_ACCESS_TTL`, `REFRESH_TOKEN_TTL_DAYS` | Token lifetimes (defaults 15m, 14 days) |
| `COOKIE_SECURE`, `COOKIE_DOMAIN`, `WEB_ORIGINS` | Cookie and CORS settings |
| `APP_ENCRYPTION_KEY` | Key for encrypting provider credentials and webhook secrets at rest (AES-256-GCM) |
| `THROTTLE_TTL_SECONDS`, `THROTTLE_LIMIT`, `THROTTLE_LOGIN_LIMIT`, `THROTTLE_REGISTER_LIMIT`, `THROTTLE_REFRESH_LIMIT` | Rate limits |
| `AUTH_MAX_FAILED_ATTEMPTS`, `AUTH_LOCK_MINUTES` | Login lockout policy (defaults 5 attempts / 15 minutes) |
| `SEED_PLATFORM_EMAIL`, `SEED_PLATFORM_PASSWORD` | Platform admin account created by the seed |
| `NEXT_PUBLIC_API_URL` | API base URL used by the web app (default `http://localhost:4000/api/v1`) |

### Seeded accounts (development only)

| Account | Email | Password |
| --- | --- | --- |
| Platform admin (`/platform`) | `admin@aurevia.app` | `ChangeMe_Admin_123!` |
| Demo business owner | `owner@demo.aurevia.app` | `AureviaDemo#2026` |
| Demo staff (gm, restaurant, frontdesk, cashier, waiter, kitchen, housekeeping, inventory, finance `@demo.aurevia.app`) | see left | `AureviaDemo#2026` |

Demo tenant slug: `aurevia-demo` — "Aurevia Demo Hotel & Restaurant" on the BUSINESS plan. Change or remove these credentials before any real deployment.

### Trying Phase 2 (restaurant) locally

1. Sign in as the demo owner and open **Orders**, **Kitchen display**, **Tables & QR**, **Menu** and **Service requests** under Operations in the sidebar.
2. On **Tables & QR** open a table's QR dialog and click **Open guest menu** (or **Copy link**) — the guest app runs at `/guest/<token>` on the same origin.
3. Place an order as a guest: it appears on **Orders** as `PENDING`. Confirm it (its kitchen tickets are created), advance it to `PREPARING → READY → SERVED → COMPLETED` from the order or from the **Kitchen display** board; the guest page updates live.
4. From the guest app, **Call waiter / Request bill / Share feedback** create service requests that show up under **Service requests**; **+ New order** on **Orders** lets a waiter build an order for a table.

Seeded demo data for Bole Main: 4 kitchen stations (BAR, COLD, GRILL, MAIN) and a "Main Menu" with 5 categories, 18 dishes, variants and 3 modifier groups.

### Trying Phase 3 (POS & finance) locally

Seeded for the demo tenant: one register **Main Cashier (MAIN)** at Bole Main and five payment methods — **Cash** and **Bank transfer** enabled, **Telebirr**, **CBE Birr** and **Card** disabled until real credentials + a webhook signing secret are configured.

1. Sign in as the demo **cashier** (`cashier@demo.aurevia.app`) and open **POS** in the sidebar. With no shift open, click **Open shift**, pick the register and enter an opening float (e.g. 200.00). The banner shows the live expected drawer (float + cash payments − cash refunds).
2. **+ New sale** rings up a counter order (dine-in table or takeaway) at server-computed prices — the order goes to the kitchen and becomes a bill. Open a bill to apply a **discount** (recalculates service charge and tax) or **split** item quantities onto a second bill. **Take payment** records a full or partial payment: cash needs the cashier's open shift and accepts a tendered amount to compute change; bank transfer stays pending until verified; Telebirr / CBE Birr / Card stay pending until a signed provider webhook arrives. Settling a bill in full completes the order, posts the `SALE` ledger entry and emits `order.completed`.
3. **Close shift** counts the drawer and each non-cash tender, shows live variances and stores an immutable reconciliation summary (expected, counted, variance, notes).
4. Sign in as the demo **accountant** (`finance@demo.aurevia.app`) and open **Finance**: review **Payments** (verify bank transfers, cancel pending ones, open receipts), **Refunds** (request with a reason; a different user with `finance:refund` approves; cash payouts need the processor's own open shift at the branch, non-cash needs a provider reversal reference), **Expenses** (record; a second user approves — approval posts the ledger debit), **Shifts & registers** (register list, closed shifts with tender breakdown and reconciliation), **Ledger** (append-only: sale, payment, refund, expense, adjustment) and **Payment methods** (availability, credentials/secret flags, webhook URL, Configure dialog).
5. Open **Reports** (owner, accountant, manager or cashier): presets Today / Last 7 days / Last 30 days / This month, UTC date range, branch filter; KPIs for sales, profit (not cash), cash collected, outstanding balances and cash over/short, plus by-method, by-branch, daily and by-category tables and the server's definitions of every figure.
6. To exercise a provider webhook end-to-end: enable Telebirr in **Payment methods** with any credential and a signing secret (≥ 16 chars), take a Telebirr payment in POS (it stays pending), then `POST` to the webhook URL shown on the card with header `x-aurevia-signature: <hex HMAC-SHA256 of the raw JSON body with that secret>` and body `{"eventId":"evt-1","eventType":"payment.completed","reference":"PAY-000001","data":{"amountMinor":…,"currency":"ETB","providerTransactionId":"TB-123"}}`. Only then does the payment complete.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev:api` / `npm run dev:web` | Development servers (watch mode) |
| `npm run build:api` / `npm run build:web` | Production builds |
| `npm run test:api` | API unit tests (Jest — 51 tests incl. order state machine and pricing) |
| `npm run test:e2e:api` | API end-to-end tests against an isolated embedded PostgreSQL (55 tests in 7 suites: auth, RBAC/tenants, RLS, tenant-context, platform, restaurant + realtime, POS & finance) |
| `npm run db:dev` | Start local embedded PostgreSQL (port 54329, data in `apps/api/.pgdata`) |
| `npm run db:migrate` / `npm run db:seed` | Apply migrations / seed plans, roles, permissions, platform admin and demo tenant |
| `npm run openapi -w @aurevia/api` | Export the live OpenAPI document to `docs/openapi.json` |
| `npm run android:build` | Build AUREVIA MOBILE debug APK |

## Security model

- **Passwords**: Argon2id (m=19456, t=2, p=1). Login lockout after repeated failures.
- **Sessions**: short-lived access JWT bound to a server-side session and reloaded per request; opaque rotating refresh tokens (SHA-256 hashed at rest) with reuse detection that revokes the entire token family and raises a security event.
- **Authorization**: RBAC with 77 tenant permissions, 5 platform permissions and 13 role templates, enforced by guards on the backend. Cookie-auth mutations require `x-requested-with: aurevia-web`.
- **Tenant isolation**: `tenantId` on every tenant-owned row plus PostgreSQL Row-Level Security (ENABLE + FORCE) on 64 tables; the runtime role `aurevia_app` is non-superuser and cannot bypass RLS. Client-supplied tenant identifiers are never trusted.
- **Immutable financial history**: append-only triggers on `financial_transactions`, `audit_logs`, `receipts`, `stock_movements`, `order_status_history`; partial unique indexes allow one posting per ledger document and one open shift per register/cashier; CHECK constraints prevent negative money/stock; every mutation is written to the audit trail.
- **Money**: integer minor units and basis points only — no floating point anywhere in financial calculations. Discounts, splits, tax and totals are recomputed by the server.
- **Payments**: provider-independent adapters (Cash, Telebirr, CBE Birr, Bank transfer, Card). Cash completes at the till against the cashier's own open shift; bank transfer only after manual verification; external methods only after a signed provider webhook (`x-aurevia-signature`, HMAC-SHA256 over the raw body, deduplicated per event). Provider credentials and webhook secrets are AES-256-GCM encrypted and never returned. Payment success is never simulated.
- **Maker–checker**: refunds are requested, then approved by a different user, then processed (cash from the processor's own open shift; non-cash with a provider reversal reference); expenses are recorded, then approved by a different user. Corrections are new `ADJUSTMENT` ledger rows — history is never edited.
- **AI (Phase 6)**: read-only on tenant-scoped data; cannot move money, approve refunds, change permissions or delete records.

See [docs/DECISIONS.md](docs/DECISIONS.md) for the ADRs and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the system overview and [docs/ERD.md](docs/ERD.md) for the data model.

## Phases

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Foundation: monorepo, design system, schema + RLS, auth, tenancy, RBAC, branches, audit, platform console, web dashboard shell, Android rebrand, tests, docs | **Complete** |
| 2 | Restaurant MVP: menu, QR codes, guest ordering, waiters, KDS, WebSockets, guest app | **Complete** |
| 3 | POS & finance: shifts, bills, receipts, payment adapters, webhooks, refunds, ledger, reports | **Complete** |
| 4 | Hotel: rooms, reservations (double-booking safe), guests, check-in/out, housekeeping, room service | Next |
| 5 | Business management: inventory, recipes, purchasing, suppliers, employees, attendance, multi-branch reports | Planned |
| 6 | Intelligence & expansion: read-only AI insights, i18n (English + Amharic), enterprise features, optimisation | Planned |

## Docker

`docker-compose.yml` defines PostgreSQL 16, Redis (cache only) and the API image (`apps/api/Dockerfile`, build context = repository root). The API container applies migrations on start (`prisma migrate deploy`) and serves on port 4000. **Docker was not available in the build environment, so the compose stack and Dockerfile are provided but not runtime-verified.**

## Android (AUREVIA MOBILE)

`apps/android` is the AUREVIA staff app (Kotlin + Jetpack Compose, `com.aurevia.app`, launcher icon from the emblem, gold-on-dark theme), v1.1.0, wired to the live NestJS API. It is the floor-staff client for **waiters, kitchen staff, cashiers and receptionists**; owners, managers, finance and platform-admin accounts are stopped at sign-in with a "use the web console" screen and their mobile session is revoked. Rooms/Room cache + WorkManager provide cached reads and a queue for non-financial waiter transitions only — payments, refunds, discounts, splits, shift open/close and order cancellations always require a live connection and idempotency keys.

- Debug APK: `dist/AUREVIA-Mobile-v1.1-debug.apk` (also `apps/android/app/build/outputs/apk/debug/app-debug.apk`)
- Build/test: `./gradlew :app:testDebugUnitTest :app:assembleDebug` from `apps/android` (JDK 17+, Android SDK 36)
- Demo logins: `waiter@`, `kitchen@`, `cashier@`, `frontdesk@demo.aurevia.app`; `owner@`, `gm@`, `finance@demo.aurevia.app` show the web-console gate.
- Cashier bill screen and waiter order detail include the **guest payment** card: send the bill with account numbers, mark money received, cancel, view the waiter's transaction photo (8 s polling). The waiter card takes the photo with the device camera (`ActivityResultContracts.TakePicture` + FileProvider) and uploads it as base64 JPEG. These financial actions are live-only (never queued offline).
- 67 JVM unit tests; release APK: https://github.com/miskrdires1-ctrl/aurevia/releases/download/v1.1.0/AUREVIA-Mobile-v1.1-debug.apk The server address defaults to `http://10.0.2.2:4000` (emulator) and is editable on the sign-in screen.
- See [docs/ANDROID.md](docs/ANDROID.md) for the role gate, screens, offline rules, test inventory and live-API verification.
- **Not yet verified on a device/emulator** (none available in the build environment): verified by compilation, JVM unit tests against recorded live API payloads and read-only live API checks, not by on-device UI interaction.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — system shape, modules, request pipeline, realtime events
- [docs/DECISIONS.md](docs/DECISIONS.md) — architecture decision records
- [docs/ERD.md](docs/ERD.md) — entity relationship diagrams by domain
- [docs/API.md](docs/API.md) — conventions and endpoint catalogue (Phases 1–3)
- [docs/ANDROID.md](docs/ANDROID.md) — staff app: role gate, screens, offline rules, tests
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — hosted Vercel + Neon deployment and the Cloudflare Tunnel preview
- [docs/openapi.json](docs/openapi.json) — OpenAPI 3 document
