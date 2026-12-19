-- AUREVIA Phase 3 (POS & finance) — constraints and webhook routing

-- 1. Payment providers: opaque webhook key embedded in the tenant's webhook URL.
ALTER TABLE "payment_providers" ADD COLUMN "webhookKey" TEXT;
CREATE UNIQUE INDEX "payment_providers_webhookKey_key" ON "payment_providers"("webhookKey");

-- 2. Cashier shifts: a register can host one OPEN shift at a time, and a cashier can hold one OPEN shift.
CREATE UNIQUE INDEX "cash_shifts_one_open_per_register" ON "cash_shifts"("registerId") WHERE "status" = 'OPEN';
CREATE UNIQUE INDEX "cash_shifts_one_open_per_cashier" ON "cash_shifts"("cashierId") WHERE "status" = 'OPEN';

-- 3. Financial ledger: a business document can be posted at most once per transaction type.
--    ADJUSTMENT rows are corrections and may repeat.
CREATE UNIQUE INDEX "financial_transactions_posted_once" ON "financial_transactions"("tenantId", "type", "referenceType", "referenceId")
  WHERE "referenceId" IS NOT NULL AND "type" <> 'ADJUSTMENT';

-- 4. Bill splitting: kitchen ticket lines keep their history when a source order line is moved out of the order.
ALTER TABLE "kitchen_ticket_items" DROP CONSTRAINT "kitchen_ticket_items_orderItemId_fkey";
ALTER TABLE "kitchen_ticket_items" ALTER COLUMN "orderItemId" DROP NOT NULL;
ALTER TABLE "kitchen_ticket_items" ADD CONSTRAINT "kitchen_ticket_items_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
