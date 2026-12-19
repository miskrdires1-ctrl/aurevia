# AUREVIA — System Architecture

> Scope of this document: how the pieces of the AUREVIA ecosystem fit together and what exists today (Phases 1–3). Module-level details are added as phases land.

## 1. Product shape

AUREVIA is a multi-tenant SaaS for hotels and restaurants. One backend API and one shared database serve:

| Client | Folder | Stack | Purpose |
| --- | --- | --- | --- |
| **AUREVIA MANAGE** | `apps/web` | Next.js 15 (App Router), React 19, Tailwind CSS v4 | Business dashboard, onboarding, staff & roles, settings, audit log; Menu, Orders, Kitchen (KDS), Tables & QR, Service requests; POS terminal, Finance (payments, refunds, expenses, shifts & registers, ledger, payment methods), Reports; later Front desk, Inventory and the platform admin console |
| **AUREVIA API** | `apps/api` | NestJS 11, Prisma 6, PostgreSQL, Socket.IO | REST + WebSocket backend, auth, RBAC, RLS, audit, realtime events |
| **AUREVIA MOBILE** | `apps/android` | Kotlin, Jetpack Compose M3, Room, Hilt, WorkManager | Offline-first staff app (waiter orders, menu editor, KDS board, reports) rebranded to `com.aurevia.app` |
| **AUREVIA GUEST** | `apps/web/src/app/guest/[token]` | Same Next.js app, mobile-first | Public QR menu, item configurator, cart, ordering, live order tracking, waiter / bill requests, feedback |

A platform console (businesses, plans, subscriptions, MRR) is part of AUREVIA MANAGE at `/platform` and is restricted to platform administrators.

## 2. Repository layout

```
aurevia/
├─ apps/
│  ├─ api/                 NestJS API (see §3)
│  │  ├─ prisma/           schema.prisma, migrations/, seed.ts
│  │  ├─ scripts/          embedded-pg.mjs (local PostgreSQL)
│  │  ├─ src/              modules (auth, rbac, tenants, branches, users, audit, platform, health, realtime, …)
│  │  ├─ test/             e2e specs + embedded PostgreSQL lifecycle
│  │  └─ Dockerfile
│  ├─ web/                 Next.js app (see §4)
│  └─ android/             Gradle project (see §5)
├─ branding/               emblem + lockup source artwork (PNG)
├─ dist/                   built APKs
├─ docs/                   ARCHITECTURE.md, ERD.md, DECISIONS.md, API.md, openapi.json
├─ docker-compose.yml      postgres, redis (cache), api
└─ package.json            npm workspaces + root scripts
```

## 3. API (`apps/api`)

### 3.1 Request pipeline

```
HTTP → helmet → CORS (WEB_ORIGINS, credentials) → cookie-parser
     → ThrottlerGuard (per-IP limits; env-tunable)
     → JwtAuthGuard (Bearer or aurevia_access cookie; CSRF header check for unsafe cookie calls;
                     reloads user + session + tenant status + RBAC from DB)
     → PermissionsGuard (@Public | @PlatformAdminOnly | @RequirePermissions codes)
     → ValidationPipe (whitelist, forbidNonWhitelisted, transform)
     → Controller → Service → Prisma (PostgreSQL, RLS)
     → AllExceptionsFilter (uniform error shape { statusCode, error, message, path, timestamp })
```

Global prefix is `/api/v1`. Interactive docs at `/api/docs` (non-production); the exported contract is [`docs/openapi.json`](./openapi.json).

### 3.2 Modules (Phases 1–3)

| Module | Responsibility |
| --- | --- |
| `auth` | register-business, login (lockout), refresh rotation + reuse detection, logout / logout-all, `/auth/me`; `PasswordService` (Argon2id), `TokenService` (JWT + sessions), guards |
| `rbac` | permission catalog (`rbac.constants.ts`), role templates, `RbacService` (effective permissions, seeding, permission updates) |
| `tenants` | `/tenants/current` read/update, settings audit with before/after |
| `branches` | branch CRUD within the tenant, plan branch limit, last-branch protection, archive (soft delete) |
| `users` | staff users list/create/update/roles/reset-password, plan user limit, self/last-owner protections, session revocation on reset |
| `audit` | append-only `audit_logs` writer (transaction-aware) + tenant-scoped query API |
| `platform` | public `/plans`, `/platform/overview`, `/platform/tenants`, `/platform/tenants/:id/status` (suspend / reactivate / archive), MRR computation |
| `restaurant` — `menu` | menus → categories → items tree; item CRUD, availability toggle, dietary tags & allergens; variants and modifier groups (single/multiple, required, min/max selections); kitchen stations; branch-scoped |
| `restaurant` — `qr-codes` | random-token QR codes per table/room, list (active + revoked), create, revoke, rotate (revokes old token atomically and issues a new one) |
| `restaurant` — `tables` | dining tables per branch with status (`AVAILABLE`/`OCCUPIED`/`RESERVED`/`CLEANING`), capacity, zone; status changes emit realtime events |
| `restaurant` — `orders` | waiter-created orders and staff order list/detail; status state machine with an append-only `order_status_history`; server-side pricing (variant price, modifier deltas, tax in basis points); order numbers; cancel with reason; auto-frees the table when an order completes/cancels |
| `restaurant` — `kitchen` | KDS tickets created per station group when an order is confirmed (items routed by their station, default `MAIN`, ticket numbers `STATION-000001`, due time from prep minutes); queue per station with priority (`NORMAL`/`HIGH`/`URGENT`), status flow `QUEUED → PREPARING → READY → COMPLETED` (or `CANCELLED`); changing an order's status updates its tickets and vice versa |
| `restaurant` — `service-requests` | guest requests (call waiter, request bill, feedback with rating), staff list, acknowledge, resolve, close; feedback shows rating and handling staff |
| `restaurant` — `guest` | public QR-token endpoints: menu for the token's branch, place order (idempotent via `Idempotency-Key`), fetch own order by number, create service request / feedback; rate-limited, never exposes tenant internals |
| `restaurant` — `waiter-assignments` | assign / end waiter for a table, optional order link, active assignment list |
| `finance` — `pos` | cash registers (`finance:read` / `finance:manage`), cashier shifts (open on a register with an opening float — DB-enforced one OPEN shift per register and per cashier; close with counted cash and per-tender counts → server-computed expected totals, variances and an immutable reconciliation snapshot), bill list/detail, flat bill discount (recalculates service charge/tax/total server-side, only before any payment), split bill (moves item quantities to a new order, unpaid & undiscounted bills only); POS counter sales are created through the shared `createOrder` path (`POST /orders`) |
| `finance` — `payments` | provider-independent payment adapters (`CASH`, `BANK_TRANSFER`, `TELEBIRR`, `CBE_BIRR`, `CARD`): cash completes immediately against the caller's open shift; bank transfer waits for manual `verify`; external methods wait for a signed webhook; optional `Idempotency-Key` dedupe; `finalizeCompletion` locks the order row, updates `paidMinor`, writes the ledger `PAYMENT` credit, issues an immutable receipt and — when the bill is settled in full — completes the order, posts the `SALE` ledger entry and emits `order.completed` |
| `finance` — `providers` | payment-method configuration per tenant: enable/disable, credentials and webhook secret stored AES-256-GCM encrypted (never returned), opaque per-tenant webhook key/URL, availability rules (external method needs enabled + credentials + secret), audit |
| `finance` — `receipts` | append-only receipt snapshots (`RCP-000001…`) for payments and refunds; list by order/payment/type, detail |
| `finance` — `refunds` | maker–checker refunds: request (`pos:refund`) → approve/reject by a different user (`finance:refund`) → process (`finance:refund`): cash from the processor's own open shift at the payment's branch, or non-cash with a provider reversal reference; posts the `REFUND` ledger debit, updates the payment status, issues a refund receipt, emits `payment.refunded` |
| `finance` — `expenses` | record (`RECORDED`, `finance:manage`), approve by a different user (posts the `EXPENSE` ledger debit), void (voiding an approved expense posts an `ADJUSTMENT` credit) |
| `finance` — `ledger` | append-only `financial_transactions` writer (transaction-aware) + tenant ledger query; one non-`ADJUSTMENT` posting per `(tenant, type, referenceType, referenceId)` (partial unique index) |
| `finance` — `reports` | server-computed financial overview for a UTC date range (max 366 days, optional branch): sales, collections by method, outstanding balances, approved expenses by category, profit/margin, cash over/short, per-branch and per-day breakdowns, plus the `definitions` map shipped with every response |
| `health` | liveness + DB connectivity |
| `realtime` | Socket.IO gateway on namespace `/ws`: authenticates the access token (bearer or `aurevia_access` cookie), validates the session, joins `tenant:{tenantId}` and `user:{userId}` rooms; emits order, kitchen ticket, table, waiter and service-request events to the tenant room |
| `common` | `money.ts` (integer minor-unit arithmetic), `crypto.ts` (hashing, AES-256-GCM), `request-meta.ts`, exception filter, `auth.types.ts` decorators |
| `prisma` | PrismaService with request-scoped tenant context (AsyncLocalStorage → transaction-local GUCs `app.tenant_id` / `app.platform`), `runAsSystem` / `runWithTenant`, graceful shutdown |

### 3.3 Data layer

- 71 Prisma models covering the entire brief (72 tables): tenancy & billing, identity & RBAC, restaurant (menu, tables, QR, orders, kitchen), POS & finance (terminals, shifts, receipts, payments, refunds, ledger, expenses, reconciliation), hotel (rooms, reservations, guests, housekeeping, maintenance), inventory & purchasing, staff (employees, shifts, attendance), platform (providers, webhooks, notifications), documents.
- PostgreSQL enforces tenant isolation with RLS (64 tables), append-only ledgers via triggers, non-negative money/quantity CHECKs, and a btree_gist exclusion constraint for reservations. See [DECISIONS.md](./DECISIONS.md) ADR-003, ADR-008, ADR-013.
- Phase 3 migration (`pos_finance_constraints`) adds: a unique opaque `webhookKey` on `payment_providers`; partial unique indexes guaranteeing one `OPEN` shift per register and per cashier; a partial unique index allowing one non-`ADJUSTMENT` ledger posting per `(tenant, type, referenceType, referenceId)`; and nullable `kitchen_ticket_items.orderItemId` (set null on delete) so splitting a bill keeps kitchen ticket history.
- Money is integer minor units everywhere; rates are basis points.

### 3.4 Security controls in place

- Argon2id password hashing; password policy; login lockout + `login_attempts` + `security_events`.
- Rotating refresh sessions bound to access tokens; family reuse detection; immediate revocation on logout, reset, suspension.
- HttpOnly cookies + `x-requested-with` CSRF requirement for cookie-authenticated mutations; `COOKIE_SECURE` for HTTPS.
- Helmet headers (CSP delegated to the web app), strict CORS allow-list, per-route throttling.
- Global validation with unknown-field rejection → client cannot smuggle `tenantId`.
- Audit trail for auth, tenant settings, branches, users, roles, platform actions and every restaurant mutation (menu, QR, tables, orders, tickets, service requests).
- Guest surface: public endpoints are throttled per IP; a QR token is a 192-bit random value that resolves only its own branch/table (or room) and never returns tenant identifiers; the guest order endpoint accepts an idempotency key so retries never double-create orders; item availability, modifier rules, pricing, tax and totals are all recomputed server-side — the client's calculations are display-only; guests can only read orders via their own order number for their token.
- WebSockets require a valid, non-revoked session; events are emitted only to the tenant room.
- **Payments (Phase 3):** status is only moved to `COMPLETED` by (a) cash recorded at the till against the cashier's own open shift, (b) manual bank-transfer verification by a user with `payments:verify`, or (c) a provider webhook whose `x-aurevia-signature` HMAC-SHA256 over the raw body verifies against the tenant's stored secret. Nothing is simulated; external methods cannot be enabled/used without credentials and a webhook secret. Webhook deliveries are deduplicated per `(provider, eventId)`; amounts/currency in a completion webhook must match the pending payment; every delivery (including bad signatures) is stored on `webhook_events`.
- **Provider secrets:** credentials and webhook signing secrets are encrypted at rest (AES-256-GCM with `APP_ENCRYPTION_KEY`); the API returns only boolean flags (`hasCredentials`, `hasWebhookSecret`) and the opaque webhook URL — never secret values.
- **Money controls (Phase 3):** bill discounts, splits, payment amounts and change are recalculated/validated server-side in integer minor units (over-payment beyond the balance due is rejected); `POST /payments` accepts an idempotency key so retries cannot double-charge; completing a payment locks the order row before updating `paidMinor`.
- **Maker–checker:** a refund requester cannot approve it; an expense recorder cannot approve it. Cash refunds can only be paid out from the processor's own open shift at the payment's branch; non-cash refunds require a provider reversal reference.
- **Immutable history:** financial transactions (append-only trigger + one-posting-per-document index), receipts (snapshots, append-only), audit logs and order status history are never updated or deleted; correcting an approved expense posts an `ADJUSTMENT` credit.
- RBAC for finance: cashiers hold `pos:use`, `pos:discount`, `payments:read/create`; accountants hold `finance:*`, `payments:*`, `reports:*`, `pos:refund` but not `pos:use`; refund approval/processing needs `finance:refund`; provider configuration and expense approval need `finance:manage`.
- Secrets only via env (`JWT_ACCESS_SECRET`, `APP_ENCRYPTION_KEY`, DB URLs); nothing secret is committed; `.env.example` documents every variable.

### 3.5 Tests

- **Unit (Jest):** `money.spec.ts`, `crypto.spec.ts`, `rbac.spec.ts`, `restaurant/orders/order-state.spec.ts`, `restaurant/orders/pricing.spec.ts` — 51 tests (integer arithmetic, tamper detection, catalog/template invariants, order state machine transitions, server-side pricing with variants/modifiers/tax).
- **E2E (Jest + Supertest against real PostgreSQL via embedded-postgres):**
  - `auth.e2e-spec.ts` — registration, cookies, refresh rotation & reuse, logout, CSRF, lockout.
  - `rbac-and-tenants.e2e-spec.ts` — backend permission enforcement, live permission changes, role protections, plan limits, cross-tenant 404s, tenantId smuggling rejection.
  - `rls.e2e-spec.ts` — RLS executed as the non-superuser `aurevia_app` role: isolation, forged inserts, append-only triggers, CHECK constraints.
  - `tenant-context.e2e-spec.ts` — API requests through the RLS-enforced role: no context sees nothing, owner registration + branch create/read, cross-tenant isolation for users/branches/staff, server-side permission denial, platform visibility.
  - `platform.e2e-spec.ts` — plans, platform admin access, suspend/reactivate lifecycle, audit scoping.
  - `restaurant.e2e-spec.ts` — menu/variants/modifiers, tables + QR issue/revoke/rotate, guest menu from token, guest ordering with server-side pricing + idempotency + validation, waiter → kitchen → serve → complete lifecycle with station routing, cancellation with reason, waiter assignments, service requests, order list filters, tenant isolation, WebSocket delivery + bad-token rejection.
  - `pos-finance.e2e-spec.ts` — registers, shifts (one open per register/cashier, cash payments require the cashier's open shift, close with counted cash + non-cash tenders → variances), bills (discount with tax recalculation, split), payments (cash completes + receipt + ledger, partial payments, over-payment rejection, idempotency), bank transfer verify/cancel, provider configuration + availability, signed webhooks (bad/missing signature 401, unknown reference ignored, dedupe on eventId, amount mismatch, `payment.failed`, cross-tenant key 404), refunds (maker–checker, cash payout from own open shift, non-cash needs provider reference, refund receipt + ledger), expenses (record/approve by another user/void with ADJUSTMENT), ledger (append-only, one posting per document, SALE posted once by payment settlement or restaurant completion), reports (sales/collections/outstanding/expenses/profit reconciliation, UTC range, branch filter), `payment.completed` realtime broadcast to the tenant room only, cross-tenant isolation and the POS/finance permission matrix.
- 55 e2e tests across 7 suites, all green. `test/global-setup.js` creates a disposable database on port 54331 and tears it down afterwards.

## 4. Web (`apps/web`)

- **App Router** with static prerendered pages; all data is fetched client-side from the API with `credentials: 'include'` and automatic single-flight refresh on 401 (`src/lib/api.ts`).
- **Design system** in `src/app/globals.css` (Tailwind v4 `@theme inline` + CSS variables for light/dark). Shared primitives in `src/components` (`Modal`, `Toast`, `ThemeToggle`, `Logo`, `ui.tsx`).
- **Auth context** (`src/lib/auth.tsx`): loads `/auth/me`, exposes `hasPermission(...)` (AND semantics, platform admin bypass) and `hasFeature(...)`; `useRequireAuth` redirects unauthenticated users to `/login` and platform admins to `/platform`.
- **Routes**

| Route | Description |
| --- | --- |
| `/` | Public landing: hero, platform pillars, live pricing from `/plans`, CTA to register/login |
| `/login` | Email + password sign-in, demo account helper, redirects by role |
| `/register` | Business registration: profile, owner account, plan choice, validation, trial |
| `/app` | Dashboard overview: subscription, branch & team usage vs plan limits, tax/service, recent audit activity, onboarding checklist, plan features |
| `/app/branches` | Branch list/create/edit/archive with plan-limit handling |
| `/app/team` | Users tab (search, role & status filters, pagination, create/edit/roles/reset password) and Roles tab (role cards, permission editor grouped by module) |
| `/app/settings` | Business profile, currency, timezone, locale, tax & service charge; workspace and subscription summary |
| `/app/audit` | Filterable, paginated audit trail with detail modal (before/after/metadata) |
| `/app/menu` | Menu tree per branch: categories and items, availability toggle, item editor (pricing, variants, modifier groups, dietary tags, allergens), add menu/category/item |
| `/app/orders` | Order list with status filters and pagination; order detail with items/modifiers, totals, status history and the next allowed status actions (confirm, start preparing, mark ready, serve, complete, cancel with reason) |
| `/app/kitchen` | Kitchen display per station: ticket queue grouped by status, priority controls, timers and delayed indicators, advance ticket status |
| `/app/tables` | Dining tables per branch: status, capacity, create/edit, QR code image and guest link, generate additional QR, revoke, rotate, show revoked codes, waiter assignment |
| `/app/service-requests` | Guest requests (call waiter, bill, feedback): acknowledge, resolve/close, filter open/all, feedback rating and handling staff |
| `/app/pos` | **POS terminal**: shift banner (open shift, live expected drawer: float + cash payments − cash refunds), Open shift / Close shift dialogs (per-tender counts, live variance, immutable reconciliation result), bill tabs (Open bills / Settled / All) with search and pagination, bill panel (items, totals, payments, receipts, Take payment, Apply discount, Split bill, View / print receipt), Take payment view per method (cash with tendered/change, bank transfer pending, provider methods pending until webhook), New POS sale (menu picker, dine-in table or takeaway, server-priced total), live refresh on `order.*` / `payment.*` events |
| `/app/finance` | **Finance**: Payments tab (filters, detail with order balance, refunds and receipts, Verify bank transfer, Cancel pending), Refunds tab (request via payment, approve/reject, process cash from own open shift or non-cash with reversal reference), Expenses tab (record, approve by a second user, void, date/category/branch/status filters), Shifts & registers (registers create/(de)activate, shift list and detail with tender breakdown and reconciliation snapshot), Ledger (append-only, filters by branch/type/date), Payment methods (5 adapters: availability, credentials/secret flags, webhook URL + copy, Configure dialog) |
| `/app/reports` | **Reports**: presets (Today / Last 7 days / Last 30 days / This month), UTC from/to and branch filter, KPI cards for sales, profit (explicitly not cash), cash collected & reconciliation, outstanding balances, payment-method breakdown, branch performance, daily breakdown, expenses by category, and the collapsible definitions shipped by the server |
| `/guest/[token]` | Public guest experience: QR menu, item configurator (variants, modifiers, quantity, notes), cart, place order, live order tracking with status timeline, call waiter / request bill / feedback, reopens the guest's last order via `localStorage` |
| `/platform` | Platform console: overview KPIs, MRR, subscriptions by plan, business list with search/status filters and suspend/reactivate/archive |

- Realtime: `src/lib/realtime.ts` shares the single Socket.IO connection per browser session, authenticating with the `aurevia_access` cookie, and lets pages subscribe to tenant events to refresh live (with polling fallback). `BranchProvider` keeps the active branch in `localStorage`.

- Every list view implements loading, empty, error-with-retry and success; every mutation shows a toast and refreshes affected data.
- Icons/logo live in `public/branding/` and `src/app/icon.png` (from the master artwork in `/branding`).

## 5. Android (`apps/android`)

- Single module Compose app, package `com.aurevia.app`, app name **AUREVIA**, version 1.0.0.
- Layers: `data/local` (Room entities, DAOs, database), `data/repository` (auth, menu, orders, tables, reports, demo seeder), `domain` (order state machine, bill calculator with integer minor units, sync conflict rules), `sync` (WorkManager + Firebase), `ui` (screens by feature, theme, navigation), `di` (Hilt).
- AUREVIA palette in `ui/theme/Color.kt` (light + dark Material 3 schemes); launcher icons and adaptive icon generated from the emblem; emblem replaces the old logo assets.
- Build: `./gradlew :app:assembleDebug` → `dist/AUREVIA-Mobile-v1.0-debug.apk`. Unit tests: 15 JVM tests in `app/src/test`. **Runtime UI has not been exercised on a device/emulator** (none available on the build machine) — install on a device to validate.

## 6. Realtime (implemented in Phase 2, extended in Phase 3)

`socket.io` + `@nestjs/websockets` (`src/realtime/realtime.gateway.ts`), namespace `/ws`. Sockets authenticate with the access token (handshake `auth.token`, `Authorization: Bearer`, or the `aurevia_access` cookie), the session must be valid and unrevoked, and each socket joins `tenant:{tenantId}` (plus `user:{userId}`); bad tokens receive `auth_error` and are disconnected. Events are only emitted to the tenant room and are a delivery mechanism only — the REST API and database remain the system of record (web pages also poll, so a missed socket event never loses data).

| Event | Payload |
| --- | --- |
| `order.<status>` (`order.confirmed`, `order.preparing`, `order.ready`, `order.served`, `order.completed`, `order.cancelled`, …) | `{ id, orderNumber, status, type, source, branchId, tableId, totalMinor, currency, updatedAt }` |
| `kitchen.ticket.updated` | `{ ticketId, orderId, stationId, branchId, status, priority?, updatedAt }` |
| `table.status_changed` | `{ id, branchId, status, updatedAt }` |
| `waiter.assignment_changed` | `{ id, tableId, orderId, waiterId, branchId, isActive }` |
| `service_request.created` / `service_request.updated` | `{ id, branchId, tableId, roomId, type, status }` |
| `payment.completed` / `payment.failed` / `payment.refunded` | `{ id, reference, orderId, branchId, methodKind, amountMinor, currency, status, refundedMinor, verifiedAt, updatedAt }` |

A payment that settles a bill in full also emits `order.completed`. Planned for later phases: `inventory.low_stock`, `reservation.created`, `room.status_changed`.

## 7. Roadmap by phase

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Monorepo, design system, schema + RLS, auth, RBAC, tenants, branches, platform console, dashboard foundation, Android rebrand, tests, docs | **Complete** |
| 2 | Menu, QR codes, guest ordering, waiters, KDS, WebSockets, guest app | **Complete** |
| 3 | POS, payments adapter layer, shifts, receipts, refunds, ledger, finance reports | **Complete** |
| 4 | Rooms, reservations, guests, front desk, housekeeping, maintenance, room service | Next |
| 5 | Inventory, recipes, suppliers, purchasing, employees, attendance, multi-branch, advanced reports | Planned |
| 6 | AI insights (read-only), integrations, Amharic i18n, enterprise features, performance | Planned |
