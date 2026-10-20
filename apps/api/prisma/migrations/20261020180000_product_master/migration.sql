BEGIN;
SELECT pg_advisory_xact_lock(20261020, 1);
LOCK TABLE commercial_products, products IN SHARE ROW EXCLUSIVE MODE;

-- No legacy Product is reused, renamed or assigned a balance. Additive defaults only.
ALTER TABLE products ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'product';
ALTER TABLE products ADD COLUMN IF NOT EXISTS presentation VARCHAR(255);
ALTER TABLE products ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE commercial_products ADD COLUMN IF NOT EXISTS product_id UUID;

DROP TRIGGER IF EXISTS commercial_identity_guard ON commercial_products;
DROP TRIGGER IF EXISTS commercial_sync_stock_identity ON commercial_products;
DROP TRIGGER IF EXISTS stock_catalog_guard ON products;
DROP FUNCTION IF EXISTS capillaris_commercial_identity_guard();
DROP FUNCTION IF EXISTS capillaris_commercial_sync_stock_identity();
DROP FUNCTION IF EXISTS capillaris_stock_catalog_guard();

DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM commercial_products WHERE product_id IS NULL) THEN
  IF EXISTS(SELECT 1 FROM commercial_products WHERE inventory_product_id IS NOT NULL) THEN
   RAISE EXCEPTION 'Unexpected previous stock link; reconcile before product unification';
  END IF;
  IF EXISTS(SELECT 1 FROM commercial_products c JOIN products p ON p.id=c.id WHERE c.product_id IS NULL) THEN
   RAISE EXCEPTION 'Product identity collision; no existing product may be reused';
  END IF;
  INSERT INTO products(id,sku,name,description,image_url,kind,presentation,version,created_at,updated_at,created_by,updated_by)
   SELECT id,sku,name,description,image,kind,presentation,version,created_at,updated_at,created_by,updated_by
   FROM commercial_products WHERE product_id IS NULL;
  UPDATE commercial_products SET product_id=id WHERE product_id IS NULL;
 END IF;
END $$;
ALTER TABLE commercial_products ALTER COLUMN product_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS commercial_products_product_id_key ON commercial_products(product_id);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='commercial_product_master_fkey') THEN
  ALTER TABLE commercial_products ADD CONSTRAINT commercial_product_master_fkey FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE RESTRICT;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='commercial_legacy_link_unused') THEN
  ALTER TABLE commercial_products ADD CONSTRAINT commercial_legacy_link_unused CHECK(inventory_product_id IS NULL);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='product_kind_check') THEN
  ALTER TABLE products ADD CONSTRAINT product_kind_check CHECK(kind IN ('product','kit'));
  ALTER TABLE products ADD CONSTRAINT product_version_check CHECK(version>=1);
 END IF;
END $$;

-- The previous physical table is retained as a release snapshot, never edited again.
-- Its read-compatible view keeps the previous public deployment usable during rollout.
DO $$ BEGIN
 IF to_regclass('public.commercial_kit_components_v1') IS NULL THEN
  ALTER TABLE commercial_kit_components RENAME TO commercial_kit_components_v1;
 END IF;
END $$;
DROP TRIGGER IF EXISTS commercial_graph_guard ON commercial_kit_components_v1;
DROP FUNCTION IF EXISTS capillaris_commercial_graph_guard();
DO $$ BEGIN
 IF to_regclass('public.product_kit_components') IS NULL THEN
  CREATE TABLE product_kit_components (
   kit_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
   component_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
   quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 1000),
   PRIMARY KEY(kit_id,component_id), CHECK(kit_id<>component_id)
  );
  INSERT INTO product_kit_components(kit_id,component_id,quantity)
   SELECT k.product_id,c.product_id,v.quantity FROM commercial_kit_components_v1 v
   JOIN commercial_products k ON k.id=v.kit_id JOIN commercial_products c ON c.id=v.component_id;
 END IF;
END $$;
CREATE OR REPLACE VIEW commercial_kit_components AS
 SELECT k.id AS kit_id,c.id AS component_id,x.quantity FROM product_kit_components x
 JOIN commercial_products k ON k.product_id=x.kit_id JOIN commercial_products c ON c.product_id=x.component_id;

CREATE OR REPLACE FUNCTION capillaris_product_kit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_kind text; child_kind text;
BEGIN
 PERFORM pg_advisory_xact_lock(20261020,1);
 SELECT kind INTO parent_kind FROM products WHERE id=NEW.kit_id FOR UPDATE;
 SELECT kind INTO child_kind FROM products WHERE id=NEW.component_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM stock_balances WHERE product_id=NEW.component_id) OR EXISTS(SELECT 1 FROM stock_movements WHERE product_id=NEW.component_id) THEN RAISE EXCEPTION 'Previous inventory cannot be used in an uninitialized kit'; END IF;
 IF parent_kind IS DISTINCT FROM 'kit' OR child_kind IS DISTINCT FROM 'product' THEN
  RAISE EXCEPTION 'Kits require individual Product components';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS product_kit_graph_guard ON product_kit_components;
CREATE TRIGGER product_kit_graph_guard BEFORE INSERT OR UPDATE ON product_kit_components FOR EACH ROW EXECUTE FUNCTION capillaris_product_kit_guard();

CREATE OR REPLACE FUNCTION capillaris_product_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind IS DISTINCT FROM OLD.kind THEN RAISE EXCEPTION 'Product kind is immutable; create another product'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS product_identity_guard ON products;
CREATE TRIGGER product_identity_guard BEFORE UPDATE OF kind ON products FOR EACH ROW EXECUTE FUNCTION capillaris_product_identity_guard();

-- Commercial common columns are a read-compatible projection, never another master.
CREATE OR REPLACE FUNCTION capillaris_commercial_product_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
 SELECT name,sku,description,image_url,kind,presentation,version INTO p FROM products WHERE id=NEW.product_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'A commercial profile requires a Product'; END IF;
 IF TG_OP='INSERT' AND (EXISTS(SELECT 1 FROM stock_balances WHERE product_id=NEW.product_id) OR EXISTS(SELECT 1 FROM stock_movements WHERE product_id=NEW.product_id)) THEN RAISE EXCEPTION 'Existing inventory cannot be assigned to this uninitialized commercial profile'; END IF;
 IF TG_OP='UPDATE' AND (NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.public_id IS DISTINCT FROM OLD.public_id) THEN
  RAISE EXCEPTION 'Product link and public reference are stable';
 END IF;
 IF NEW.name IS DISTINCT FROM p.name OR NEW.sku IS DISTINCT FROM p.sku OR NEW.description IS DISTINCT FROM COALESCE(p.description,'') OR NEW.image IS DISTINCT FROM COALESCE(p.image_url,'') OR NEW.kind IS DISTINCT FROM p.kind OR NEW.presentation IS DISTINCT FROM COALESCE(p.presentation,'') OR NEW.version IS DISTINCT FROM p.version THEN
  RAISE EXCEPTION 'Edit canonical product data through Products';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS commercial_product_master_guard ON commercial_products;
CREATE TRIGGER commercial_product_master_guard BEFORE INSERT OR UPDATE ON commercial_products FOR EACH ROW EXECUTE FUNCTION capillaris_commercial_product_guard();
CREATE OR REPLACE FUNCTION capillaris_product_sync_commercial() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE commercial_products SET name=NEW.name,sku=NEW.sku,description=COALESCE(NEW.description,''),image=COALESCE(NEW.image_url,''),kind=NEW.kind,presentation=COALESCE(NEW.presentation,''),version=NEW.version,updated_at=NEW.updated_at WHERE product_id=NEW.id;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS product_sync_commercial ON products;
CREATE TRIGGER product_sync_commercial AFTER UPDATE OF name,sku,description,image_url,kind,presentation,version ON products FOR EACH ROW EXECUTE FUNCTION capillaris_product_sync_commercial();

CREATE OR REPLACE FUNCTION capillaris_product_stock_initialization_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM products WHERE id=NEW.product_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM products WHERE id=NEW.product_id AND kind='kit') OR EXISTS(SELECT 1 FROM commercial_products WHERE product_id=NEW.product_id AND inventory_state='uninitialized') THEN
  RAISE EXCEPTION 'Stock is not initialized; virtual kits never own balances';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS product_stock_balance_guard ON stock_balances;
CREATE TRIGGER product_stock_balance_guard BEFORE INSERT OR UPDATE ON stock_balances FOR EACH ROW EXECUTE FUNCTION capillaris_product_stock_initialization_guard();
DROP TRIGGER IF EXISTS product_stock_movement_guard ON stock_movements;
CREATE TRIGGER product_stock_movement_guard BEFORE INSERT OR UPDATE ON stock_movements FOR EACH ROW EXECUTE FUNCTION capillaris_product_stock_initialization_guard();
COMMIT;
