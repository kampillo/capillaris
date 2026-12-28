-- Store & inventory upgrade (steps 1–2): unlock prices/stock states, sanitary fields,
-- store settings, store customers/orders, and committed-stock tracking.
-- Applies cleanly on top of existing commercial catalog / product master migrations.

BEGIN;

-- 1) Relax forced pending/uninitialized CHECK constraints
ALTER TABLE "commercial_products" DROP CONSTRAINT IF EXISTS "commercial_inventory_uninitialized_check";
ALTER TABLE "commercial_products" DROP CONSTRAINT IF EXISTS "commercial_price_pending_check";

ALTER TABLE "commercial_products"
  ADD CONSTRAINT "commercial_inventory_state_check"
  CHECK (inventory_state IN ('uninitialized', 'initialized'));

ALTER TABLE "commercial_products"
  ADD CONSTRAINT "commercial_price_state_check"
  CHECK (price_state IN ('pending', 'confirmed'));

-- 2) Sanitary / regulatory fields on commercial listings
ALTER TABLE "commercial_products"
  ADD COLUMN IF NOT EXISTS "sanitary_legend" TEXT,
  ADD COLUMN IF NOT EXISTS "sanitary_registry" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "advertising_permit" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "requires_warning_ack" BOOLEAN NOT NULL DEFAULT false;

-- 3) Configurable store shipping / cutoff settings (singleton row id = 1)
CREATE TABLE IF NOT EXISTS "store_settings" (
  "id" INTEGER PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  "shipping_fee_national_mxn" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "shipping_fee_local_mxn" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "cutoff_hour" INTEGER NOT NULL DEFAULT 13 CHECK ("cutoff_hour" BETWEEN 0 AND 23),
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'America/Hermosillo',
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_by" UUID
);

INSERT INTO "store_settings" ("id")
VALUES (1)
ON CONFLICT ("id") DO NOTHING;

-- 4) Store customers (separate from clinical patients)
CREATE TABLE IF NOT EXISTS "store_customers" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "nombre" VARCHAR(100) NOT NULL,
  "apellido" VARCHAR(100),
  "email" VARCHAR(255) NOT NULL,
  "email_normalized" VARCHAR(255) NOT NULL,
  "phone" VARCHAR(30) NOT NULL,
  "phone_normalized" VARCHAR(20) NOT NULL,
  "address_line1" VARCHAR(255),
  "address_line2" VARCHAR(255),
  "city" VARCHAR(100),
  "state" VARCHAR(100),
  "postal_code" VARCHAR(20),
  "country" VARCHAR(100) NOT NULL DEFAULT 'Mexico',
  "patient_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by" UUID,
  "updated_by" UUID,
  CONSTRAINT "store_customers_patient_fkey"
    FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "store_customers_email_normalized_key"
  ON "store_customers" ("email_normalized");
CREATE INDEX IF NOT EXISTS "store_customers_phone_normalized_idx"
  ON "store_customers" ("phone_normalized");
CREATE INDEX IF NOT EXISTS "store_customers_patient_id_idx"
  ON "store_customers" ("patient_id");

-- 5) Store orders & lines
CREATE TABLE IF NOT EXISTS "store_orders" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "origin" VARCHAR(40) NOT NULL DEFAULT 'tienda_en_linea',
  "status" VARCHAR(30) NOT NULL,
  "store_customer_id" UUID NOT NULL,
  "idempotency_key" VARCHAR(100) NOT NULL,
  "stripe_session_id" VARCHAR(255),
  "stripe_payment_intent_id" VARCHAR(255),
  "shipping_type" VARCHAR(20) NOT NULL,
  "shipping_fee" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "subtotal" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "total" DECIMAL(10, 2) NOT NULL DEFAULT 0,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'MXN',
  "tracking_number" VARCHAR(120),
  "invoice_requested" BOOLEAN NOT NULL DEFAULT false,
  "dispatch_date" DATE,
  "paid_at" TIMESTAMP(3),
  "shipped_at" TIMESTAMP(3),
  "delivered_at" TIMESTAMP(3),
  "refunded_at" TIMESTAMP(3),
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by" UUID,
  "updated_by" UUID,
  CONSTRAINT "store_orders_customer_fkey"
    FOREIGN KEY ("store_customer_id") REFERENCES "store_customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "store_orders_origin_check" CHECK ("origin" = 'tienda_en_linea'),
  CONSTRAINT "store_orders_status_check" CHECK (
    "status" IN ('paid', 'por_surtir', 'enviado', 'entregado', 'reembolsado')
  ),
  CONSTRAINT "store_orders_shipping_type_check" CHECK (
    "shipping_type" IN ('national', 'local')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "store_orders_idempotency_key_key"
  ON "store_orders" ("idempotency_key");
CREATE UNIQUE INDEX IF NOT EXISTS "store_orders_stripe_session_id_key"
  ON "store_orders" ("stripe_session_id")
  WHERE "stripe_session_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "store_orders_stripe_payment_intent_id_key"
  ON "store_orders" ("stripe_payment_intent_id")
  WHERE "stripe_payment_intent_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "store_orders_status_idx" ON "store_orders" ("status");
CREATE INDEX IF NOT EXISTS "store_orders_customer_idx" ON "store_orders" ("store_customer_id");
CREATE INDEX IF NOT EXISTS "store_orders_created_at_idx" ON "store_orders" ("created_at");

CREATE TABLE IF NOT EXISTS "store_order_lines" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "store_order_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "public_id" VARCHAR(80),
  "product_name" VARCHAR(255) NOT NULL,
  "presentation" VARCHAR(255),
  "quantity" INTEGER NOT NULL,
  "unit_price" DECIMAL(10, 2) NOT NULL,
  "line_total" DECIMAL(10, 2) NOT NULL,
  CONSTRAINT "store_order_lines_order_fkey"
    FOREIGN KEY ("store_order_id") REFERENCES "store_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "store_order_lines_product_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "store_order_lines_quantity_check" CHECK ("quantity" > 0)
);

CREATE INDEX IF NOT EXISTS "store_order_lines_order_idx" ON "store_order_lines" ("store_order_id");
CREATE INDEX IF NOT EXISTS "store_order_lines_product_idx" ON "store_order_lines" ("product_id");

-- 6) Committed stock (available = on_hand - committed)
CREATE TABLE IF NOT EXISTS "stock_commitments" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "product_id" UUID NOT NULL,
  "store_order_id" UUID NOT NULL,
  "quantity" INTEGER NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'active',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "released_at" TIMESTAMP(3),
  "fulfilled_at" TIMESTAMP(3),
  CONSTRAINT "stock_commitments_product_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_commitments_order_fkey"
    FOREIGN KEY ("store_order_id") REFERENCES "store_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "stock_commitments_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "stock_commitments_status_check" CHECK (
    "status" IN ('active', 'released', 'fulfilled')
  )
);

CREATE INDEX IF NOT EXISTS "stock_commitments_product_active_idx"
  ON "stock_commitments" ("product_id")
  WHERE "status" = 'active';
CREATE INDEX IF NOT EXISTS "stock_commitments_order_idx"
  ON "stock_commitments" ("store_order_id");
CREATE UNIQUE INDEX IF NOT EXISTS "stock_commitments_order_product_active_key"
  ON "stock_commitments" ("store_order_id", "product_id")
  WHERE "status" = 'active';

-- 7) Allow stock movements/balances once inventory_state is initialized
CREATE OR REPLACE FUNCTION capillaris_product_stock_initialization_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM products WHERE id = NEW.product_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM products WHERE id = NEW.product_id AND kind = 'kit') THEN
    RAISE EXCEPTION 'Stock is not initialized; virtual kits never own balances';
  END IF;
  IF EXISTS (
    SELECT 1 FROM commercial_products
    WHERE product_id = NEW.product_id AND inventory_state = 'uninitialized'
  ) THEN
    RAISE EXCEPTION 'Stock is not initialized; virtual kits never own balances';
  END IF;
  RETURN NEW;
END $$;

COMMIT;
