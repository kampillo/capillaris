/** Independent, empty loopback database only. Never truncates an existing database. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('reflect-metadata');
require('ts-node').register({ project: path.resolve(__dirname, '../../apps/api/tsconfig.json'), transpileOnly: true });
const { PrismaClient } = require('@prisma/client');
const { Client } = require(process.env.CATALOG_PG_MODULE || 'pg');
const { CommercialCatalogService, commercialInclude } = require('../../apps/api/src/modules/commercial-catalog/commercial-catalog.service');
const { ProductsService } = require('../../apps/api/src/modules/products/products.service');
const { importTarget, planImport, applyImport } = require('../catalog/import-catalog');
const seed = require('../catalog/storefront-v1.json');
const url = process.env.CATALOG_RELEASE_TEST_DATABASE_URL;
if (!url || !importTarget(url, false).local) throw Error('A new isolated loopback release test database is required');
const db = new PrismaClient({ datasources: { db: { url } } });
const sql = new Client({ connectionString: url });
const migration = fs.readFileSync(path.resolve(__dirname, '../../apps/api/prisma/migrations/20261020070000_commercial_catalog/migration.sql'), 'utf8');
const target = importTarget(url, false).fingerprint;
const actor = '00000000-0000-4000-8000-000000000001';
let enabled = true, sentinel, linked;
const service = new CommercialCatalogService(db, { get: key => key === 'COMMERCIAL_CATALOG_PUBLIC_ENABLED' ? String(enabled) : '' });
const legacy = new ProductsService(db);
const select = { id: true, inventoryProductId: true, updatedAt: true, publicId: true, sku: true, name: true, presentation: true, sourceKey: true, sourceHash: true, version: true };
function form(row) {
  const keys = ['publicId','sku','name','category','presentation','description','contents','usage','cautions','reviewNote','image','width','height','gallery','kind','publication','featured','sortOrder','version'];
  const data = Object.fromEntries(keys.filter(k => row[k] != null).map(k => [k, row[k]]));
  data.components = row.components.map(c => ({ publicId: c.component.publicId, quantity: c.quantity })); return data;
}
before(async () => {
  await sql.connect();
  assert.equal((await sql.query("SELECT to_regclass('public.commercial_products') AS table_name")).rows[0].table_name, null, 'Refuse to touch an already initialized catalog');
  assert.equal(await db.product.count(), 0, 'Refuse a database with existing product data');
  sentinel = await db.product.create({ data: { name: 'Synthetic legacy sentinel', sku: 'SYNTHETIC-LEGACY' } });
  await db.stockBalance.create({ data: { productId: sentinel.id, currentQuantity: 7 } });
});
after(async () => { await sql.end(); await db.$disconnect(); });

test('complete migration rolls back atomically on injected failure, preserving old stock', async () => {
  assert.match(migration, /^BEGIN;/); assert.match(migration, /COMMIT;\s*$/);
  await assert.rejects(() => sql.query(migration.replace(/COMMIT;\s*$/, 'SELECT 1 / 0; COMMIT;')));
  await sql.query('ROLLBACK');
  assert.equal((await sql.query("SELECT to_regclass('public.commercial_products') AS table_name")).rows[0].table_name, null);
  assert.equal((await db.stockBalance.findUnique({ where: { productId: sentinel.id } })).currentQuantity, 7);
  assert.equal((await sql.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname='stock_catalog_guard'")).rows[0].n, 0);
});
test('additive migration applies without binding or changing existing inventory', async () => {
  await sql.query(migration);
  assert.equal(await db.commercialProduct.count(), 0);
  assert.equal(await db.product.count(), 1);
  assert.equal((await db.stockBalance.findUnique({ where: { productId: sentinel.id } })).currentQuantity, 7);
});
test('a database failure halfway through import rolls all inserted rows back', async () => {
  await sql.query(`CREATE FUNCTION synthetic_catalog_import_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.public_id='ref-1331' THEN RAISE EXCEPTION 'synthetic fault'; END IF; RETURN NEW; END; $$; CREATE TRIGGER synthetic_import_failure BEFORE INSERT ON commercial_products FOR EACH ROW EXECUTE FUNCTION synthetic_catalog_import_failure();`);
  const plan = planImport(seed, [], target);
  await assert.rejects(() => db.$transaction(tx => applyImport(tx, seed, plan.planDigest, target)));
  assert.equal(await db.commercialProduct.count(), 0);
  assert.equal(await db.commercialKitComponent.count(), 0);
  await sql.query('DROP TRIGGER synthetic_import_failure ON commercial_products; DROP FUNCTION synthetic_catalog_import_failure();');
  await db.$transaction(tx => applyImport(tx, seed, plan.planDigest, target));
  assert.equal(await db.commercialProduct.count(), 32);
  assert.equal(await db.commercialProduct.count({ where: { inventoryProductId: { not: null } } }), 0);
});
test('repeated reviewed import preserves central edits and stale plans cannot apply', async () => {
  const before = await db.commercialProduct.findMany({ select });
  const stale = planImport(seed, before, target);
  const row = await service.detail('ref-216');
  await service.save({ ...form(row), description: 'Synthetic central edit preserved' }, actor, row.publicId);
  await assert.rejects(() => db.$transaction(tx => applyImport(tx, seed, stale.planDigest, target)));
  const fresh = planImport(seed, await db.commercialProduct.findMany({ select }), target);
  assert.equal(fresh.summary.skip, 32);
  await db.$transaction(tx => applyImport(tx, seed, fresh.planDigest, target));
  assert.equal((await service.detail('ref-216')).description, 'Synthetic central edit preserved');
  assert.equal(await db.product.count(), 1);
});
test('future stock identity is explicit, unique and does not initialize a balance', async () => {
  const row = await service.detail('ref-216');
  linked = await db.product.create({ data: { name: row.name, sku: row.sku, description: row.description, imageUrl: row.image } });
  await db.commercialProduct.update({ where: { id: row.id }, data: { inventoryProductId: linked.id } });
  assert.equal(await db.stockBalance.findUnique({ where: { productId: linked.id } }), null);
  assert.equal((await service.detail(row.publicId)).inventoryState, 'uninitialized');
  const duplicate = { publicId: 'synthetic-duplicate', name: row.name, sku: row.sku, category: row.category, presentation: row.presentation, description: row.description, contents: [], usage: row.usage, cautions: row.cautions, image: row.image, width: row.width, height: row.height, gallery: row.gallery, sourceRows: [], inventoryProductId: linked.id };
  await assert.rejects(() => db.commercialProduct.create({ data: duplicate }));
  assert.equal(await db.commercialProduct.count({ where: { inventoryProductId: linked.id } }), 1);
});
test('central metadata synchronizes the technical Product and cannot diverge through legacy writers', async () => {
  const row = await service.detail('ref-216');
  await service.save({ ...form(row), name: 'Synthetic master name', description: 'Synthetic master description' }, actor, row.publicId);
  const technical = await db.product.findUnique({ where: { id: linked.id } });
  assert.equal(technical.name, 'Synthetic master name'); assert.equal(technical.description, 'Synthetic master description');
  await assert.rejects(() => legacy.update(linked.id, { name: 'Divergent legacy name' }, actor), e => e.getStatus() === 409);
  await assert.rejects(() => legacy.remove(linked.id), e => e.getStatus() === 409);
  await assert.rejects(() => db.product.update({ where: { id: linked.id }, data: { name: 'Direct divergent name' } }));
  const current = await service.detail('ref-216');
  await assert.rejects(() => service.save({ ...form(current), presentation: 'Different stock presentation' }, actor, current.publicId), e => e.getStatus() === 400);
  assert.equal(await db.stockBalance.findUnique({ where: { productId: linked.id } }), null);
});
test('existing balances cannot be bound by name or manual identity assignment', async () => {
  const row = await service.detail('ref-217');
  await assert.rejects(() => db.commercialProduct.update({ where: { id: row.id }, data: { inventoryProductId: sentinel.id } }));
  assert.equal((await service.detail('ref-217')).inventoryProductId, null);
  assert.equal((await db.stockBalance.findUnique({ where: { productId: sentinel.id } })).currentQuantity, 7);
});
test('database rejects nested, cyclic and self-referencing kits even outside the API', async () => {
  const a = await service.detail('ref-1344'), b = await service.detail('ref-1346');
  const results = await Promise.allSettled([
    db.commercialKitComponent.create({ data: { kitId: a.id, componentId: b.id, quantity: 1 } }),
    db.commercialKitComponent.create({ data: { kitId: b.id, componentId: a.id, quantity: 1 } }),
  ]);
  assert(results.every(r => r.status === 'rejected'));
  await assert.rejects(() => db.commercialKitComponent.create({ data: { kitId: a.id, componentId: a.id, quantity: 1 } }));
  await assert.rejects(() => db.commercialProduct.update({ where: { publicId: 'ref-217' }, data: { kind: 'kit', category: 'kits' } }));
});
test('public read fails closed on corrupted stored media instead of exposing a clinical path', async () => {
  const row = await service.detail('ref-216');
  await db.commercialProduct.update({ where: { id: row.id }, data: { publication: 'published', image: 'https://www.capillaris.com.mx/images/synthetic-private.webp' } });
  await assert.rejects(() => service.storefront(), e => e.getStatus() === 503);
  await db.commercialProduct.update({ where: { id: row.id }, data: { publication: 'draft', image: row.image } });
});
test('application rollback switch hides API without deleting catalog or touching stock', async () => {
  enabled = false;
  await assert.rejects(() => service.storefront(), e => e.getStatus() === 404);
  assert.equal(await db.commercialProduct.count(), 32);
  assert.equal((await db.stockBalance.findUnique({ where: { productId: sentinel.id } })).currentQuantity, 7);
  enabled = true;
  const publicData = await service.storefront();
  assert(!JSON.stringify(publicData).includes('inventoryProductId'));
});
