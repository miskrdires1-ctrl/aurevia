# AUREVIA — Entity Relationship Diagrams

> Generated from `apps/api/prisma/schema.prisma` (71 models / 72 tables). Every tenant-owned table carries `tenantId` and is protected by PostgreSQL Row-Level Security (see [DECISIONS.md](./DECISIONS.md) ADR-003). All money columns are integers in minor units (`*Minor`); rates are basis points (`*Bps`); quantities are `Decimal(18,6)`. Every model also has `createdAt`/`updatedAt` (and usually `deletedAt`) audit columns, omitted below for brevity. Each diagram shows the models, key scalar columns and the foreign-key (owning) side of relationships within that domain.

## 1. Tenancy, identity & access

### Tenancy, identity & access

```mermaid
erDiagram
    Tenant ||--o{ Subscription : "tenant"
    SubscriptionPlan ||--o{ Subscription : "plan"
    Tenant ||--o{ SubscriptionInvoice : "tenant"
    Subscription ||--o{ SubscriptionInvoice : "subscription"
    SubscriptionPlan ||--o{ SubscriptionInvoice : "plan"
    Tenant ||--o{ Branch : "tenant"
    Tenant ||--o{ Property : "tenant"
    Branch ||--o{ Property : "branch"
    Tenant ||--o{ Outlet : "tenant"
    Branch ||--o{ Outlet : "branch"
    Tenant ||--o{ Department : "tenant"
    Branch ||--o{ Department : "branch"
    Tenant ||--o{ User : "tenant"
    Tenant ||--o{ Role : "tenant"
    Role ||--o{ RolePermission : "role"
    Permission ||--o{ RolePermission : "permission"
    User ||--o{ UserRole : "user"
    Role ||--o{ UserRole : "role"
    User ||--o{ Session : "user"
    Tenant ||--o{ AuditLog : "tenant"
    User ||--o{ AuditLog : "actorUser"
    Tenant ||--o{ LoginAttempt : "tenant"
    User ||--o{ LoginAttempt : "user"
    Tenant ||--o{ SecurityEvent : "tenant"
    Tenant ||--o{ DocumentUpload : "tenant"
    Tenant ||--o{ Notification : "tenant"
    User ||--o{ Notification : "user"
    Tenant ||--o{ NotificationLog : "tenant"
    SubscriptionPlan {
        string id PK
        string code
        string name
        string description
        int priceMonthlyMinor
        string currency
        int trialDays
        json features
        int maxBranches
        int maxUsers
        int maxRooms
        int sortOrder
        bool isActive
    }
    Tenant {
        string id PK
        string name
        string slug
        enum businessType
        enum status
        string currency
        string timezone
        string locale
        int taxRateBps
        int serviceChargeBps
        string phone
        string email
        string address
        string logoUrl
        json settings
    }
    Subscription {
        string id PK
        string tenantId
        string planId
        enum status
        datetime startedAt
        datetime trialEndsAt
        datetime currentPeriodStart
        datetime currentPeriodEnd
        datetime graceEndsAt
        datetime cancelledAt
    }
    SubscriptionInvoice {
        string id PK
        string tenantId
        string subscriptionId
        string planId
        string number
        datetime periodStart
        datetime periodEnd
        int amountMinor
        string currency
        enum status
        datetime dueAt
        datetime paidAt
    }
    Branch {
        string id PK
        string tenantId
        string name
        string code
        string address
        string phone
        string timezone
        bool isActive
    }
    Property {
        string id PK
        string tenantId
        string branchId
        string name
        enum type
        string address
        string phone
        int starRating
        string checkInTime
        string checkOutTime
        bool isActive
    }
    Outlet {
        string id PK
        string tenantId
        string branchId
        string name
        enum type
        string description
        bool isActive
    }
    Department {
        string id PK
        string tenantId
        string branchId
        string name
        string description
        bool isActive
    }
    User {
        string id PK
        string tenantId
        string email
        string phone
        string passwordHash
        string firstName
        string lastName
        enum status
        bool isPlatformAdmin
        int failedLoginAttempts
        datetime lockedUntil
        datetime lastLoginAt
        datetime passwordChangedAt
    }
    Role {
        string id PK
        string tenantId
        enum scope
        string name
        string code
        string description
        bool isSystem
    }
    Permission {
        string id PK
        string code
        string module
        string name
        string description
    }
    RolePermission {
        string roleId
        string permissionId
    }
    UserRole {
        string userId
        string roleId
        datetime assignedAt
    }
    Session {
        string id PK
        string userId
        string tenantId
        string familyId
        string refreshTokenHash
        string userAgent
        string ipAddress
        datetime expiresAt
        datetime revokedAt
        string replacedById
        datetime lastUsedAt
    }
    AuditLog {
        string id PK
        string tenantId
        string actorUserId
        string actorType
        string action
        string entityType
        string entityId
        json before
        json after
        json metadata
        string ipAddress
        string userAgent
    }
    LoginAttempt {
        string id PK
        string tenantId
        string userId
        string email
        bool success
        string failureReason
        string ipAddress
        string userAgent
    }
    SecurityEvent {
        string id PK
        string tenantId
        string userId
        string type
        string severity
        json metadata
        string ipAddress
    }
    DocumentUpload {
        string id PK
        string tenantId
        enum type
        string fileName
        string mimeType
        int sizeBytes
        string storageKey
        string checksum
        string uploadedById
    }
    Notification {
        string id PK
        string tenantId
        string userId
        string type
        string title
        string body
        json payload
        datetime readAt
    }
    NotificationLog {
        string id PK
        string tenantId
        string userId
        enum channel
        string title
        string body
        json payload
        enum status
        string relatedType
        string relatedId
        datetime sentAt
        datetime readAt
    }
```

## 2. Restaurant & guest ordering

### Restaurant, menu, orders & kitchen

```mermaid
erDiagram
    DiningTable ||--o{ QRCode : "table"
    Menu ||--o{ MenuCategory : "menu"
    KitchenStation ||--o{ MenuCategory : "station"
    MenuCategory ||--o{ MenuItem : "category"
    MenuItem ||--o{ ItemVariant : "menuItem"
    ModifierGroup ||--o{ ItemModifier : "group"
    MenuItem ||--o{ MenuItemModifierGroup : "menuItem"
    ModifierGroup ||--o{ MenuItemModifierGroup : "group"
    DiningTable ||--o{ Order : "table"
    QRCode ||--o{ Order : "qrCode"
    Order ||--o{ OrderItem : "order"
    MenuItem ||--o{ OrderItem : "menuItem"
    KitchenStation ||--o{ OrderItem : "station"
    Order ||--o{ OrderStatusHistory : "order"
    Order ||--o{ WaiterAssignment : "order"
    DiningTable ||--o{ WaiterAssignment : "table"
    DiningTable ||--o{ ServiceRequest : "table"
    Order ||--o{ ServiceRequest : "order"
    QRCode ||--o{ ServiceRequest : "qrCode"
    Order ||--o{ KitchenTicket : "order"
    KitchenStation ||--o{ KitchenTicket : "station"
    KitchenTicket ||--o{ KitchenTicketItem : "ticket"
    OrderItem ||--o{ KitchenTicketItem : "orderItem"
    DiningTable {
        string id PK
        string tenantId
        string branchId
        string outletId
        string name
        string code
        int capacity
        string zone
        enum status
        bool isActive
    }
    QRCode {
        string id PK
        string tenantId
        string branchId
        string token
        enum targetType
        string tableId
        string roomId
        string label
        bool isActive
        datetime revokedAt
        datetime expiresAt
    }
    Menu {
        string id PK
        string tenantId
        string branchId
        string outletId
        string name
        string description
        bool isDefault
        bool isActive
    }
    MenuCategory {
        string id PK
        string tenantId
        string menuId
        string stationId
        string name
        string description
        string imageUrl
        int sortOrder
        bool isActive
    }
    MenuItem {
        string id PK
        string tenantId
        string categoryId
        string name
        string description
        string imageUrl
        string sku
        int basePriceMinor
        int taxRateBps
        int prepMinutes
        bool isAvailable
        bool isActive
        string dietaryTags
        string allergens
        int sortOrder
    }
    ItemVariant {
        string id PK
        string tenantId
        string menuItemId
        string name
        int priceMinor
        int priceDeltaMinor
        bool isDefault
        bool isActive
        int sortOrder
    }
    ModifierGroup {
        string id PK
        string tenantId
        string name
        enum selectionType
        bool isRequired
        int minSelections
        int maxSelections
        int sortOrder
        bool isActive
    }
    ItemModifier {
        string id PK
        string tenantId
        string groupId
        string name
        int priceDeltaMinor
        bool isDefault
        bool isActive
        int sortOrder
    }
    MenuItemModifierGroup {
        string menuItemId
        string groupId
        int sortOrder
    }
    Order {
        string id PK
        string tenantId
        string branchId
        string outletId
        int sequenceNo
        string orderNumber
        enum type
        enum source
        enum status
        string tableId
        string roomId
        string guestStayId
        string reservationId
        string guestId
        string guestName
    }
    OrderItem {
        string id PK
        string tenantId
        string orderId
        string menuItemId
        string nameSnapshot
        string skuSnapshot
        string variantNameSnapshot
        int unitPriceMinor
        int quantity
        json modifiersSnapshot
        int modifiersTotalMinor
        int lineSubtotalMinor
        int taxRateBps
        int taxMinor
        int lineTotalMinor
    }
    OrderStatusHistory {
        string id PK
        string tenantId
        string orderId
        enum fromStatus
        enum toStatus
        string changedById
        string changedByType
        string note
    }
    WaiterAssignment {
        string id PK
        string tenantId
        string branchId
        string orderId
        string tableId
        string waiterId
        string assignedById
        bool isActive
        datetime assignedAt
        datetime endedAt
    }
    ServiceRequest {
        string id PK
        string tenantId
        string branchId
        string tableId
        string roomId
        string orderId
        string qrCodeId
        enum type
        enum status
        string message
        int rating
        string guestLabel
        string handledById
        datetime acknowledgedAt
        datetime resolvedAt
    }
    KitchenStation {
        string id PK
        string tenantId
        string branchId
        string name
        string code
        bool isActive
    }
    KitchenTicket {
        string id PK
        string tenantId
        string branchId
        string orderId
        string stationId
        string ticketNumber
        enum status
        enum priority
        string notes
        datetime dueAt
        datetime startedAt
        datetime readyAt
        datetime completedAt
    }
    KitchenTicketItem {
        string id PK
        string tenantId
        string ticketId
        string orderItemId
        string nameSnapshot
        int quantity
        string modifiersText
        string specialInstructions
        enum status
        datetime startedAt
        datetime readyAt
    }
```

## 3. POS, payments & finance

### POS, payments & finance

```mermaid
erDiagram
    CashRegister ||--o{ CashShift : "register"
    Terminal ||--o{ CashShift : "terminal"
    Payment ||--o{ Receipt : "payment"
    CashShift ||--o{ Receipt : "shift"
    CashShift ||--o{ Payment : "shift"
    PaymentProvider ||--o{ Payment : "provider"
    Payment ||--o{ PaymentAllocation : "payment"
    Payment ||--o{ Refund : "payment"
    CashShift ||--o{ Refund : "shift"
    CashShift ||--o{ FinancialTransaction : "shift"
    CashShift ||--o{ ReconciliationRecord : "shift"
    PaymentProvider ||--o{ WebhookEvent : "provider"
    Payment ||--o{ WebhookEvent : "payment"
    Terminal {
        string id PK
        string tenantId
        string branchId
        string name
        string code
        string deviceId
        bool isActive
        datetime lastSeenAt
    }
    CashRegister {
        string id PK
        string tenantId
        string branchId
        string name
        string code
        bool isActive
    }
    CashShift {
        string id PK
        string tenantId
        string branchId
        string registerId
        string terminalId
        string cashierId
        enum status
        int openingFloatMinor
        int expectedCashMinor
        int countedCashMinor
        int varianceMinor
        string notes
        datetime openedAt
        datetime closedAt
    }
    Receipt {
        string id PK
        string tenantId
        string branchId
        string orderId
        string paymentId
        string shiftId
        string receiptNumber
        enum type
        string currency
        int subtotalMinor
        int discountMinor
        int serviceMinor
        int taxMinor
        int totalMinor
        json snapshot
    }
    Payment {
        string id PK
        string tenantId
        string branchId
        string orderId
        string shiftId
        string providerId
        enum methodKind
        enum status
        int amountMinor
        string currency
        int amountTenderedMinor
        int changeMinor
        string reference
        string providerTransactionId
        string providerReference
    }
    PaymentAllocation {
        string id PK
        string tenantId
        string paymentId
        string orderId
        int amountMinor
    }
    Refund {
        string id PK
        string tenantId
        string branchId
        string paymentId
        string orderId
        string shiftId
        int amountMinor
        string currency
        string reason
        enum status
        string requestedById
        string approvedById
        string providerRefundId
        datetime processedAt
    }
    Invoice {
        string id PK
        string tenantId
        string branchId
        string reservationId
        string guestStayId
        string guestId
        string number
        string customerName
        string customerEmail
        enum status
        string currency
        int subtotalMinor
        int discountMinor
        int serviceMinor
        int taxMinor
    }
    FinancialTransaction {
        string id PK
        string tenantId
        string branchId
        string shiftId
        enum type
        enum direction
        int amountMinor
        string currency
        string referenceType
        string referenceId
        string description
        datetime occurredAt
        string createdById
    }
    Expense {
        string id PK
        string tenantId
        string branchId
        string category
        string description
        int amountMinor
        string currency
        enum status
        datetime expenseDate
        string paidFrom
        string receiptDocId
        string createdById
        string approvedById
    }
    ReconciliationRecord {
        string id PK
        string tenantId
        string branchId
        string shiftId
        enum methodKind
        int expectedMinor
        int countedMinor
        int varianceMinor
        string notes
        string reconciledById
        datetime reconciledAt
    }
    PaymentProvider {
        string id PK
        string tenantId
        string code
        string name
        enum kind
        bool isEnabled
        bool isConnected
        string credentialsEncrypted
        string webhookSecretHash
        string webhookKey
        json config
        datetime lastVerifiedAt
    }
    WebhookEvent {
        string id PK
        string tenantId
        string providerId
        string paymentId
        string providerCode
        string eventId
        string eventType
        json payload
        bool signatureValid
        enum status
        string error
        datetime receivedAt
        datetime processedAt
    }
```

## 4. Hotel management

### Hotel management

```mermaid
erDiagram
    RoomType ||--o{ Room : "roomType"
    RoomType ||--o{ Reservation : "roomType"
    Room ||--o{ Reservation : "room"
    Guest ||--o{ Reservation : "guest"
    Reservation ||--o{ GuestStay : "reservation"
    Guest ||--o{ GuestStay : "guest"
    Room ||--o{ GuestStay : "room"
    Room ||--o{ HousekeepingTask : "room"
    Room ||--o{ MaintenanceRequest : "room"
    RoomType {
        string id PK
        string tenantId
        string propertyId
        string name
        string code
        string description
        int basePriceMinor
        int capacityAdults
        int capacityChildren
        string bedType
        int sizeSqm
        string amenities
        string imageUrls
        bool isActive
        int sortOrder
    }
    Room {
        string id PK
        string tenantId
        string propertyId
        string roomTypeId
        string number
        string floor
        enum status
        string notes
        bool isActive
    }
    Guest {
        string id PK
        string tenantId
        string firstName
        string lastName
        string email
        string phone
        string nationality
        string idType
        string idNumber
        string address
        string notes
        bool vip
    }
    Reservation {
        string id PK
        string tenantId
        string propertyId
        string roomTypeId
        string roomId
        string guestId
        string confirmationCode
        enum status
        datetime checkInDate
        datetime checkOutDate
        int adults
        int children
        int nights
        int roomRateMinor
        int totalMinor
    }
    GuestStay {
        string id PK
        string tenantId
        string propertyId
        string reservationId
        string guestId
        string roomId
        enum status
        datetime checkedInAt
        datetime expectedCheckOutAt
        datetime checkedOutAt
        int balanceMinor
    }
    HousekeepingTask {
        string id PK
        string tenantId
        string propertyId
        string roomId
        enum type
        enum status
        enum priority
        string assignedToId
        string notes
        datetime dueAt
        datetime startedAt
        datetime completedAt
    }
    MaintenanceRequest {
        string id PK
        string tenantId
        string propertyId
        string roomId
        string assignedToId
        string title
        string description
        enum priority
        enum status
        string resolutionNotes
        datetime resolvedAt
    }
```

## 5. Inventory & purchasing

### Inventory & purchasing

```mermaid
erDiagram
    StockLocation ||--o{ StockBalance : "location"
    Ingredient ||--o{ StockBalance : "ingredient"
    StockLocation ||--o{ StockMovement : "location"
    Ingredient ||--o{ StockMovement : "ingredient"
    Recipe ||--o{ RecipeItem : "recipe"
    Ingredient ||--o{ RecipeItem : "ingredient"
    Supplier ||--o{ PurchaseOrder : "supplier"
    PurchaseOrder ||--o{ PurchaseOrderItem : "purchaseOrder"
    Ingredient ||--o{ PurchaseOrderItem : "ingredient"
    PurchaseOrder ||--o{ GoodsReceipt : "purchaseOrder"
    Supplier ||--o{ GoodsReceipt : "supplier"
    StockLocation ||--o{ GoodsReceipt : "location"
    GoodsReceipt ||--o{ GoodsReceiptItem : "goodsReceipt"
    Ingredient ||--o{ GoodsReceiptItem : "ingredient"
    PurchaseOrderItem ||--o{ GoodsReceiptItem : "purchaseOrderItem"
    Ingredient {
        string id PK
        string tenantId
        string name
        string sku
        string unit
        string category
        int currentCostMinor
        decimal reorderLevelQty
        bool isActive
    }
    StockLocation {
        string id PK
        string tenantId
        string branchId
        string name
        enum type
        bool isActive
    }
    StockBalance {
        string id PK
        string tenantId
        string locationId
        string ingredientId
        decimal quantity
    }
    StockMovement {
        string id PK
        string tenantId
        string branchId
        string locationId
        string ingredientId
        enum type
        decimal quantity
        int unitCostMinor
        int totalCostMinor
        decimal balanceAfter
        string referenceType
        string referenceId
        string reason
        string notes
        datetime expiredAt
    }
    Recipe {
        string id PK
        string tenantId
        string menuItemId
        string name
        decimal yieldQty
        bool isActive
    }
    RecipeItem {
        string id PK
        string tenantId
        string recipeId
        string ingredientId
        decimal quantity
        string unit
    }
    Supplier {
        string id PK
        string tenantId
        string name
        string contactName
        string phone
        string email
        string address
        string tinNumber
        string notes
        bool isActive
    }
    PurchaseOrder {
        string id PK
        string tenantId
        string branchId
        string supplierId
        string orderNumber
        enum status
        int subtotalMinor
        int taxMinor
        int totalMinor
        string currency
        string notes
        datetime orderedAt
        datetime expectedAt
        string createdById
    }
    PurchaseOrderItem {
        string id PK
        string tenantId
        string purchaseOrderId
        string ingredientId
        decimal quantity
        string unit
        int unitCostMinor
        int totalMinor
        decimal receivedQty
    }
    GoodsReceipt {
        string id PK
        string tenantId
        string branchId
        string purchaseOrderId
        string supplierId
        string locationId
        string receiptNumber
        int totalMinor
        string currency
        string notes
        string receivedById
        datetime receivedAt
    }
    GoodsReceiptItem {
        string id PK
        string tenantId
        string goodsReceiptId
        string ingredientId
        string purchaseOrderItemId
        decimal quantity
        int unitCostMinor
        int totalMinor
        string batchNumber
        datetime expiryDate
    }
```

## 6. Workforce

### Employees, shifts & attendance

```mermaid
erDiagram
    Employee ||--o{ EmployeeShift : "employee"
    Employee ||--o{ AttendanceRecord : "employee"
    EmployeeShift ||--o{ AttendanceRecord : "shift"
    Employee {
        string id PK
        string tenantId
        string branchId
        string userId
        string departmentId
        string employeeCode
        string firstName
        string lastName
        string phone
        string email
        string position
        string employmentType
        datetime hireDate
        datetime terminationDate
        enum status
    }
    EmployeeShift {
        string id PK
        string tenantId
        string branchId
        string employeeId
        datetime startsAt
        datetime endsAt
        string position
        string notes
        string createdById
    }
    AttendanceRecord {
        string id PK
        string tenantId
        string branchId
        string employeeId
        string shiftId
        datetime workDate
        datetime clockInAt
        datetime clockOutAt
        enum status
        int minutesLate
        string notes
        string recordedById
    }
```

## 7. Cross-domain links

- `Order` may reference a `DiningTable`, `Room`, `GuestStay`, `Reservation`, `Guest`, `QRCode`, a `User` waiter and creator — one order model serves restaurant, room service and QR guest ordering.
- `Order` 1—N `OrderItem`; each item optionally links to a `KitchenStation` and to `KitchenTicketItem` → `KitchenTicket` per station.
- `Payment` 1—N `PaymentAllocation` → `Order` (split and partial payments across orders) and 1—N `Refund`; `Receipt` is an immutable snapshot referencing `Order`, `Payment` and `CashShift`.
- `MenuItem` 1—0..1 `Recipe` → N `RecipeItem` → `Ingredient`; `StockMovement` (append-only ledger) feeds `StockBalance` per ingredient and location.
- `Reservation` belongs to `Property`, `RoomType`, an optional `Room` and a `Guest`; the database prevents overlapping active reservations per room via the `reservations_no_overlapping_room` GiST exclusion constraint.
- `PaymentProvider` → `Payment` and `WebhookEvent` (verified provider callbacks, idempotent per provider event id).

## 8. Database-level invariants

| Invariant | Mechanism |
| --- | --- |
| Tenant isolation | RLS policy `tenant_isolation` on 64 tables using `app_current_tenant()` / `app_is_platform()` (ENABLE + FORCE) |
| Global rows | Rows with `tenantId IS NULL` (plans, platform role, platform-admin sessions/audit) are visible only without a tenant context or with the platform context |
| Financial history immutable | Append-only triggers on `financial_transactions`, `audit_logs`, `receipts`, `stock_movements`, `order_status_history` — UPDATE/DELETE raise SQLSTATE 55000 |
| Non-negative money | CHECK constraints on order subtotal/discount/total, payment and refund amounts, shift float, purchase totals |
| Stock cannot go negative | `CHECK (quantity >= 0)` on `stock_balances` |
| No double booking | `EXCLUDE USING gist` over `(roomId, tstzrange(startAt, endAt, half-open))` for active reservation statuses (`btree_gist`) |
| Order numbers per tenant | Unique `(tenantId, orderNumber)`, allocated sequentially inside the order transaction (Phase 2) |
| One open shift per register and per cashier | Partial unique indexes `cash_shifts_one_open_per_register` and `cash_shifts_one_open_per_cashier` on `cash_shifts` WHERE `status = 'OPEN'` (Phase 3) |
| One ledger posting per business document | Partial unique index `financial_transactions_posted_once` on `(tenantId, type, referenceType, referenceId)` WHERE `referenceId IS NOT NULL AND type <> 'ADJUSTMENT'` (Phase 3) |
| Webhook deliveries processed once | Unique `(providerCode, eventId)` on `webhook_events`; unique opaque `webhookKey` on `payment_providers` for the public webhook URL (Phase 3) |
| Bill split keeps kitchen history | `kitchen_ticket_items.orderItemId` nullable with `ON DELETE SET NULL` (Phase 3) |
