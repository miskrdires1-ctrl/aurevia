# AUREVIA Staff App for Android

Kotlin + Jetpack Compose staff app (`com.aurevia.app`, version 1.1.0) that talks directly to the
AUREVIA NestJS API. It replaces the Phase 1 local-only prototype with the live staff client for
waiters, kitchen staff, cashiers and receptionists.

## Who uses the mobile app

The server decides what an account may do; the app additionally enforces a **role gate** so that
back-office users stay in the web console instead of getting a half-capable mobile experience:

| Account | Result |
| --- | --- |
| `BUSINESS_OWNER`, `GENERAL_MANAGER`, `HOTEL_MANAGER`, `RESTAURANT_MANAGER`, `PLATFORM_SUPER_ADMIN`, `ACCOUNTANT`, `INVENTORY_MANAGER`, `GUEST` | Signed in, session revoked, shown **"Use the web console"** screen with a continue button |
| Any account holding management permissions (`pos:refund`, `finance:*`, `payments:verify`, `users:manage`, `settings:update`, …) | Same web-console screen |
| `WAITER` | Tabs: Tables · Orders · More |
| `KITCHEN_STAFF` | Tabs: Kitchen · More |
| `CASHIER` | Tabs: Orders · POS · More |
| `RECEPTIONIST` | Tabs: Tables · Orders · More |

Tabs are derived only from server-granted permissions (`MobileAccessPolicy.tabsFor`), never from
role names alone, and every API call is still authorized by the backend RBAC.

## Features

- **Sign in** with email + password against any AUREVIA server. Server address is configurable
  (defaults to `http://10.0.2.2:4000` for the Android emulator; type `http://<lan-ip>:4000` on a
  physical device). "Test connection" pings `/api/v1/health`.
- **Auth**: short-lived access token + rotating single-use refresh token. A single-flight OkHttp
  authenticator refreshes once on 401 and retries the request; tokens live in
  EncryptedSharedPreferences (AES-256-GCM). Refresh failure or revocation signs the user out with a
  clear notice. No token is ever logged (HTTP logging is BASIC: method + URL + status only).
- **Tables** (waiters/reception): live table states, open orders and totals, start a dine-in order
  for a table, or a takeaway order.
- **New order**: menu from the server (categories, variants, modifier groups, sold-out items),
  estimated bill computed in integer minor units; the server recalculates every amount. Sends an
  idempotency key so a retry after a dropped connection can never create a duplicate order.
- **Orders + Order detail**: filter chips (Active, Served, Completed, Cancelled, All), search,
  paging, pull-to-refresh; waiter transitions (Confirm, Mark served, Complete when fully paid,
  Cancel only with `orders:cancel`). Confirm/serve/complete can be **queued offline**; cancel never
  is.
- **Kitchen board**: station filter, ticket queue by status, Start / Mark ready / Complete and
  priority controls against `/kitchen/tickets`.
- **POS**: open/close cashier shifts with counted-cash reconciliation and per-method counts, bill
  list (Open, Unsettled, Settled, Cancelled, All), search, new sale.
- **Bill**: server-computed totals and due amounts, discounts (`pos:discount`), split bill, cash
  payment with tendered/change preview, bank transfer reference, provider list showing which
  methods are configured/available (unavailable ones are explained, never faked), cancel pending
  payments, request refunds (`pos:refund`, recorded as pending for review — the app never moves
  money itself or marks a payment as verified), receipts list.
- **Receipt**: immutable receipt snapshot rendered from the server (business header, items,
  totals, payment method, verification info, served-by, footer).
- **More**: profile, role tabs explained, branch switcher, offline queue status with conflict
  notices and "Sync now", server address editor, sign out / sign out everywhere.

## Offline behaviour

- Room caches authorized GET responses (menu, tables, orders, tickets, bills, shifts, receipts).
  Screens show an offline notice with the cache timestamp when serving saved data.
- Only **non-financial** waiter transitions (confirm / serve / complete) are queued in Room and
  drained by a WorkManager job (plus on reconnect). The server stays authoritative: if a queued
  action conflicts with newer server state (e.g. the order was cancelled or already moved on), the
  action is dropped and surfaced as a conflict notice rather than overwriting server data.
- **Nothing financial is ever queued**: payments, refunds, discounts, bill splits, shift
  open/close and order cancellation require a live connection and are disabled offline with an
  explicit message ("never queued — nothing was charged"). Idempotency keys make online retries
  safe: the key is kept on connectivity failure and cleared on success or a definitive rejection.

## Project layout

```
core/money      Money (integer minor units, bps rounding half up)
core/network    NetworkMonitor (ConnectivityManager)
core/result     ApiException / ErrorKind, error envelope parsing, apiCall
data/remote     Retrofit API, DTOs, AppJson, ApiClient + TokenRefresher, ApiProvider
data/session    SessionManager (bootstrap, login, role gate, branch, server change), SessionStorage
data/local      Room AppDatabase (cache + pending action tables)
data/cache      OfflineCache (Room-backed GET cache)
data/queue      PendingQueue (offline non-financial queue, conflict rules)
data/repository RestaurantRepositories, PosRepositories (Loaded.Live / Loaded.Cached)
sync            SyncScheduler + SyncWorker (WorkManager)
domain          MobileAccessPolicy, OrderFlow, CartCalculator, ServerUrl
ui/…            Compose screens + MainScreen bottom-tab shell
```

## Tests

`apps/android/app/src/test` (JVM, no device needed):

- `MoneyTest`, `CartTest` — minor-unit formatting/parsing, bps rounding, cart estimate math
  (matches the recorded bill fixture: 713.00 + 15% VAT = 819.95).
- `ServerUrlTest` — server address normalisation.
- `OrderFlowTest` — waiter/ticket transitions and which transitions are queueable offline.
- `MobileAccessTest` — owner/manager/finance/management-permission accounts get web-only; staff
  roles get the expected tabs (also verified against recorded `/auth/me` fixtures).
- `DtoParsingTest` — every DTO deserializes the recorded live API payloads in
  `src/test/resources/fixtures` and request JSON omits nulls while keeping idempotency keys.
- `TokenRefresherTest` — rotation, single-flight concurrent refresh, expiry rules, offline retry.
- `ApiClientTest` — MockWebServer: bearer header, 401 → refresh → retry, rejected refresh clears
  session, error envelope mapping.
- `LiveApiTest` — read-only checks against a running API (`http://localhost:4000` by default,
  override with `AUREVIA_API_URL` / `AUREVIA_DEMO_PASSWORD`); skipped automatically when no server
  is reachable. Verifies waiter/kitchen/cashier endpoints, server-side RBAC denials and the
  owner → web-console gate.

```
cd apps/android
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

(If the Gradle wrapper cannot download its distribution, use a local Gradle 8.14.x install.)

## Not verified here

No Android device or emulator is available in this build environment, so the UI has been verified
by compilation and JVM tests (including live API payloads) rather than on-device interaction.
