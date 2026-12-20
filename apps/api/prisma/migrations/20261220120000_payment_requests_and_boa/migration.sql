-- AUREVIA — Guest payment requests (bill sent to the guest with Telebirr / BOA / CBE account numbers,
-- cashier "money received" confirmation and waiter transaction-photo proof) + BOA payment method.

-- 1. New payment method: Bank of Abyssinia (BOA)
ALTER TYPE "PaymentMethodKind" ADD VALUE IF NOT EXISTS 'BOA';

-- 2. Payment request status
CREATE TYPE "PaymentRequestStatus" AS ENUM ('SENT', 'PROOF_SUBMITTED', 'RECEIVED', 'COMPLETED', 'CANCELLED');

-- 3. Inline bytes for small documents (payment proof photos) — kept in the database, never in public storage
ALTER TABLE "document_uploads" ADD COLUMN "data" BYTEA;

-- 4. Payment requests
CREATE TABLE "payment_requests" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'ETB',
    "status" "PaymentRequestStatus" NOT NULL DEFAULT 'SENT',
    "channels" JSONB NOT NULL,
    "note" TEXT,
    "requestedById" UUID,
    "sentAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paymentId" UUID,
    "receivedById" UUID,
    "receivedAt" TIMESTAMPTZ(3),
    "receiveNote" TEXT,
    "proofDocumentId" UUID,
    "proofUploadedById" UUID,
    "proofUploadedAt" TIMESTAMPTZ(3),
    "proofNote" TEXT,
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_requests_amount_positive" CHECK ("amountMinor" > 0)
);

CREATE UNIQUE INDEX "payment_requests_paymentId_key" ON "payment_requests"("paymentId");
CREATE UNIQUE INDEX "payment_requests_proofDocumentId_key" ON "payment_requests"("proofDocumentId");
CREATE INDEX "payment_requests_tenantId_orderId_idx" ON "payment_requests"("tenantId", "orderId");
CREATE INDEX "payment_requests_tenantId_branchId_createdAt_idx" ON "payment_requests"("tenantId", "branchId", "createdAt");
CREATE INDEX "payment_requests_tenantId_status_idx" ON "payment_requests"("tenantId", "status");

ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_proofUploadedById_fkey" FOREIGN KEY ("proofUploadedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_proofDocumentId_fkey" FOREIGN KEY ("proofDocumentId") REFERENCES "document_uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. Row-Level Security + application role grants (same policy as every tenant table)
ALTER TABLE public.payment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.payment_requests;
CREATE POLICY tenant_isolation ON public.payment_requests FOR ALL
  USING ("tenantId" = app_current_tenant() OR app_is_platform())
  WITH CHECK ("tenantId" = app_current_tenant() OR app_is_platform());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_requests TO aurevia_app;
