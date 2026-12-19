-- AUREVIA - RLS policy refinement: global (platform-level) rows have "tenantId" IS NULL.
-- The API connects as the non-superuser role `aurevia_app` even when serving platform
-- administrators or anonymous login attempts, so those global rows must be writable
-- without a tenant context. Tenant-owned rows remain strictly isolated.
-- Also grants privileges on tables that future migrations may create.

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
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I FOR ALL '
      'USING ("tenantId" = app_current_tenant() OR "tenantId" IS NULL OR app_is_platform()) '
      'WITH CHECK ("tenantId" = app_current_tenant() OR "tenantId" IS NULL OR app_is_platform())',
      t
    );
  END LOOP;
END $$;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aurevia_app;
