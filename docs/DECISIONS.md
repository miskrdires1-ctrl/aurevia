# Architecture Decision Records

Each record captures a decision that shapes the platform. Later phases must follow them unless a new ADR supersedes them.

---

## ADR-001 — Monorepo with npm workspaces

**Decision.** One repository holds everything: `apps/api` (NestJS 11), `apps/web` (Next.js 15 App Router), `apps/android` (Kotlin / Compose), `docs/`, `branding/`, `dist/`.

**Why.** One product, one data model, one design language. Shared contracts (permissions, statuses, money rules) can be read side by side and reviewed in a single change. Web and API are installed from a single root `package-lock.json`; Android stays a self-contained Gradle project.

---

## ADR-002 — PostgreSQL + Prisma, integer minor units, deterministic naming

**Decision.**

- Database is PostgreSQL (16+). Schema lives in `apps/api/prisma/schema.prisma` with hand-reviewed SQL migrations.
- Tables use snake_case names (`@@map`) so SQL is readable; Prisma models stay camelCase.
- **All money is stored and computed as integers in minor units** (santim for ETB — 1 ETB = 100 santim). Columns end in `Minor` or `Bps` (basis points, 1% = 100 bps). Floating point is never used for money. See `apps/api/src/common/money.ts`.
- Quantities (stock, recipe coefficients) use `Decimal(18,6)`.
- Every table has a UUID primary key. Tenant-owned tables carry `tenantId` (indexed) and soft-delete `deletedAt` where records are user-visible.
- Rates (tax, service charge) are stored in **basis points** on the tenant (and optionally per item) so percentage inputs like `15%` become the integer `1500` and never drift.

**Why.** Integer arithmetic is exact and auditable; basis points capture fractional percentages without floats; snake_case SQL keeps operational queries and RLS policies readable.

---

## ADR-003 — Multi-tenancy: application isolation **and** PostgreSQL Row-Level Security

**Decision.**

1. The API always derives the tenant from the authenticated session (`@CurrentTenant()`); client-supplied tenant identifiers are rejected by the global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`).
2. Every tenant-owned table has RLS **enabled and forced**. Policies call two SQL functions:
   - `app_current_tenant()` → `current_setting('app.tenant_id', true)::uuid`
   - `app_is_platform()` → `current_setting('app.platform', true) = 'on'`
3. Policy shape (64 tables):
   `USING ("tenantId" = app_current_tenant() OR "tenantId" IS NULL OR app_is_platform())` with the same `WITH CHECK`.
   `tenantId IS NULL` rows are global records (subscription plans, the platform role, platform-admin sessions/audit entries). A tenant context can never read rows that belong to another tenant because those rows have a non-null `tenantId` that does not match.
4. The runtime database role (`aurevia_app`) is a **non-superuser, NOLOGIN** role granted table privileges (also via `ALTER DEFAULT PRIVILEGES` for future tables). Migrations run as the owner role (`DIRECT_DATABASE_URL`).
5. The request's tenant context lives in an `AsyncLocalStorage` (`prismaContext` in `apps/api/src/prisma/prisma.service.ts`). A Prisma client extension wraps **every** model operation and interactive `$transaction` in a short transaction that first sets transaction-local GUCs (`SELECT set_config('app.tenant_id', $1, true), set_config('app.platform', $2, true)`), so the context never leaks through the connection pool and RLS applies even to single queries. Guards/auth lookups run under `runAsSystem(...)` (platform visibility); guest endpoints resolve the QR token under system context and then run all queries under `runWithTenant(tenantId, ...)`. Verified by `test/rls.e2e-spec.ts` (queries executed directly as `aurevia_app`) and `test/tenant-context.e2e-spec.ts` (API requests through the restricted role: no context sees nothing, tenant rows only inside a tenant context, platform console sees everything).

**Why.** Defence in depth: even if a service method forgets `where: { tenantId }`, PostgreSQL refuses cross-tenant rows. Verified by e2e tests that forge inserts, cross-tenant updates and context-less reads.

**Trade-off.** Some platform/admin queries need the platform context. Platform services explicitly scope by the target id and log to the audit trail.

---

## ADR-004 — Authentication: Argon2id, short-lived bound JWTs, rotating refresh tokens

**Decision.**

- Passwords: **Argon2id** (m=19456 KiB, t=2, p=1). Password policy: ≥10 chars, upper, lower, digit.
- Access token: HS256 JWT, 15 minutes, carries `sub`, `sid` (session id), `tid`, `bid`, `fam`, `roles`/`perm` are **not** trusted from the token — the guard reloads the user, session, tenant status and effective permissions from the database on every request. Revoking a session (logout, reuse detection, password reset, suspension) invalidates access tokens **immediately**.
- Refresh token: 256-bit random opaque string, stored only as SHA-256 hash in `sessions`. **Rotation on every use**: the old session row is claimed atomically (`updateMany` with predicate), marked revoked and linked to its replacement (`replacedById`), all in one transaction.
- **Reuse detection**: presenting a revoked or already-replaced refresh token revokes the entire session family, writes a `CRITICAL` `SecurityEvent (REFRESH_TOKEN_REUSE)` and an audit record.
- Transport: tokens are returned in the JSON body (mobile/Bearer clients) and also set as `HttpOnly`, `SameSite=Lax` cookies (`aurevia_access`, `aurevia_refresh`). Cookie-authenticated **unsafe** requests (non-GET/HEAD/OPTIONS) must carry `x-requested-with: aurevia-web` (CSRF defence). `Secure` and cookie domain are configurable.
- Brute force: failed logins are counted per user; after `AUTH_MAX_FAILED_ATTEMPTS` (default 5) the account is locked for `AUTH_LOCK_MINUTES` (default 15) and an `ACCOUNT_LOCKED` security event is recorded. Every attempt is stored in `login_attempts`.
- Registration/login/refresh endpoints are rate limited with `@nestjs/throttler` (env-overridable for tests).

**Why.** Short-lived access tokens limit blast radius; DB-checked sessions give instant revocation; hashed opaque refresh tokens with family reuse detection are the standard answer to refresh-token theft; Argon2id is the current password-hashing recommendation.

---

## ADR-005 — RBAC: permission codes, role templates, backend enforcement

**Decision.**

- Permissions are `module:action` codes (74 tenant permissions + 5 platform permissions) in `rbac.constants.ts`. `Permission` rows are global; `RolePermission` and `UserRole` join tables carry `tenantId`.
- Every new tenant gets the 13 system roles from `TENANT_ROLE_TEMPLATES` (owner, general manager, hotel manager, restaurant manager, receptionist, cashier, waiter, kitchen staff, inventory manager, accountant, housekeeping, maintenance, guest). `BUSINESS_OWNER` always holds every tenant permission and cannot be edited or removed. A user cannot change their own roles and the last owner cannot be removed.
- Enforcement is **only** on the backend: `@RequirePermissions(...)`, `@PlatformAdminOnly()` and `@Public()` metadata are read by `PermissionsGuard` (after `JwtAuthGuard`). The frontend hides what a user cannot use, but hiding is cosmetic.
- Effective permissions are the union of all roles a user holds.
- Permission changes are audited (`role.permissions_updated`, `user.roles_updated`, …).

**Why.** Narrow, explicit grants; custom roles per tenant become possible without schema change; tests prove a waiter gets 403 on admin endpoints even if they guess the URL.

---

## ADR-006 — Testable throttling

**Decision.** Throttle limits are read from environment variables (`THROTTLE_LIMIT`, `THROTTLE_REGISTER_LIMIT`, `THROTTLE_LOGIN_LIMIT`, `THROTTLE_REFRESH_LIMIT`, `THROTTLE_PUBLIC_LIMIT`) with safe production defaults (5 registrations, 10 logins, 60 refreshes per minute per IP). The lockout test runs against its own app instance with low login limits.

---

## ADR-007 — Payments are provider-independent and never simulated

**Decision.** (Foundation now, implemented in Phase 3.)

- `PaymentProvider` rows describe a provider (`CASH`, `TELEBIRR`, `CBE_BIRR`, `BANK_TRANSFER`, `CARD` via a configured gateway) with encrypted credentials (`APP_ENCRYPTION_KEY`, AES-256-GCM, `common/crypto.ts`).
- Provider adapters implement a single interface (`initiate`, `verifyWebhook`, `refund`). A provider that has no credentials configured reports **not configured**; the UI never shows a success state for a payment that was not verified by the provider or confirmed by a cashier.
- Webhooks are stored in `webhook_events` keyed by provider + event id, verified before processing, and processed idempotently. A payment only moves to `SUCCEEDED` when the provider response/webhook is verified or cash is recorded by an authorised user in an open cash shift.
- Every state change writes `payment` audit entries and ledger rows; refunds require `finance:refund`/`pos:refund` and are recorded as new ledger transactions — the original is never deleted.

**Why.** Fake "payment succeeded" toggles are the most common way ordering systems lose money. Adapters keep the door open for Telebirr/CBE Birr without letting the domain depend on them.

---

## ADR-008 — Immutable financial history and append-only ledgers

**Decision.**

- `financial_transactions`, `audit_logs`, `receipts`, `stock_movements` and `order_status_history` are **append-only**, enforced by PostgreSQL triggers (`*_append_only` raising SQLSTATE `55000` on UPDATE/DELETE).
- Receipts are immutable snapshots (issuer, buyer, lines, tax, totals, payment summary) — a later correction issues a credit note/refund, never an edit.
- Stock is a ledger: `stock_movements` (signed quantity changes) define the truth; `stock_balances` is a materialised balance updated in the same transaction and protected by a `CHECK (quantity >= 0)`.
- CHECK constraints protect money invariants (`subtotalMinor >= 0`, `discountMinor <= subtotalMinor`, `totalMinor >= 0`).
- Reports distinguish **gross sales** from **net profit** and display the definition next to the number. Gross sales are never labelled profit.

**Why.** Accounting and dispute resolution need tamper evidence; the database, not just service code, enforces it.

---

## ADR-009 — AI is read-only by design

**Decision.** (Implemented in Phase 6, constraint in force from now.) AI insights (summaries, forecasts, anomaly hints) are computed from tenant-scoped, read-only queries and rendered as suggestions with explanations. The AI layer has no capability to approve refunds, change prices or financial records, execute payments, change roles/permissions, or delete records. Every AI endpoint writes only to its own cache/log tables if needed, never to business tables.

---

## ADR-010 — Design system: black & gold, light and dark, tabular numerals

**Decision.**

- Brand tokens: dark `#171615` (and secondary `#292724`), gold `#D6AD59` / light gold `#E9C77D`, warm background `#F8F7F3`, white surfaces, ink `#222222`, secondary ink `#77736C`, success `#20A36A`, warning `#E7A83E`, error `#DC5151`.
- Web: Tailwind CSS v4 with CSS custom properties (`--bg`, `--surface`, `--ink`, `--gold`, …) switched by `data-theme` on `<html>`; light is default, dark follows OS preference unless the user picks one (persisted in `localStorage`). Fonts: Manrope (display/headings) + Inter (body) with `font-variant-numeric: tabular-nums` for every number. Shared component classes live in `apps/web/src/app/globals.css`: `.card`, `.btn*`, `.badge*`, `.input`, `.table`, `.skeleton`, `.eyebrow`.
- Android: the same palette mapped into Material 3 `ColorScheme` (`ui/theme/Color.kt`, `Theme.kt`) with light and dark schemes.
- Every data view has loading (skeleton/spinner), empty, error-with-retry and success states; forms show inline validation; interactive elements are real buttons with visible focus.
- Logo: the gold emblem (branding/emblem-*.png) accompanies the AUREVIA wordmark in Latin caps with wide tracking. No other marketing copy is placed inside the mark. Tagline: "Hospitality, beautifully connected."

**Why.** The brand must read as a premium hospitality product, not a generic admin template; CSS variables keep light/dark consistent across every component; tabular numerals keep financial tables aligned.

---

## ADR-011 — Embedded PostgreSQL for local development and tests

**Decision.** Docker is not required to run or test the API. `scripts/embedded-pg.mjs` starts a real PostgreSQL server (`embedded-postgres`) with data in `apps/api/.pgdata` (port 54329). E2E tests boot their own instance (`test/global-setup.js`, port 54331, UTF-8 `initdb` flags, fresh `aurevia_test` database) and apply migrations + seed before Jest runs. `docker-compose.yml` remains for Docker-capable environments; its API Dockerfile is provided but was not built on this machine (no Docker available).

**Why.** Tests must run real PostgreSQL (RLS, triggers, exclusion constraints cannot be proven on SQLite); developers on machines without Docker still get a production-faithful database.

---

## ADR-012 — QR codes use secure revocable random tokens

**Decision.** (Implemented in Phase 2.) Every QR code row owns a 192–256-bit cryptographically random token (base64url). Tables are never addressed by sequential id in guest URLs. Tokens can be regenerated (instant revocation of the old code) and deactivated; every scan resolves `token → tenant + branch + target (table/room)` **without authentication**, and rate limits apply per IP.

---

## ADR-013 — Reservations: transactional checks **plus** a database exclusion constraint

**Decision.** (Implemented in Phase 4.) Room availability is checked inside the booking transaction with row locks, and the database carries a GiST exclusion constraint `reservations_no_overlapping_room` over `(roomId, tstzrange(startAt, endAt))` for active statuses, using `btree_gist`. A violating concurrent insert raises PostgreSQL error `23P01`, which the API maps to `409 Conflict` with a clear message.

**Why.** Application-level "check then insert" cannot prevent two simultaneous requests from double-booking; the database must be the final arbiter.

---

## ADR-014 — Android client: offline-first, AUREVIA Mobile

**Decision.** `apps/android` is the native staff client (Kotlin, Jetpack Compose Material 3, Room, Hilt, Navigation Compose, WorkManager). It works against a local Room database seeded with demo data (restaurant menu, tables, demo staff accounts) and syncs through Firebase when a real `google-services.json` is supplied; the shipped `google-services.json` is a placeholder, so the app runs local-only. The application id was migrated to `com.aurevia.app` with AUREVIA launcher icons, themes and in-app branding. In later phases, the Android client will connect to the AUREVIA API (staff login, live orders, KDS) — the current local-first flow remains as offline mode.

**Why.** Staff need the floor app to keep working when Wi-Fi drops; the API becomes the sync target rather than a hard runtime dependency.

---

## ADR-015 — API documentation generated from code

**Decision.** Swagger/OpenAPI is generated by `@nestjs/swagger` with the CLI plugin (schemas inferred from DTOs and Prisma types) and served at `/api/docs`. `docs/openapi.json` is exported from the running app (`npm run openapi -w @aurevia/api`) and committed so clients and reviewers can diff the contract.

---

## ADR-016 — Orders: forward-only state machine, tenant-sequenced numbers, server-side pricing

**Decision.** (Implemented in Phase 2.)

- Order lifecycle: `PENDING → CONFIRMED → PREPARING → READY → SERVED → COMPLETED`, with `CANCELLED` allowed from any state before `SERVED` (and never from `COMPLETED`). Transitions are defined once in `src/restaurant/orders/order-state.ts` and validated by `assertOrderTransition`; `order_status_history` is append-only and every transition writes a row. Cancellation requires a reason.
- Guest orders start `PENDING` (the restaurant confirms them); waiter-created orders are `CONFIRMED` immediately (same shared `createOrder` path).
- Order numbers are `ORD-000001` from a per-tenant `sequenceNo`. The sequence is computed inside the creation transaction while holding `pg_advisory_xact_lock(hashtext('order-seq:<tenantId>'))`, so concurrent orders never collide.
- Pricing is resolved **server-side only**: the client sends item/variant/modifier ids and quantities; the server reads current menu prices, applies variant price/deltas and modifier deltas, multiplies by quantity, sums the subtotal, applies the tenant tax rate and service charge (basis points, integer minor units) and stores `subtotalMinor`, `taxMinor`, `serviceChargeMinor`, `totalMinor`, `currency`. Invalid ids, unavailable items, missing required modifier groups or selection-count violations are rejected (`400`). Client-displayed totals are never trusted.
- Kitchen tickets are created only when an order becomes `CONFIRMED`; a waiter order therefore gets tickets in the same transaction.

**Why.** An explicit state machine prevents illegal jumps (e.g. `PENDING → SERVED`) and keeps the guest timeline truthful; server-side pricing is the only way to stop price tampering from the public guest API; the advisory lock gives gap-free numbering without a serializable-isolation retry loop.

---

## ADR-017 — Guest ordering security: idempotent order placement, token-scoped reads, rate limits

**Decision.** (Implemented in Phase 2.)

- Placing a guest order requires an `Idempotency-Key` header (8–100 characters). `orders` carries `idempotencyKey` with a `@@unique([tenantId, idempotencyKey])` constraint; inside the creation transaction an existing order with the same key is returned (`created: false`) instead of inserting a duplicate, so a retried tap or flaky network never double-creates an order. The web guest page generates a UUID per submission.
- A guest can only read orders that belong to their QR token (`qrCodeId`), branch and table/room — tracking uses an opaque order id validated as a UUID, and a revoked or expired token is rejected before any data is returned.
- Guest endpoints are `@Public()` but throttled per IP (`THROTTLE_PUBLIC_LIMIT`), run under `runWithTenant` after token resolution, and return a trimmed view (`contextView`) with no tenant ids, staff data or internal fields. Feedback requires a rating of 1–5.
- QR tokens are 192-bit random values (ADR-012); tokens are revoked/rotated server-side and a revoked token answers `404` with a friendly "QR code is not active" state in the guest app.

**Why.** The guest surface is the only unauthenticated write path in the system; it needs replay protection, strict scoping and a minimal response shape.

---

## ADR-018 — Realtime: Socket.IO rooms per tenant, events are hints not the source of truth

**Decision.** (Implemented in Phase 2.)

- Single Socket.IO gateway on namespace `/ws`. On connect the token (handshake `auth.token`, `Authorization: Bearer`, or the `aurevia_access` cookie) is verified and the session row is checked (not revoked, not expired, same user); failures receive `auth_error` and are disconnected. Sockets join `tenant:{tenantId}` (and `user:{userId}`) only.
- Events emitted to the tenant room: `order.<status>` (payload `{ id, orderNumber, status, type, source, branchId, tableId, totalMinor, currency, updatedAt }`), `kitchen.ticket.updated` (`{ ticketId, orderId, stationId, branchId, status, priority?, updatedAt }`), `table.status_changed`, `waiter.assignment_changed`, `service_request.created` / `service_request.updated`.
- Web pages share one connection per tab (`apps/web/src/lib/realtime.ts`), use events to refresh their queries, and also poll (guest tracking every 4 s), so a dropped socket never loses an update. Mutations always go through the REST API; nothing is changed by an event.

**Why.** WebSockets make the floor and KDS feel instant without turning the transport into a second, unauditable write path.

---

## ADR-019 — Kitchen display: station routing, priority, and ticket/order synchronisation

**Decision.** (Implemented in Phase 2.)

- Menu items reference a kitchen station (falls back to the branch's `MAIN` station, created on demand). On confirmation each order's items are grouped by station and one ticket per station is created (`QUEUED`, ticket number `<STATION_CODE>-000001` using the order's sequence, `dueAt` from the largest item prep time, default 15 min).
- Ticket lifecycle `QUEUED → PREPARING → READY → COMPLETED` (`CANCELLED` allowed before completion), validated by `TICKET_TRANSITIONS`. Priority (`NORMAL`/`HIGH`/`URGENT`) is set by kitchen staff.
- Ticket and order status stay consistent: moving the order to `PREPARING`/`READY`/`SERVED`/`COMPLETED` updates open tickets and items in the same transaction; advancing a ticket from the KDS also advances the parent order when appropriate and emits both events. Timestamps (`startedAt`, `readyAt`, `completedAt`) let the KDS show elapsed timers and highlight delayed tickets.

**Why.** Stations (grill, bar, cold, main) work in parallel in real kitchens; routing tickets per station matches that reality while keeping one order timeline for the guest.

---

## ADR-020 — Payments: provider-independent adapters, encrypted provider config, signed webhooks

**Decision.** (Implemented in Phase 3.)

- Five payment methods sit behind one adapter module (`src/finance/payment-adapters/payment-adapters.ts`): `CASH` (manual, completes at the till), `BANK_TRANSFER` (manual, stays `PENDING` until a user with `payments:verify` confirms the transfer reference), and `TELEBIRR`, `CBE_BIRR`, `CARD` (external — created `PENDING` and completed **only** by a signed provider webhook). `POST /payments` rejects any method that is not `isAvailable` for the tenant.
- Each tenant has a `payment_providers` row per method with an opaque random `webhookKey`. The public webhook route is `POST /api/v1/payments/webhooks/{provider}/{key}`: the key identifies the tenant and provider without a session (wrong provider/key → `404`). This supersedes the early planning path `/webhooks/payments/:provider`.
- External methods are unavailable — and rejected at payment creation — until they are enabled, have at least one credential and have a webhook signing secret. Credentials and secret are AES-256-GCM encrypted at rest (`APP_ENCRYPTION_KEY`); the API returns only `hasCredentials`, `hasWebhookSecret`, `webhookUrl`, availability and timestamps, never the values. The configure dialog masks saved secrets and explains that entering a value replaces it.
- Webhook verification: the app runs with `rawBody: true`; the signature header `x-aurevia-signature` (optional `sha256=` prefix; legacy `x-signature` also read) must equal the hex HMAC-SHA256 of the raw body keyed with the tenant's stored secret. Verification happens before any payload field is read. Missing/invalid signatures → `401` and a `FAILED` row in `webhook_events`. Deliveries are deduplicated by a unique `(providerCode, eventId)` index, so a replayed delivery is acknowledged without reprocessing.
- Event payloads: `{ eventId, eventType: "payment.completed" | "payment.failed", reference | paymentReference, data? }`. `payment.completed` validates `amountMinor`/`currency` against the pending payment when present and stores `providerTransactionId`; completing an already-paid payment is a no-op recorded on the event row. `payment.failed` moves an open payment to `FAILED` with a reason (ignored if the payment was already paid). Unknown references and unhandled event types are acknowledged (`{ received: true, ignored: true }`) and marked `IGNORED`. Every processed event is audited (`payment.webhook_completed`, `payment.failed`).
- `POST /payments` accepts an `Idempotency-Key` header (or `idempotencyKey` body field), stored on the payment with a unique `(tenantId, idempotencyKey)` index: a retried submission returns the original payment instead of charging twice.

**Why.** AUREVIA has no real provider accounts to connect to and the brief forbids simulated payment success. The adapter + signed-webhook seam is the honest integration point: the same code path that would process a real Telebirr/CBE/acquirer callback is exercised in tests with HMAC-signed deliveries, and external methods stay disabled (showing "Not configured", `Connected: No`) until a real provider is wired.

---

## ADR-021 — Cash registers, cashier shifts and cash reconciliation

**Decision.** (Implemented in Phase 3.)

- A cash register belongs to a branch (`@@unique([branchId, code])`). A cashier opens a shift on an active register with an opening float (`openingFloatMinor`, integer minor units). Two partial unique indexes enforce at most **one `OPEN` shift per register** and **one `OPEN` shift per cashier**; the service adds readable conflict messages and a register with an open shift cannot be deactivated.
- Cash is only accepted at the till against the caller's own open shift at the order's branch (`400`/`409` otherwise). Cash refunds are only paid out from the processor's own open shift at the payment's branch. Cash ledger entries (`PAYMENT` credits, `REFUND` debits) carry that `shiftId`.
- Shift detail shows live expected totals per payment method: cash expected = opening float + cash payments − cash refunds on the shift; non-cash methods = payments − refunds by method. Closing a shift takes `countedCashMinor`, optional `methodCounts` for non-cash tenders and notes; expected figures and variances (`counted − expected`) are computed **server-side** from the shift's own payments/refunds, `expectedCashMinor`/`countedCashMinor`/`varianceMinor` are stored on the shift and a per-method `ReconciliationRecord` snapshot is written. The closed shift is shown as an immutable summary in the POS dialog (counted, expected, variance, tender table, notes) and in Finance → Shifts & registers.
- Permissions: registers and the shift list/detail need `finance:read`; creating/updating registers needs `finance:manage`; opening/closing a shift needs `pos:use`.

**Why.** Tying every cash movement to one drawer is what makes "expected vs counted" meaningful; enforcing it in the database prevents two concurrent opens from both succeeding; storing the snapshot on the shift keeps history even if later payments or settings change.

---

## ADR-022 — Append-only ledger, single revenue recognition and POS sales through the order path

**Decision.** (Implemented in Phase 3.)

- `financial_transactions` is append-only (trigger rejects UPDATE/DELETE). A partial unique index (`tenantId, type, referenceType, referenceId` where `referenceId IS NOT NULL AND type <> 'ADJUSTMENT'`) guarantees each business document is posted at most once per transaction type; corrections are new `ADJUSTMENT` rows.
- Postings: `SALE` CREDIT = order `totalMinor`, posted **once** when the order reaches `COMPLETED`; `PAYMENT` CREDIT = payment amount (with `shiftId` for cash) when the payment completes; `REFUND` DEBIT when a refund is processed; `EXPENSE` DEBIT when an expense is approved; `ADJUSTMENT` CREDIT when an approved expense is voided.
- Revenue is recognised by whoever completes the order first. Since `COMPLETED` is terminal, the restaurant order flow (`PATCH /orders/:id/status`) and the POS payment flow can never both post the `SALE`: `finalizeCompletion` completes the order only when the bill is settled in full **and** the order is not already `COMPLETED`/`CANCELLED`. Completion does what the order flow would have done: completes open kitchen tickets and order items (`SERVED`), ends waiter assignments, frees the table when no other active order uses it, writes the `orderStatusHistory` row (`Bill paid in full (<PAY-ref>)`), stores the receipt snapshot with status `COMPLETED` and emits `order.completed`.
- POS counter sales are created with the existing `POST /orders` endpoint (the brief's illustrative `POST /pos/sales` is served by this shared path — same server-side pricing, ticket routing, `ORD-` numbering and `order.created` event), so there is one order-creation pipeline for waiters, guests and the till. Bills are the finance view of those orders: `GET /pos/bills`, `GET /pos/bills/{orderId}`, `POST /pos/bills/{orderId}/discount` and `/split`.
- Discounts: flat amount on the bill, only while no payment has been recorded, required reason, must not exceed the subtotal; the service charge, tax (recalculated on the discounted taxable base) and total are recomputed server-side in integer minor units. Splits: selected quantities move to a new order (`Split from ORD-xxxxxx` note), both bills are recalculated, kitchen tickets keep their history (`kitchen_ticket_items.orderItemId` becomes nullable, `ON DELETE SET NULL`); bills with a discount or any payment cannot be split.

**Why.** One revenue event per order keeps the ledger and the profit report trustworthy regardless of whether the bill was closed from the floor tablet or the counter; routing POS sales through the order path avoids two divergent pricing engines.

---

## ADR-023 — Refunds: maker–checker, payout rules and refund receipts

**Decision.** (Implemented in Phase 3.)

- Lifecycle `PENDING → APPROVED → PROCESSED` (or `REJECTED`, `FAILED`). Requesting (`POST /refunds`, permission `pos:refund`) creates a `PENDING` refund against a completed payment and moves no money. Approve/reject (`finance:refund`) requires a **different user than the requester**; an approved refund is processed by a user with `finance:refund` (`POST /refunds/:id/process`).
- Processing cash requires the processor's own open cash shift at the payment's branch (payout is tied to that shift and recorded in the ledger with its `shiftId`). Processing a non-cash method requires `providerRefundId` — the reversal reference from the bank/provider. Nothing is simulated.
- Processing updates `refundedMinor` and the payment status (`PARTIALLY_REFUNDED` / `REFUNDED`), posts the `REFUND` debit to the ledger, issues an append-only refund receipt (`type: REFUND`, linked to the payment — found via `GET /receipts?paymentId=&type=REFUND`), writes the audit trail and emits `payment.refunded`.

**Why.** Refunds return money, so they get the same four-eyes rule as expenses, and a cash payout that is not tied to a cashier's drawer would make shift reconciliation lie.

---

## ADR-024 — Expenses: approval workflow, ledger timing, voiding

**Decision.** (Implemented in Phase 3.)

- An expense is recorded (`RECORDED`, `finance:manage`) with category, description, amount (minor units), expense date (stored as the UTC start of that day), optional branch (omit for company-wide) and optional `paidFrom` label. Recording does **not** touch the ledger or profit.
- Approval (`POST /expenses/:id/approve`) must be done by a different user than the recorder; it posts the `EXPENSE` debit to the ledger and the expense becomes `APPROVED`, which is the status that counts in reports.
- Any expense can be voided (`POST /expenses/:id/void`, reason optional). Voiding an `APPROVED` expense posts an `ADJUSTMENT` credit for the same amount — the original debit stays in the ledger. Voided expenses are excluded from reports.
- State changes use conditional updates (`where status = expected`) so concurrent approve/void attempts conflict instead of double-posting.

**Why.** Costs recorded by one person and approved by another is the simplest internal control for spend, matching the refund rule; keeping the ledger append-only means a mistake is corrected with a visible adjustment, never by editing history.

---

## ADR-025 — Finance reports: server-computed definitions that reconcile

**Decision.** (Implemented in Phase 3.)

- `GET /finance/reports?from=&to=&branchId=` is computed entirely on the server in integer minor units for a UTC calendar-day range (missing `from`/`to` default to today; `from > to` or more than 366 days is rejected). It returns `sales`, `collections` (with `byMethod`), `outstanding`, `expenses` (with `byCategory`), `profit`, `reconciliation` (closed shifts, over/short), `byBranch`, `daily` and a `definitions` map; the web page renders those definitions in a collapsible "How these numbers are defined" block.
- Attribution rules: **sales** = orders with status `COMPLETED` and `completedAt` in range; **payments** = paid-status payments with `verifiedAt` in range; **refunds** = `PROCESSED` refunds with `processedAt` in range (may belong to a sale from another period); **expenses** = `APPROVED` expenses with `expenseDate` in range; **outstanding** = unpaid balance (`total − paid`) of non-cancelled bills created on or before the range end — a snapshot "as of now", not period activity.
- Derived figures: `netSales = gross − discounts + serviceCharges − refunds` (tax excluded); `netCollected = payments − refunds` (cash basis); `netProfit = netSales − approved expenses` (before cost of goods sold); `marginBps = round(netProfit × 10000 / netSales)` or `null` when there are no net sales. Tax is never revenue and **gross sales are never presented as profit**; the Reports UI labels profit "not the same as cash" and shows cash collected separately.
- Branch filter: every series is restricted to the branch; company-wide (branch-less) expenses are excluded from a branch-filtered report and surfaced as `unallocatedMinor` in tenant-wide totals only, so branch rows never silently drop costs.

**Why.** The brief requires revenue, cash collected, outstanding balances and refunds to be distinguished and every screen to show numbers that reconcile. Shipping the definitions with the payload keeps API, UI and reviewers on the same contract, and doing all arithmetic server-side means the UI never computes authoritative totals.

---

## ADR-026 — Receipts are immutable snapshots

**Decision.** (Implemented in Phase 3.)

- A receipt (`RCP-000001…`, unique per tenant) is created inside the same transaction that completes a payment or processes a refund. It stores structured totals plus a `snapshot` JSON (business and branch header, items, discount, subtotal, service, tax, total, payment details, verification source, status) rendered at issue time; later edits to the menu, tenant settings or order never change an issued receipt. `receipts` is append-only (trigger).
- Refund receipts use `type: REFUND` and carry the same `paymentId`, so the UI looks them up with `GET /receipts?paymentId=&type=REFUND`; payment receipts are `type: PAYMENT`. The web `ReceiptView` prints from the snapshot only.

**Why.** A receipt is a document handed to a guest; it must show what was true when the money changed hands, not the current state of the menu or settings.
