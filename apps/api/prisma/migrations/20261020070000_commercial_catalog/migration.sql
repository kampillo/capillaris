BEGIN;

-- CreateTable
CREATE TABLE "commercial_products" (
    "id" UUID NOT NULL,
    "public_id" VARCHAR(80) NOT NULL,
    "inventory_product_id" UUID,
    "sku" VARCHAR(50),
    "name" VARCHAR(255) NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "presentation" VARCHAR(255) NOT NULL,
    "description" TEXT NOT NULL,
    "contents" TEXT[],
    "usage" TEXT NOT NULL,
    "cautions" TEXT[],
    "review_note" TEXT,
    "image" VARCHAR(500) NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "gallery" JSONB NOT NULL,
    "kind" VARCHAR(20) NOT NULL DEFAULT 'product',
    "publication" VARCHAR(20) NOT NULL DEFAULT 'draft',
    "inventory_state" VARCHAR(30) NOT NULL DEFAULT 'uninitialized',
    "price_state" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "source_key" VARCHAR(160),
    "source_hash" VARCHAR(64),
    "source_rows" INTEGER[],
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "commercial_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commercial_kit_components" (
    "kit_id" UUID NOT NULL,
    "component_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "commercial_kit_components_pkey" PRIMARY KEY ("kit_id","component_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "commercial_products_public_id_key" ON "commercial_products"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "commercial_products_sku_key" ON "commercial_products"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "commercial_products_source_key_key" ON "commercial_products"("source_key");

-- CreateIndex
CREATE INDEX "commercial_products_publication_sort_order_idx" ON "commercial_products"("publication", "sort_order");

-- CreateIndex
CREATE INDEX "commercial_kit_components_component_id_idx" ON "commercial_kit_components"("component_id");

-- AddForeignKey
ALTER TABLE "commercial_kit_components" ADD CONSTRAINT "commercial_kit_components_kit_id_fkey" FOREIGN KEY ("kit_id") REFERENCES "commercial_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commercial_kit_components" ADD CONSTRAINT "commercial_kit_components_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "commercial_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Phase-one invariants. No stock quantity or clinical relation is introduced.
ALTER TABLE "commercial_products" ADD CONSTRAINT "commercial_publication_check" CHECK (publication IN ('draft', 'published', 'archived'));
ALTER TABLE "commercial_products" ADD CONSTRAINT "commercial_kind_check" CHECK ((kind = 'kit' AND category = 'kits') OR (kind = 'product' AND category IN ('shampoocapilar', 'locioncapilar', 'capsulasorales', 'suplementoalimenticio')));
ALTER TABLE "commercial_products" ADD CONSTRAINT "commercial_inventory_uninitialized_check" CHECK (inventory_state = 'uninitialized');
ALTER TABLE "commercial_products" ADD CONSTRAINT "commercial_price_pending_check" CHECK (price_state = 'pending');
ALTER TABLE "commercial_products" ADD CONSTRAINT "commercial_dimensions_check" CHECK (width BETWEEN 1 AND 8000 AND height BETWEEN 1 AND 8000);
ALTER TABLE "commercial_products" ADD CONSTRAINT "commercial_version_check" CHECK (version >= 1);
ALTER TABLE "commercial_kit_components" ADD CONSTRAINT "commercial_component_quantity_check" CHECK (quantity BETWEEN 1 AND 1000);
ALTER TABLE "commercial_kit_components" ADD CONSTRAINT "commercial_no_self_component_check" CHECK (kit_id <> component_id);

-- Stable, optional one-to-one stock identity. No legacy rows are bound or copied.
CREATE UNIQUE INDEX "commercial_products_inventory_product_id_key" ON "commercial_products"("inventory_product_id");
ALTER TABLE "commercial_products" ADD CONSTRAINT "commercial_inventory_product_fkey" FOREIGN KEY ("inventory_product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "commercial_products" ADD CONSTRAINT "commercial_virtual_kit_identity_check" CHECK (kind = 'product' OR inventory_product_id IS NULL);

-- All catalog writers serialize graph/type changes, including direct SQL writers.
CREATE FUNCTION capillaris_commercial_graph_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_kind text; child_kind text;
BEGIN
 PERFORM pg_advisory_xact_lock(20261020, 1);
 SELECT kind INTO parent_kind FROM commercial_products WHERE id = NEW.kit_id FOR UPDATE;
 SELECT kind INTO child_kind FROM commercial_products WHERE id = NEW.component_id FOR UPDATE;
 IF parent_kind IS DISTINCT FROM 'kit' OR child_kind IS DISTINCT FROM 'product' THEN
  RAISE EXCEPTION 'Commercial kits require an individual product component';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER commercial_graph_guard BEFORE INSERT OR UPDATE ON commercial_kit_components FOR EACH ROW EXECUTE FUNCTION capillaris_commercial_graph_guard();

CREATE FUNCTION capillaris_commercial_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE stock_product record;
BEGIN
 PERFORM pg_advisory_xact_lock(20261020, 1);
 IF TG_OP = 'UPDATE' THEN
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN RAISE EXCEPTION 'Commercial kind is immutable'; END IF;
  IF NEW.public_id IS DISTINCT FROM OLD.public_id THEN RAISE EXCEPTION 'Commercial public identity is immutable'; END IF;
  IF OLD.inventory_product_id IS NOT NULL AND (
   NEW.inventory_product_id IS DISTINCT FROM OLD.inventory_product_id OR NEW.sku IS DISTINCT FROM OLD.sku OR
   NEW.presentation IS DISTINCT FROM OLD.presentation OR NEW.kind IS DISTINCT FROM OLD.kind
  ) THEN RAISE EXCEPTION 'Linked stock presentation identity is immutable'; END IF;
 END IF;
 IF NEW.kind <> 'product' AND EXISTS (SELECT 1 FROM commercial_kit_components WHERE component_id = NEW.id) THEN
  RAISE EXCEPTION 'A kit component cannot become a kit';
 END IF;
 IF NEW.kind <> 'kit' AND EXISTS (SELECT 1 FROM commercial_kit_components WHERE kit_id = NEW.id) THEN
  RAISE EXCEPTION 'A kit with components cannot become an individual product';
 END IF;
 IF NEW.inventory_product_id IS NOT NULL THEN
  SELECT id, name, sku, description, image_url INTO stock_product FROM products WHERE id = NEW.inventory_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock identity does not exist'; END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.inventory_product_id IS NULL) THEN
   IF EXISTS (SELECT 1 FROM stock_balances WHERE product_id = NEW.inventory_product_id) OR EXISTS (SELECT 1 FROM stock_movements WHERE product_id = NEW.inventory_product_id) THEN
    RAISE EXCEPTION 'Binding legacy balances or movements is not permitted in this phase';
   END IF;
   IF stock_product.name IS DISTINCT FROM NEW.name OR stock_product.sku IS DISTINCT FROM NEW.sku OR stock_product.description IS DISTINCT FROM NEW.description OR stock_product.image_url IS DISTINCT FROM NEW.image THEN
    RAISE EXCEPTION 'Stock identity must be created explicitly from the central catalog';
   END IF;
  END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER commercial_identity_guard BEFORE INSERT OR UPDATE ON commercial_products FOR EACH ROW EXECUTE FUNCTION capillaris_commercial_identity_guard();

-- Product is a technical stock projection for linked rows, never another editor.
CREATE FUNCTION capillaris_commercial_sync_stock_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.inventory_product_id IS NOT NULL THEN
  UPDATE products SET name = NEW.name, sku = NEW.sku, description = NEW.description, image_url = NEW.image, updated_at = CURRENT_TIMESTAMP WHERE id = NEW.inventory_product_id;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER commercial_sync_stock_identity AFTER UPDATE OF name, sku, description, image ON commercial_products FOR EACH ROW EXECUTE FUNCTION capillaris_commercial_sync_stock_identity();

CREATE FUNCTION capillaris_stock_catalog_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE master record;
BEGIN
 SELECT name, sku, description, image INTO master FROM commercial_products WHERE inventory_product_id = NEW.id;
 IF FOUND AND (NEW.name IS DISTINCT FROM master.name OR NEW.sku IS DISTINCT FROM master.sku OR NEW.description IS DISTINCT FROM master.description OR NEW.image_url IS DISTINCT FROM master.image) THEN
  RAISE EXCEPTION 'Edit this linked product through the central commercial catalog';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER stock_catalog_guard BEFORE UPDATE OF name, sku, description, image_url ON products FOR EACH ROW EXECUTE FUNCTION capillaris_stock_catalog_guard();

COMMIT;
