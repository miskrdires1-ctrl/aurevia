# AUREVIA API Reference (Phases 1–3)

Base URL: `http://localhost:4000/api/v1` (configurable with `API_PREFIX` / `PORT`).
Interactive docs: `http://localhost:4000/api/docs` · Machine-readable: [openapi.json](./openapi.json) (export with `npm run openapi -w @aurevia/api` against a running API).

## Conventions

| Topic | Rule |
| --- | --- |
| Content type | JSON request and response bodies (`Content-Type: application/json`). |
| Authentication | Access JWT (`HS256`, 15 min, bound to a server-side session) sent as `Authorization: Bearer <token>` **or** the `aurevia_access` httpOnly cookie set by `/auth/login`. |
| CSRF | Cookie-authenticated requests with unsafe methods (POST/PATCH/PUT/DELETE) must send `x-requested-with: aurevia-web`, otherwise the request is rejected. |
| Refresh | `POST /auth/refresh` rotates the opaque refresh token (cookie, hashed at rest, single use). Reuse of a rotated token revokes the whole token family and records a `SecurityEvent`. |
| Tenant context | Never sent by the client. The tenant is derived from the authenticated session; every query runs inside a transaction with the RLS GUC `app.tenant_id` set. |
| Errors | `{ "statusCode": number, "message": string \| string[], "error"?: string }` with conventional HTTP status codes (400 validation, 401 unauthenticated, 403 missing permission, 404, 409 conflict, 429 throttled). Validation messages are a list of strings. |
| Pagination | `page` (default 1) and `pageSize` (max 100) query parameters; paginated responses are `{ rows, total, page, pageSize }`. |
| Money | Integer minor units (`1500` = 15.00 ETB). Rates are basis points (`1500` = 15%). Never floats. |
| Rate limiting | Global throttle via `@nestjs/throttler` (env `THROTTLE_TTL_SECONDS`, `THROTTLE_LIMIT`); auth endpoints have stricter limits (`THROTTLE_LOGIN_LIMIT`, `THROTTLE_REGISTER_LIMIT`, `THROTTLE_REFRESH_LIMIT`). Failed logins are counted per account with lockout (`AUTH_MAX_FAILED_ATTEMPTS`, `AUTH_LOCK_MINUTES`). |
| Permissions | Every tenant endpoint requires a permission (e.g. `branches:read`, `users:write`, `settings:update`, `audit:read`) checked server-side by `PermissionsGuard`. Platform endpoints require `isPlatformAdmin`. |
| Audit | Mutating requests write an `AuditLog` entry (actor, action, entity, before/after, IP, user agent) inside the same transaction. |

## Endpoints

### Auth

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/auth/register-business` | public | Create a tenant, its owner, owner role and default branch; starts the trial subscription. Body: business name, slug/type, owner name/email/password, currency/locale. |
| POST | `/auth/login` | public | Email + password (Argon2id verification). Sets access + refresh cookies and returns the access token and user summary. |
| POST | `/auth/refresh` | refresh cookie | Rotates the refresh token and returns a fresh access token. |
| POST | `/auth/logout` | session | Revokes the current session. |
| POST | `/auth/logout-all` | session | Revokes every active session of the current user. |
| GET | `/auth/me` | session | Current user, tenant, subscription, branches, roles and permission keys. |

### Tenant, branches, staff & RBAC

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/tenants/current` | `settings:read` | Current business settings (name, contact, currency, timezone, locale, `taxRateBps`, `serviceChargeBps`, logo), subscription with plan and usage counts (users, branches). |
| PATCH | `/tenants/current` | `settings:update` | Update business settings. |
| GET | `/branches` | `branches:read` | List branches. |
| POST | `/branches` | `branches:create` | Create a branch (enforces plan branch limit). |
| PATCH | `/branches/{id}` | `branches:update` | Update a branch. |
| DELETE | `/branches/{id}` | `branches:delete` | Archive a branch (soft delete, `deletedAt`). |
| GET | `/users` | `users:read` | List staff. Query: `page`, `pageSize`, `search`, `status` (`ACTIVE\|INVITED\|SUSPENDED\|DISABLED`), `role`. |
| POST | `/users` | `users:create` | Create a staff user with roles. Enforces plan user limit. |
| GET | `/users/{id}` | `users:read` | Get a staff user. |
| PATCH | `/users/{id}` | `users:update` | Update names / status (suspend, disable, reactivate). |
| PUT | `/users/{id}/roles` | `users:assign_role` | Replace role assignments. Cannot change own roles; the last `BUSINESS_OWNER` cannot be removed. |
| POST | `/users/{id}/reset-password` | `users:reset_password` | Set a new password and revoke all of that user's sessions. |
| GET | `/roles` | `roles:read` | List tenant roles with permissions and user counts. |
| PATCH | `/roles/{id}/permissions` | `roles:manage` | Replace the permissions of a tenant role (`BUSINESS_OWNER` is immutable). |

### Audit

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/audit-logs` | `audit:read` | Paginated audit trail of the current business. Query: `page`, `pageSize` (≤100), `action`, `entityType`, `actorUserId`, `from`, `to` (ISO dates). |

### Platform console & public

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/plans` | public | Active subscription plans with feature flags (public pricing). |
| GET | `/platform/overview` | platform admin | Businesses and subscriptions by status, MRR (minor units), users and branches totals. |
| GET | `/platform/tenants` | platform admin | List all tenants with subscription and size. Query: `page`, `pageSize` (≤100), `search`, `status` (`ACTIVE\|SUSPENDED\|ARCHIVED`). |
| PATCH | `/platform/tenants/{id}/status` | platform admin | Change tenant status: `ACTIVE`, `SUSPENDED`, `ARCHIVED`. |
| GET | `/health` | public | Liveness and database connectivity. |

### Restaurant — menu & modifiers (Phase 2)

All routes require a staff session. Every item price is computed on the server from `basePriceMinor`, variant price/`priceDeltaMinor` and modifier `priceDeltaMinor`; the client only previews.

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/menu?branchId=` | `menu:read` | Full menu tree for a branch: menus → categories (with kitchen `station`) → items (with `variants` and `modifierGroups`). Only the branch's default/active menus are returned with their active categories and items. |
| POST | `/menu` | `menu:create` | Create a menu (`branchId`, `name`, `description?`, `isDefault?`). |
| PATCH | `/menu/menus/{id}` | `menu:update` | Update a menu (`name`, `description`, `isDefault`, `isActive`). |
| DELETE | `/menu/menus/{id}` | `menu:delete` | Delete a menu (blocked while it is the only menu or contains active orders). |
| POST | `/menu/categories` | `menu:create` | Create a category (`menuId`, `name`, `description?`, `stationId?` — routes that category's items to a kitchen station). |
| PATCH | `/menu/categories/{id}` | `menu:update` | Update a category (`name`, `description`, `stationId`, `isActive`, `sortOrder`). |
| DELETE | `/menu/categories/{id}` | `menu:delete` | Delete a category. |
| POST | `/menu/items` | `menu:create` | Create an item: `categoryId`, `name`, `description?`, `basePriceMinor`, `prepMinutes?`, `taxRateBps?`, `dietaryTags[]`, `allergens[]`, `isAvailable?`, `variants[]?`, `modifierGroupIds[]?`. |
| PATCH | `/menu/items/{id}` | `menu:update` | Update item fields (including availability, dietary tags and allergens). |
| DELETE | `/menu/items/{id}` | `menu:delete` | Delete an item (soft delete; historical order lines keep their snapshots). |
| PUT | `/menu/items/{id}/modifier-groups` | `menu:update` | Replace the modifier groups attached to an item (`{ groupIds: string[] }`). |
| POST | `/menu/items/{id}/variants` | `menu:create` | Add a variant (`name`, `priceMinor?`, `priceDeltaMinor?`, `isDefault?`, `isActive?`). |
| PATCH | `/menu/variants/{id}` | `menu:update` | Update a variant. |
| DELETE | `/menu/variants/{id}` | `menu:delete` | Delete a variant. |
| GET | `/menu/modifier-groups` | `menu:read` | List reusable modifier groups with their modifiers. |
| POST | `/menu/modifier-groups` | `menu:create` | Create a group (`name`, `selectionType` `SINGLE\|MULTIPLE`, `isRequired`, `minSelections`, `maxSelections`, `modifiers:[{ name, priceDeltaMinor, isDefault?, isActive? }]`). |
| PATCH | `/menu/modifier-groups/{id}` | `menu:update` | Update a group and replace its modifier list. |
| DELETE | `/menu/modifier-groups/{id}` | `menu:delete` | Delete a group. |

### Restaurant — tables, waiters & QR codes (Phase 2)

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/tables?branchId=` | `tables:read` | Dining tables with active QR codes, active waiter assignments and active orders. |
| POST | `/tables` | `tables:update` | Create a table (`branchId`, `name`, `code`, `capacity`, `zone?`). |
| PATCH | `/tables/{id}` | `tables:update` | Update table details (`name`, `code`, `capacity`, `zone`, `isActive`). |
| PATCH | `/tables/{id}/status` | `tables:update` | Set status `AVAILABLE\|OCCUPIED\|RESERVED\|CLEANING\|OUT_OF_SERVICE`. Emits `table.status_changed`. |
| DELETE | `/tables/{id}` | `tables:update` | Remove a table (blocked while it has active orders; its QR codes are revoked). |
| GET | `/qr-codes?branchId=&tableId=&roomId=&includeRevoked=` | `qr:read` | List QR codes. Each row includes the random `token`, the `guestUrl` (`/guest/{token}`) and `isRedeemable`. |
| POST | `/qr-codes` | `qr:create` | Generate a QR code for a `tableId` or `roomId` (`targetType` is derived from the target). |
| POST | `/qr-codes/{id}/revoke` | `qr:revoke` | Revoke a QR code — its token stops resolving immediately. |
| POST | `/qr-codes/{id}/rotate` | `qr:revoke` | Revoke the current token and issue a new one for the same target. |
| GET | `/waiter-assignments?branchId=&tableId=` | `orders:read` | List waiter assignments. |
| POST | `/waiter-assignments` | `orders:update` | Assign a waiter to a table (`branchId`, `waiterId`, `tableId`). Emits `waiter.assigned`. |
| DELETE | `/waiter-assignments/{id}` | `orders:update` | End a waiter assignment. Emits `waiter.assignment_changed`. |

### Restaurant — orders, kitchen display & service requests (Phase 2)

Order lifecycle: `PENDING → CONFIRMED → PREPARING → READY → SERVED → COMPLETED`; `CANCELLED` is reachable from any pre-`SERVED` state. Guest orders start `PENDING` (awaiting staff confirmation); waiter orders are created `CONFIRMED`. Each allowed transition creates/advances kitchen tickets per station and emits the matching realtime event. Allowed manual transitions are validated server-side.

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/orders` | `orders:read` | Paginated orders (`page`, `pageSize`, `branchId?`, `status?` comma-separated, `active=true`, `tableId?`, `search?`, `from?`, `to?`). |
| POST | `/orders` | `orders:create` | Create a waiter order: `branchId`, `tableId?`, `type?` (`DINE_IN\|ROOM_SERVICE\|TAKEAWAY`), `guestCount?`, `notes?`, `items:[{ menuItemId, quantity, variantId?, modifierIds?, specialInstructions? }]`. Prices, tax and service charge are computed server-side; status is `CONFIRMED` and tickets are sent to the kitchen immediately. |
| GET | `/orders/{id}` | `orders:read` | Order detail: items (with `modifiersSnapshot`), totals, `statusHistory`, `kitchenTickets`. |
| PATCH | `/orders/{id}/status` | `orders:update` | Advance the order (`status`, optional `note`). Moving to `CANCELLED` additionally requires `orders:cancel` and a `note` (reason). |
| GET | `/kitchen/stations?branchId=` | `kitchen:read` | List kitchen stations (grill, main, bar, …). |
| POST / PATCH / DELETE | `/kitchen/stations[/{id}]` | `menu:update` | Manage kitchen stations (`name`, `code`, `isActive`). |
| GET | `/kitchen/tickets?branchId=&stationId=&status=` | `kitchen:read` | Kitchen tickets for the KDS. Defaults to the active queue (`QUEUED,PREPARING,READY`); each ticket carries `ticketNumber`, `status`, `priority`, `station`, `dueAt`, `items` and the parent `order` (table, waiter, type, guest count, notes). |
| PATCH | `/kitchen/tickets/{id}/status` | `kitchen:update` | `QUEUED → PREPARING → READY → COMPLETED`. Emits `kitchen.ticket.updated`; when every ticket of an order is `COMPLETED` the order advances automatically. |
| PATCH | `/kitchen/tickets/{id}/priority` | `kitchen:update` | Set `priority` `NORMAL\|HIGH\|URGENT`. Emits `kitchen.ticket.updated`. |
| GET | `/service-requests` | `orders:read` | Paginated guest service requests (`branchId?`, `status?`, `type?`). |
| PATCH | `/service-requests/{id}` | `orders:update` | `OPEN → ACKNOWLEDGED → RESOLVED → CLOSED`. Emits `service_request.updated`. |

### Guest (public, QR-token authenticated, Phase 2)

No session and no tenant identifier: the random QR token in the path resolves the tenant, branch and table/room. Invalid, revoked or expired tokens return `404` with a user-safe message. Every route is rate limited per IP (`THROTTLE_PUBLIC_LIMIT`). Responses never include internal ids of other tables, staff or tenant data.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/guest/{token}` | QR context: `businessName`, `branchName`, `tableName`/`roomNumber`, `targetType`, `currency`, `taxRateBps`, `serviceChargeBps`. |
| GET | `/guest/{token}/menu` | Context plus the active menu (`menuName`, `categories[].items[]` with `basePriceMinor`, `dietaryTags`, `allergens`, `prepMinutes`, `isAvailable`, `variants[]`, flattened `modifierGroups[]`). |
| POST | `/guest/{token}/orders` | Place an order. **Requires `Idempotency-Key` header** (8–100 chars): a repeated key returns the original order with `created: false` instead of creating a duplicate. Body: `guestName?`, `guestCount?`, `notes?`, `items:[{ menuItemId, quantity, variantId?, modifierIds?, specialInstructions? }]`. Returns `{ order, created }`. |
| GET | `/guest/{token}/orders/{id}` | Track one of this token's orders (`status`, timestamps, items, totals). |
| POST | `/guest/{token}/service-requests` | `CALL_WAITER`, `REQUEST_BILL`, `ASSISTANCE`, `FEEDBACK` (requires `rating` 1–5) or `ROOM_SERVICE`, optional `message`. Emits `service_request.created`. |

### POS — registers, shifts & bills (Phase 3)

A **register** is a till / POS station. A cashier opens a **shift** on an active register with an opening cash float; the database guarantees at most one `OPEN` shift per register and per cashier. Every cash payment and cash refund is tied to the processor's own open shift and reconciled when the shift closes. **Bills** are the unpaid/settled view of orders (POS counter sales are created with the normal `POST /orders` endpoint, which emits `order.created`).

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/pos/registers?branchId=` | `finance:read` | Cash registers with their currently open shift (if any). |
| POST | `/pos/registers` | `finance:manage` | Create a register (`branchId`, `name`, `code`). |
| PATCH | `/pos/registers/{id}` | `finance:manage` | Rename or (de)activate a register (`name?`, `isActive?`). |
| GET | `/pos/shifts` | `finance:read` | Paginated shifts. Query: `page`, `pageSize`, `branchId?`, `registerId?`, `status?` (`OPEN\|CLOSED`). |
| GET | `/pos/shifts/current?branchId=` | `pos:use` | The signed-in cashier's open shift, or an empty `200` body when none is open. |
| POST | `/pos/shifts` | `pos:use` | Open a shift: `branchId`, `registerId`, `openingFloatMinor`, `notes?`. One open shift per register and per cashier. |
| GET | `/pos/shifts/{id}` | `finance:read` | Shift detail with live expected totals **per payment method** (opening float + payments − refunds on the shift) and, once closed, the stored reconciliation snapshot. |
| POST | `/pos/shifts/{id}/close` | `pos:use` | Close the shift: `countedCashMinor`, optional `methodCounts:[{ methodKind, countedMinor }]` for non-cash tenders, `notes?`. Expected figures and variances are computed server-side from the shift's payments/refunds and stored immutably on the shift. |
| GET | `/pos/bills` | `pos:use` | Paginated bills with balances. Query: `branchId?`, `status?` (`open\|settled\|all`), `search?`. |
| GET | `/pos/bills/{orderId}` | `pos:use` | Bill detail: items, totals, paid/due, payments, refunds and issued receipts. |
| POST | `/pos/bills/{orderId}/discount` | `pos:discount` | Apply (or clear with `amountMinor: 0`) a flat discount on a bill with no payments recorded yet: `amountMinor`, `reason` (required when `amountMinor > 0`). Must not exceed the bill subtotal; service charge, tax and total are recalculated server-side. |
| POST | `/pos/bills/{orderId}/split` | `pos:use` | Move selected quantities onto a new unpaid bill: `items:[{ orderItemId, quantity }]`. Only unpaid, undiscounted bills can be split; the new order carries the note `Split from ORD-xxxxxx`. |

### Payments, providers & webhooks (Phase 3)

Payment methods are provider-independent adapters: `CASH`, `BANK_TRANSFER`, `TELEBIRR`, `CBE_BIRR`, `CARD`. Provider configuration (credentials + webhook signing secret) is stored **AES-256-GCM encrypted** and is never returned — the API only exposes `hasCredentials`, `hasWebhookSecret`, the opaque webhook URL and whether the method is available.

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/payments` | `payments:read` | Paginated payments. Query: `page`, `pageSize`, `branchId?`, `status?` (comma-separated), `methodKind?`, `orderId?`, `shiftId?`, `from?`, `to?`. |
| POST | `/payments` | `payments:create` | Record a payment against an order: `orderId`, `methodKind`, `amountMinor`, `amountTenderedMinor?` (cash change), `reference?`, `notes?`. Optional `Idempotency-Key` header (or `idempotencyKey` body field) deduplicates retries. **Cash** completes immediately (requires an open shift for the caller at the order's branch, is tied to that shift, and stores the receipt); a **bank transfer** stays `PENDING` until `POST /payments/{id}/verify`; `TELEBIRR`, `CBE_BIRR` and `CARD` stay `PENDING` and can only be completed by a signed provider webhook. Over-payment beyond the balance due is rejected (`400`); a method that is not available for the tenant is rejected with `409`. |
| GET | `/payments/providers` | `payments:read` | The five payment methods with availability, reason when unavailable, configuration state, webhook URL and `updatedAt`. |
| PUT | `/payments/providers/{code}` | `finance:manage` | Configure a provider: `isEnabled?`, `credentials?` (object merged into the stored credentials), `webhookSecret?` (≥ 16 chars, hashed), `config?`. External methods become available only when enabled **and** credentials **and** a webhook secret are present. Bank transfer is manual and rejects credentials/secrets. |
| POST | `/payments/webhooks/{provider}/{key}` | public | Provider webhook endpoint. `provider` is the method code, `key` is the opaque per-tenant webhook key shown in Finance → Payment methods. |
| GET | `/payments/{id}` | `payments:read` | Payment detail: order balance, refunds, receipts, verification data. |
| POST | `/payments/{id}/verify` | `payments:verify` | Confirm a `PENDING` bank transfer against the bank statement: `providerReference`, `note?`. External mobile-money/card payments can **only** be confirmed by a signed webhook. |
| POST | `/payments/{id}/cancel` | `payments:create` | Cancel a `PENDING` payment: `reason?`. |

**Payment lifecycle.** `PENDING → COMPLETED` (cash, manual bank verification, or signed webhook), or `PENDING → FAILED` (provider `payment.failed` webhook), or `PENDING → CANCELLED`. A paid payment moves to `PARTIALLY_REFUNDED` / `REFUNDED` as refunds are processed. Completing a payment locks the order row, updates `paidMinor`, writes the ledger `PAYMENT` credit, issues an immutable `RCP-` receipt and, **when the bill is settled in full**, completes the order (sets `COMPLETED`/`completedAt`, closes kitchen tickets and waiter assignments, frees the table if no other active order uses it), posts the `SALE` ledger entry once and emits `order.completed`.

**Webhook contract.** Send the untouched JSON body to `POST /api/v1/payments/webhooks/{provider}/{key}` with header `x-aurevia-signature: <hex HMAC-SHA256 of the raw body using the provider's webhook secret>` (an optional `sha256=` prefix is accepted; legacy header `x-signature` is also read). Body: `{ "eventId": "...", "eventType": "payment.completed" | "payment.failed", "reference": "<payment reference, e.g. PAY-000012>", "data": { ... } }` — `reference` (or `paymentReference`) may also live inside `data`, and if `data` is absent the top-level object is used. For `payment.completed`, `data.amountMinor` (integer minor units) and `data.currency` are validated against the pending payment when present, and `data.providerTransactionId` is stored; for `payment.failed`, `data.reason` is recorded. Deliveries are deduplicated on `(provider, eventId)` — the same event is never processed twice. Invalid/missing signatures are rejected with `401` (the attempt is recorded on the webhook event row); unknown references are acknowledged with `{ received: true, ignored: true }`; an unhandled `eventType` is ignored; successful processing returns `200 { received: true, status: "PROCESSED" }`. Webhook rows are written through the system context and every processed event is audited (`payment.webhook_completed`, `payment.failed`).

### Receipts (Phase 3)

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/receipts` | `payments:read` | Paginated, append-only receipts numbered `RCP-000001…`. Query: `page`, `pageSize`, `orderId?`, `paymentId?`, `type?` (`PAYMENT\|REFUND\|FOLIO`). |
| GET | `/receipts/{id}` | `payments:read` | Receipt with its immutable rendered snapshot (business/branch header, items, totals, payment, verification info). |

### Refunds (Phase 3)

Maker–checker: the user who requests a refund cannot approve it; moving money requires an approved refund and is recorded in the ledger.

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/refunds` | `finance:read` | Paginated refunds. Query: `page`, `pageSize`, `status?` (`PENDING\|APPROVED\|REJECTED\|PROCESSED\|FAILED`), `paymentId?`, `branchId?`. |
| POST | `/refunds` | `pos:refund` | Request a refund against a completed payment: `paymentId`, `amountMinor`, `reason`. Starts `PENDING`; no money moves yet. |
| GET | `/refunds/{id}` | `finance:read` | Refund detail with payment, requester/approver and timeline. |
| POST | `/refunds/{id}/approve` | `finance:refund` | Approve a `PENDING` refund. Must be a different user than the requester. |
| POST | `/refunds/{id}/reject` | `finance:refund` | Reject a `PENDING` refund: `reason?`. |
| POST | `/refunds/{id}/process` | `finance:refund` | Process an `APPROVED` refund. **Cash**: paid out from the processor's own open shift at the payment's branch (payout is tied to that shift; no open shift there → `409`). **Non-cash**: requires `providerRefundId` (the reversal reference from the bank/provider; missing → `400`). Posts the `REFUND` debit to the ledger, updates the payment's `refundedMinor`/status, issues a refund receipt (`type: REFUND`) and emits `payment.refunded`. |

### Expenses (Phase 3)

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/expenses` | `finance:read` | Paginated expenses. Query: `page`, `pageSize`, `branchId?`, `status?` (`RECORDED\|APPROVED\|VOID`), `category?`, `from?`, `to?` (expense date, `YYYY-MM-DD`). |
| POST | `/expenses` | `finance:manage` | Record an expense: `branchId?` (omit for company-wide), `category`, `description`, `amountMinor`, `expenseDate` (`YYYY-MM-DD`), `paidFrom?`. Stored as `RECORDED`; it does **not** touch the ledger or profit until approved. |
| GET | `/expenses/{id}` | `finance:read` | Expense detail. |
| POST | `/expenses/{id}/approve` | `finance:manage` | Approve a `RECORDED` expense and post the `EXPENSE` debit to the ledger. Must be a different user than the one who recorded it. |
| POST | `/expenses/{id}/void` | `finance:manage` | Void an expense: `reason?`. Voiding an `APPROVED` expense posts an `ADJUSTMENT` credit for the same amount (the original debit stays in the ledger); voided expenses are excluded from reports. |

### Finance reports & ledger (Phase 3)

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/finance/reports?from=&to=&branchId=` | `reports:read` | Financial overview for a UTC date range (`from`/`to` as `YYYY-MM-DD`; a missing `from` or `to` defaults to today; max 366 days; optional `branchId`). `from` after `to` or a longer range is rejected with `400`. Returns `range`, `sales`, `collections` (+ `byMethod`), `outstanding`, `expenses` (+ `byCategory`), `profit`, `reconciliation`, `byBranch`, `daily` and the `definitions` map. |
| GET | `/finance/ledger` | `finance:read` | Append-only financial ledger. Query: `page`, `pageSize`, `branchId?`, `type?` (`SALE\|PAYMENT\|REFUND\|EXPENSE\|ADJUSTMENT\|SUBSCRIPTION_INVOICE`), `from?`, `to?`. |

**Report definitions (as computed by the server, also shipped in the response).** Dates are UTC calendar days. *Gross sales* = item subtotals of orders marked `COMPLETED` with `completedAt` in the range (before discounts, service charge and tax). *Discounts*, *service charges* and *taxes* are the billed amounts on those completed orders; *total billed* = gross + service + taxes − discounts. *Refunds* = refunds `PROCESSED` in the range (may belong to a sale from another period). *Net sales* = gross − discounts + service charges − refunds (tax excluded — revenue, not profit). *Payments* = verified payments (completed / partially refunded / refunded) whose verification happened in the range; *net collected* = payments − refunds (cash basis). *Outstanding* = unpaid balance on non-cancelled bills created on or before the end of the range. *Expenses* = `APPROVED` expenses with `expenseDate` in the range; *net profit* = net sales − approved expenses (before cost of goods sold; not cash collected); *margin* = net profit / net sales in basis points. *Over/short* = sum of cash variances on shifts closed in the range. A branch-filtered report includes only that branch's expenses; company-wide (branch-less) expenses appear only in tenant-wide totals (`unallocatedMinor`).

**Ledger entries.** `SALE` CREDIT (order total, once per order, when the order reaches `COMPLETED` — either from the restaurant flow or when a payment settles the bill), `PAYMENT` CREDIT (completed payment, with the cashier's `shiftId` for cash), `REFUND` DEBIT (processed refund, with the processor's `shiftId` for cash payouts), `EXPENSE` DEBIT (expense approval), `ADJUSTMENT` CREDIT (void of an approved expense). The table is append-only (triggers reject UPDATE/DELETE) and a partial unique index allows at most one non-`ADJUSTMENT` posting per `(tenant, type, referenceType, referenceId)`.

## Realtime (Socket.IO)

Namespace `/ws` on the API origin. Authentication: `auth.token` (access JWT), `Authorization: Bearer` header, or the `aurevia_access` cookie. Sockets join only their tenant room (`tenant:{tenantId}`); failed auth receives an `auth_error` event and is disconnected. Events are fire-and-forget notifications — clients re-fetch through the REST API.

| Event | Payload |
| --- | --- |
| `order.created` | `{ id, orderNumber, status, type, source, branchId, tableId, totalMinor, currency, createdAt }` |
| `order.confirmed`, `order.preparing`, `order.ready`, `order.served`, `order.completed`, `order.cancelled` | `{ id, orderNumber, status, type, source, branchId, tableId, totalMinor, currency, updatedAt }` |
| `kitchen.ticket.updated` | `{ ticketId, orderId, stationId, branchId, status, priority?, updatedAt }` |
| `table.status_changed` | `{ id, branchId, status, updatedAt }` |
| `waiter.assignment_changed` | `{ id, tableId, orderId, waiterId, branchId, isActive }` |
| `service_request.created`, `service_request.updated` | `{ id, branchId, tableId, roomId, type, status }` |
| `payment.completed`, `payment.failed`, `payment.refunded` | `{ id, reference, orderId, branchId, methodKind, amountMinor, currency, status, refundedMinor, verifiedAt, updatedAt }` |

A payment that settles a bill in full also emits `order.completed` (payload identical to the order-flow event). Pending/created payments have no dedicated event — clients refresh the bill or payments list.

Reserved for later phases: `inventory.low_stock`, `reservation.created`, `room.status_changed`.

## Standard error examples

```json
{ "statusCode": 400, "message": ["email must be an email"], "error": "Bad Request" }
{ "statusCode": 401, "message": "Invalid email or password", "error": "Unauthorized" }
{ "statusCode": 403, "message": "You do not have permission to perform this action", "error": "Forbidden" }
{ "statusCode": 429, "message": "ThrottlerException: Too Many Requests" }
```

## Notes for the next phases

- **Phase 3 complete:** POS registers/shifts/bills, payments with provider adapters + signed webhooks, receipts, maker–checker refunds, expenses, append-only ledger and server-computed finance reports (see the sections above). The payment webhook path is `/api/v1/payments/webhooks/{provider}/{key}` — the early planning path `/webhooks/payments/:provider` was superseded by the per-tenant webhook key and signed-delivery design (ADR-020).
- Later phases add hotel (`rooms`, `reservations`, `housekeeping`), inventory/purchasing and reporting endpoints, plus the reserved realtime events listed above.
