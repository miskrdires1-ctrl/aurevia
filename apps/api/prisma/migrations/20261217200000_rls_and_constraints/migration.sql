-- AUREVIA - Row-Level Security, integrity constraints and append-only ledger guards.
-- Defense in depth on top of application-level tenant scoping.
-- The API must connect as a NON-superuser role (e.g. `aurevia_app`, created below as NOLOGIN)
-- so that RLS policies are enforced. Prisma Migrate / superuser sessions bypass RLS.

-- -- Tenant context helpers ------------------------------------------------
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_is_platform() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('app.platform', true), '') IN ('true', 'on', '1')
$$;

-- -- Row-Level Security on every table that carries "tenantId" --------------
DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY[
    'attendance_records','audit_logs','branches','cash_registers','cash_shifts','departments',
    'dining_tables','document_uploads','employee_shifts','employees','expenses','financial_transactions',
    'goods_receipt_items','goods_receipts','guest_stays','guests','housekeeping_tasks','ingredients',
    'invoices','item_modifiers','item_variants','kitchen_stations','kitchen_ticket_items','kitchen_tickets',
    'login_attempts','maintenance_requests','menu_categories','menu_items','menus','modifier_groups',
    'notification_logs','notifications','order_items','order_status_history','orders','outlets',
    'payment_allocations','payment_providers','payments','properties','purchase_order_items','purchase_orders',
    'qr_codes','receipts','recipe_items','recipes','reconciliation_records','refunds','reservations','roles',
    'room_types','rooms','security_events','service_requests','sessions','stock_balances','stock_locations',
    'stock_movements','subscription_invoices','subscriptions','suppliers','terminals','users',
    'waiter_assignments','webhook_events'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I FOR ALL '
      'USING ("tenantId" = app_current_tenant() OR app_is_platform()) '
      'WITH CHECK ("tenantId" = app_current_tenant() OR app_is_platform())', t);
  END LOOP;
END $$;

-- -- Application DB role (NOLOGIN: grant LOGIN + password per environment) -
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aurevia_app') THEN
    CREATE ROLE aurevia_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO aurevia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aurevia_app;

-- -- Double-booking prevention (database-level guarantee) -------------------
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE reservations
  ADD CONSTRAINT reservations_no_overlapping_room
  EXCLUDE USING gist (
    "roomId" WITH =,
    daterange("checkInDate", "checkOutDate", '[)') WITH &&
  )
  WHERE (status IN ('CONFIRMED'::"ReservationStatus", 'CHECKED_IN'::"ReservationStatus") AND "roomId" IS NOT NULL);

-- -- Check constraints (money integrity, sane quantities/dates) -------------
ALTER TABLE menu_items
  ADD CONSTRAINT menu_items_price_nonnegative CHECK ("basePriceMinor" >= 0);
ALTER TABLE orders
  ADD CONSTRAINT orders_amounts_nonnegative CHECK (
    "subtotalMinor" >= 0 AND "discountMinor" >= 0 AND "serviceChargeMinor" >= 0
    AND "taxMinor" >= 0 AND "totalMinor" >= 0 AND "paidMinor" >= 0 AND "refundedMinor" >= 0
  ),
  ADD CONSTRAINT orders_discount_within_subtotal CHECK ("discountMinor" <= "subtotalMinor");
ALTER TABLE order_items
  ADD CONSTRAINT order_items_quantity_positive CHECK (quantity > 0),
  ADD CONSTRAINT order_items_amounts_nonnegative CHECK (
    "unitPriceMinor" >= 0 AND "modifiersTotalMinor" >= 0
    AND "lineSubtotalMinor" >= 0 AND "taxMinor" >= 0 AND "lineTotalMinor" >= 0
  );
ALTER TABLE payments
  ADD CONSTRAINT payments_amount_positive CHECK ("amountMinor" > 0),
  ADD CONSTRAINT payments_refunded_bounds CHECK ("refundedMinor" >= 0 AND "refundedMinor" <= "amountMinor");
ALTER TABLE refunds
  ADD CONSTRAINT refunds_amount_positive CHECK ("amountMinor" > 0);
ALTER TABLE expenses
  ADD CONSTRAINT expenses_amount_positive CHECK ("amountMinor" > 0);
ALTER TABLE reservations
  ADD CONSTRAINT reservations_dates_valid CHECK ("checkOutDate" > "checkInDate"),
  ADD CONSTRAINT reservations_guests_valid CHECK (adults > 0 AND children >= 0 AND nights > 0),
  ADD CONSTRAINT reservations_amounts_nonnegative CHECK ("roomRateMinor" >= 0 AND "totalMinor" >= 0);
ALTER TABLE guest_stays
  ADD CONSTRAINT guest_stays_dates_valid CHECK ("expectedCheckOutAt" > "checkedInAt");
ALTER TABLE purchase_orders
  ADD CONSTRAINT purchase_orders_amounts_nonnegative CHECK ("subtotalMinor" >= 0 AND "taxMinor" >= 0 AND "totalMinor" >= 0);
ALTER TABLE purchase_order_items
  ADD CONSTRAINT purchase_order_items_valid CHECK (quantity > 0 AND "unitCostMinor" >= 0 AND "totalMinor" >= 0);
ALTER TABLE goods_receipt_items
  ADD CONSTRAINT goods_receipt_items_valid CHECK (quantity > 0 AND "unitCostMinor" >= 0 AND "totalMinor" >= 0);
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_quantity_nonzero CHECK (quantity <> 0);
ALTER TABLE stock_balances
  ADD CONSTRAINT stock_balances_quantity_nonnegative CHECK (quantity >= 0);
ALTER TABLE recipe_items
  ADD CONSTRAINT recipe_items_quantity_positive CHECK (quantity > 0);
ALTER TABLE recipes
  ADD CONSTRAINT recipes_yield_positive CHECK ("yieldQty" > 0);
ALTER TABLE cash_shifts
  ADD CONSTRAINT cash_shifts_float_nonnegative CHECK ("openingFloatMinor" >= 0);
ALTER TABLE receipts
  ADD CONSTRAINT receipts_amounts_nonnegative CHECK (
    "subtotalMinor" >= 0 AND "discountMinor" >= 0 AND "serviceMinor" >= 0
    AND "taxMinor" >= 0 AND "totalMinor" >= 0
  );

-- -- Append-only guards for immutable financial & audit history -------------
CREATE OR REPLACE FUNCTION prevent_row_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not permitted', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '55000';
END $$;

CREATE TRIGGER financial_transactions_append_only
  BEFORE UPDATE OR DELETE ON financial_transactions
  FOR EACH ROW EXECUTE FUNCTION prevent_row_mutation();

CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_row_mutation();

CREATE TRIGGER receipts_append_only
  BEFORE UPDATE OR DELETE ON receipts
  FOR EACH ROW EXECUTE FUNCTION prevent_row_mutation();

CREATE TRIGGER stock_movements_append_only
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION prevent_row_mutation();

CREATE TRIGGER order_status_history_append_only
  BEFORE UPDATE OR DELETE ON order_status_history
  FOR EACH ROW EXECUTE FUNCTION prevent_row_mutation();
