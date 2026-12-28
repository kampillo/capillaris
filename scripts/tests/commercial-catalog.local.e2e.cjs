const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
require('reflect-metadata');
require('ts-node').register({ project: path.resolve(__dirname, '../../apps/api/tsconfig.json'), transpileOnly: true });
const { NestFactory } = require('@nestjs/core');
const { Module, ValidationPipe } = require('@nestjs/common');
const { APP_GUARD } = require('@nestjs/core');
const { ConfigService } = require('@nestjs/config');
const { JwtService } = require('@nestjs/jwt');
const { PrismaClient } = require('@prisma/client');
const { PrismaService } = require('../../apps/api/src/prisma/prisma.service');
const { JwtStrategy } = require('../../apps/api/src/modules/auth/strategies/jwt.strategy');
const { JwtAuthGuard } = require('../../apps/api/src/common/guards/jwt-auth.guard');
const { RolesGuard } = require('../../apps/api/src/common/guards/roles.guard');
const { CommercialCatalogModule } = require('../../apps/api/src/modules/commercial-catalog/commercial-catalog.module');
const { CommercialCatalogService } = require('../../apps/api/src/modules/commercial-catalog/commercial-catalog.service');
const { planImport, applyImport, importTarget } = require('../catalog/import-catalog');
const seed = require('../catalog/storefront-v1.json');
const testUrl = process.env.CATALOG_TEST_DATABASE_URL;
if (!testUrl || !importTarget(testUrl, false).local) throw Error('Explicit isolated catalog test database required');
const prisma = new PrismaClient({ datasources: { db: { url: testUrl } } });
const configuration = { enabled: false };
const config = { get: key => key === 'COMMERCIAL_CATALOG_PUBLIC_ENABLED' ? String(configuration.enabled) : '' };
const fixtureSecret = 'synthetic-local-catalog-test-only-not-a-real-credential';
const signer = new JwtService({ secret: fixtureSecret });
const actors = { admin: ['admin'], inventory: ['inventory_manager'], doctor: ['doctor'], mixed: ['admin', 'nurse'] };
const ids = Object.keys(actors);
const identityDb = { user: { findUnique: async ({ where }) => ids.includes(where.id) ? { id: `00000000-0000-4000-8000-${String(ids.indexOf(where.id)+1).padStart(12,'0')}`, email: 'synthetic@example.invalid', authVersion: 0, isActive: true, deletedAt: null, userRoles: actors[where.id].map(name => ({ role: { name } })) } : null } };
class FixtureModule {}
// Only commercial tables and synthetic actors: the clinical AppModule is never bootstrapped.
Module({ imports: [CommercialCatalogModule], providers: [
  { provide: PrismaService, useValue: prisma }, { provide: ConfigService, useValue: config },
  { provide: JwtStrategy, useFactory: () => new JwtStrategy({ get: () => fixtureSecret }, identityDb) },
  { provide: APP_GUARD, useClass: JwtAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard },
], exports: [PrismaService, ConfigService] })(FixtureModule);
// Imported module dependencies need global providers, just as in the real app.
Reflect.defineMetadata('__module:global__', true, FixtureModule);
let app, origin;
const adminId = '00000000-0000-4000-8000-000000000001';
async function request(route, method = 'GET', body, actor) {
  const response = await fetch(`${origin}/api/v1${route}`, { method, headers: { 'Content-Type': 'application/json', ...(actor ? { Authorization: `Bearer ${signer.sign({ sub: actor }, { expiresIn: '1h' })}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
}
function form(row) { const keys = ['publicId','sku','name','category','presentation','description','contents','usage','cautions','reviewNote','image','width','height','gallery','kind','publication','featured','sortOrder','version']; const data = Object.fromEntries(keys.filter(k => row[k] != null).map(k => [k, row[k]])); data.components = row.components.map(c => ({ publicId: c.component.publicId, quantity: c.quantity })); return data; }
before(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE commercial_kit_components, commercial_products CASCADE');
  app = await NestFactory.create(FixtureModule, { logger: false });
  app.setGlobalPrefix('api/v1'); app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
});
after(async () => { if (app) await app.close(); await prisma.$disconnect(); });
test('HTTP denies anonymous reads/writes to admin and denies clinical roles', async () => {
  assert.equal((await request('/commercial-catalog')).status, 401);
  assert.equal((await request('/commercial-catalog', 'POST', {})).status, 401);
  for (const role of ['doctor', 'mixed']) assert.equal((await request('/commercial-catalog', 'GET', null, role)).status, 403);
  assert.equal((await request('/commercial-catalog', 'GET', null, 'inventory')).status, 200);
  assert.equal((await request('/storefront/catalog')).status, 404);
});
test('ambiguous matches abort the whole import without partial writes', async () => {
  const target = importTarget(testUrl, false).fingerprint;
  const first = seed.products[0];
  await prisma.commercialProduct.create({ data: { publicId: 'synthetic-collision', name: first.name, presentation: first.presentation, category: first.category, description: 'Synthetic', contents: [], usage: 'Synthetic', cautions: ['Synthetic'], image: first.image, width: first.width, height: first.height, gallery: first.gallery, sourceRows: [] } });
  const existing = await prisma.commercialProduct.findMany({ select: { id: true, inventoryProductId: true, updatedAt: true, publicId: true, sku: true, name: true, presentation: true, sourceKey: true, sourceHash: true, version: true } });
  const plan = planImport(seed, existing, target);
  assert.equal(plan.summary.conflict, 1);
  await assert.rejects(() => prisma.$transaction(tx => applyImport(tx, seed, plan.planDigest, target)));
  assert.equal(await prisma.commercialProduct.count(), 1);
  await prisma.commercialProduct.delete({ where: { publicId: 'synthetic-collision' } });
});
test('reviewed import creates drafts once and repeated imports preserve later edits', async () => {
  const target = importTarget(testUrl, false).fingerprint;
  const plan = planImport(seed, [], target);
  await prisma.$transaction(tx => applyImport(tx, seed, plan.planDigest, target));
  assert.equal(await prisma.commercialProduct.count(), 32);
  assert.equal(await prisma.commercialProduct.count({ where: { publication: 'draft', inventoryState: 'uninitialized', priceState: 'pending' } }), 32);
  await prisma.commercialProduct.update({ where: { publicId: 'ref-216' }, data: { description: 'Edición sintética posterior', version: { increment: 1 } } });
  const existing = await prisma.commercialProduct.findMany({ select: { id: true, inventoryProductId: true, updatedAt: true, publicId: true, sku: true, name: true, presentation: true, sourceKey: true, sourceHash: true, version: true } });
  const second = planImport(seed, existing, target);
  await prisma.$transaction(tx => applyImport(tx, seed, second.planDigest, target));
  assert.equal(second.summary.skip, 32);
  assert.equal((await prisma.commercialProduct.findUnique({ where: { publicId: 'ref-216' } })).description, 'Edición sintética posterior');
  await assert.rejects(() => prisma.$transaction(tx => applyImport(tx, seed, plan.planDigest, target)));
});
test('drafts are private and published kits require individually published components', async () => {
  configuration.enabled = true;
  assert.equal((await request('/storefront/catalog')).body.products.length, 0);
  const row = (await request('/commercial-catalog/ref-1344', 'GET', null, 'admin')).body;
  assert.equal((await request('/commercial-catalog/ref-1344', 'PUT', { ...form(row), publication: 'published' }, 'admin')).status, 400);
  await prisma.commercialProduct.updateMany({ where: { kind: 'product' }, data: { publication: 'published' } });
  assert.equal((await request('/commercial-catalog/ref-1344', 'PUT', { ...form(row), publication: 'published' }, 'admin')).status, 200);
  await prisma.commercialProduct.updateMany({ data: { publication: 'published' } });
});
test('public JSON has 32 entries/73 views and no internal or clinical fields', async () => {
  const result = await request('/storefront/catalog'); assert.equal(result.status, 200);
  assert.equal(result.body.products.length, 32); assert.equal(result.body.products.reduce((n, p) => n + p.gallery.length, 0), 73);
  const keys = new Set(['id','name','category','presentation','description','contents','usage','cautions','reviewNote','image','width','height','gallery','kind','featured','sortOrder','components','availability','price','sanitaryLegend','sanitaryRegistry','advertisingPermit','requiresWarningAck']);
  for (const p of result.body.products) {
    assert(Object.keys(p).every(k => keys.has(k)));
    assert(['uninitialized', 'available', 'out_of_stock'].includes(p.availability.status));
    assert(['pending', 'confirmed'].includes(p.price.status));
    if (p.price.status === 'pending') assert.deepEqual(p.price, { status: 'pending' });
    if (p.availability.status === 'uninitialized') assert.deepEqual(p.availability, { status: 'uninitialized' });
  }
  for (const forbidden of ['inventoryProductId','sourceKey','sourceHash','sourceRows','createdBy','updatedBy','stockMovements','patientId','relatedEntityId','unitPrice','currentQuantity']) assert(!JSON.stringify(result.body).includes(`"${forbidden}"`));
  assert.equal((await request('/storefront/catalog', 'POST', {})).status, 404);
});
test('admin edits are reflected publicly; optimistic locking prevents lost edits', async () => {
  const row = (await request('/commercial-catalog/ref-216', 'GET', null, 'admin')).body;
  const data = { ...form(row), description: 'Descripción pública modificada desde administración' };
  const responses = await Promise.all([request('/commercial-catalog/ref-216', 'PUT', data, 'admin'), request('/commercial-catalog/ref-216', 'PUT', { ...data, name: 'Otro nombre' }, 'admin')]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  assert.equal((await request('/storefront/catalog')).body.products.find(p => p.id === 'ref-216').description, data.description);
  const invalid = await request('/commercial-catalog/ref-216', 'PUT', { ...data, currentQuantity: 10, patientId: 'private' }, 'admin'); assert.equal(invalid.status, 400);
});
test('kit quantities are editable and validated without discounting stock', async () => {
  const row = (await request('/commercial-catalog/ref-1344', 'GET', null, 'admin')).body;
  const data = form(row); data.components[0].quantity = 2;
  assert.equal((await request('/commercial-catalog/ref-1344', 'PUT', data, 'admin')).status, 200);
  const kit = (await request('/storefront/catalog')).body.products.find(p => p.id === 'ref-1344');
  assert(kit.components.some(c => c.quantity === 2)); assert(kit.contents.some(c => c.startsWith('2 × ')));
  data.components[0].quantity = 0;
  assert.equal((await request('/commercial-catalog/ref-1344', 'PUT', data, 'admin')).status, 400);
});
test('unpublishing components hides dependent kits; nested kits/self-reference rejected', async () => {
  const service = app.get(CommercialCatalogService);
  const row = await service.detail('ref-216');
  await service.save({ ...form(row), publication: 'draft' }, adminId, 'ref-216');
  const publicRows = (await request('/storefront/catalog')).body.products;
  assert(!publicRows.some(p => p.id === 'ref-216')); assert(!publicRows.some(p => p.id === 'ref-1344'));
  const kit = await service.detail('ref-1344');
  await assert.rejects(() => service.save({ ...form(kit), components: [{ publicId: 'ref-1344', quantity: 1 }] }, adminId, kit.publicId));
  await assert.rejects(() => service.save({ ...form(kit), components: [{ publicId: 'ref-1346', quantity: 1 }] }, adminId, kit.publicId));
});
test('database rejects initialized stock or confirmed prices in this phase', async () => {
  await assert.rejects(() => prisma.commercialProduct.update({ where: { publicId: 'ref-216' }, data: { inventoryState: 'initialized' } }));
  await assert.rejects(() => prisma.commercialProduct.update({ where: { publicId: 'ref-216' }, data: { priceState: 'confirmed' } }));
});
