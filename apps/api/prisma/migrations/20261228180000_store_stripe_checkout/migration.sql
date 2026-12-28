-- Step 3: Stripe checkout drafts, webhook idempotency, catalog Stripe ids,
-- and additive StoreOrder / StoreSettings fields. Backward-compatible.

BEGIN;

-- 1) Stripe catalog ids on commercial listings
ALTER TABLE "commercial_products"
  ADD COLUMN IF NOT EXISTS "stripe_product_id" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "stripe_price_id" VARCHAR(255);

-- 2) Store settings: nullable shipping (null = tarifa por confirmar) + contact/legal
ALTER TABLE "store_settings"
  ALTER COLUMN "shipping_fee_national_mxn" DROP NOT NULL,
  ALTER COLUMN "shipping_fee_national_mxn" DROP DEFAULT,
  ALTER COLUMN "shipping_fee_local_mxn" DROP NOT NULL,
  ALTER COLUMN "shipping_fee_local_mxn" DROP DEFAULT;

ALTER TABLE "store_settings"
  ADD COLUMN IF NOT EXISTS "billing_email" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "returns_contact" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "privacy_policy_url" VARCHAR(500),
  ADD COLUMN IF NOT EXISTS "holidays" JSONB;

-- 3) Store order Stripe / warning / folio fields
ALTER TABLE "store_orders"
  ADD COLUMN IF NOT EXISTS "order_number" VARCHAR(40),
  ADD COLUMN IF NOT EXISTS "stripe_refund_id" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "warnings_accepted_at" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "store_orders_order_number_key"
  ON "store_orders" ("order_number")
  WHERE "order_number" IS NOT NULL;

-- 4) Pre-payment checkout drafts (never create StoreOrder until paid)
CREATE TABLE IF NOT EXISTS "store_checkout_drafts" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "stripe_session_id" VARCHAR(255) NOT NULL,
  "status" VARCHAR(30) NOT NULL,
  "customer_snapshot" JSONB NOT NULL,
  "shipping_snapshot" JSONB NOT NULL,
  "items_snapshot" JSONB NOT NULL,
  "subtotal_mxn" DECIMAL(10, 2) NOT NULL,
  "shipping_mxn" DECIMAL(10, 2) NOT NULL,
  "total_mxn" DECIMAL(10, 2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'MXN',
  "estimated_ship_date" DATE NOT NULL,
  "requires_invoice" BOOLEAN NOT NULL DEFAULT false,
  "warnings_accepted_at" TIMESTAMP(3),
  "stripe_payment_intent_id" VARCHAR(255),
  "store_order_id" UUID,
  "error_message" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "store_checkout_drafts_status_check" CHECK (
    "status" IN ('pending', 'completed', 'expired', 'failed', 'refunded_oos')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "store_checkout_drafts_stripe_session_id_key"
  ON "store_checkout_drafts" ("stripe_session_id");
CREATE INDEX IF NOT EXISTS "store_checkout_drafts_status_idx"
  ON "store_checkout_drafts" ("status");

-- 5) Webhook idempotency + error logging
CREATE TABLE IF NOT EXISTS "stripe_webhook_events" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "stripe_event_id" VARCHAR(255) NOT NULL,
  "event_type" VARCHAR(120) NOT NULL,
  "status" VARCHAR(30) NOT NULL,
  "processed_at" TIMESTAMP(3),
  "error_message" TEXT,
  "payload_summary" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stripe_webhook_events_status_check" CHECK (
    "status" IN ('received', 'processed', 'ignored', 'error')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "stripe_webhook_events_stripe_event_id_key"
  ON "stripe_webhook_events" ("stripe_event_id");
CREATE INDEX IF NOT EXISTS "stripe_webhook_events_event_type_idx"
  ON "stripe_webhook_events" ("event_type");

COMMIT;
