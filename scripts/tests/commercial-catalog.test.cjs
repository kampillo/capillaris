const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
require('reflect-metadata');
require('ts-node').register({ project: path.resolve(__dirname, '../../apps/api/tsconfig.json'), transpileOnly: true });
const { plainToInstance } = require('class-transformer');
const { validateSync } = require('class-validator');
const { Reflector } = require('@nestjs/core');
const { RolesGuard } = require('../../apps/api/src/common/guards/roles.guard');
const { CommercialCatalogAdminGuard, CommercialCatalogController, StorefrontCatalogController } = require('../../apps/api/src/modules/commercial-catalog/commercial-catalog.controller');
const { commercialInclude } = require('../../apps/api/src/modules/commercial-catalog/commercial-catalog.service');
const { SaveCommercialProductDto } = require('../../apps/api/src/modules/commercial-catalog/dto/save-commercial-product.dto');
const { validateCommercialContent } = require('../../apps/api/src/modules/commercial-catalog/commercial-catalog.policy');
const { StoreInventoryService } = require('../../apps/api/src/modules/store/store-inventory.service');
const { planImport, validateSeed, importTarget } = require('../catalog/import-catalog');
const seed = require('../catalog/storefront-v1.json');
const dto = () => { const { sourceRows, ...value } = structuredClone(seed.products[0]); return value; };
const context = (controller, method, user) => ({ getHandler: () => controller.prototype[method], getClass: () => controller, switchToHttp: () => ({ getRequest: () => ({ user }) }) });
const inventory = new StoreInventoryService({});

test('frozen source has 32 identities, 73 views and 16 structured kits', () => {
  validateSeed(seed);
  assert.equal(seed.products.length, 32);
  assert.equal(seed.products.reduce((n, p) => n + p.gallery.length, 0), 73);
  assert.equal(seed.products.filter(p => p.kind === 'kit').length, 16);
  assert.equal(seed.products.find(p => p.publicId === 'ref-1334').components[2].publicId, 'ref-226');
  assert.equal(seed.products.find(p => p.publicId === 'ref-1335').components[2].publicId, 'ref-227');
});
test('public opt-out is confined to GET handler; anonymous and clinical roles cannot administer', () => {
  const guard = new CommercialCatalogAdminGuard(); const roles = new RolesGuard(new Reflector());
  for (const user of [null, { id: 'u', roles: ['doctor'] }, { id: 'u', roles: ['receptionist'] }, { id: 'u', roles: ['nurse', 'admin'] }, { id: 'u', roles: ['treatment_staff', 'inventory_manager'] }]) {
    for (const method of ['list', 'detail', 'create', 'update', 'options']) assert.throws(() => guard.canActivate(context(CommercialCatalogController, method, user)));
  }
  for (const role of ['admin', 'inventory_manager']) assert(guard.canActivate(context(CommercialCatalogController, 'create', { id: 'u', roles: [role] })));
  assert.equal(roles.canActivate(context(CommercialCatalogController, 'list', null)), false);
  assert.equal(Reflect.getMetadata('isPublic', StorefrontCatalogController.prototype.catalogRead), true);
  assert.equal(Reflect.getMetadata('isPublic', CommercialCatalogController.prototype.create), undefined);
});
test('unknown stock, prices, authors, clinical references and import metadata are rejected', () => {
  for (const key of ['inventoryProductId', 'inventoryState', 'currentQuantity', 'unitPrice', 'priceState', 'createdBy', 'sourceKey', 'sourceRows', 'patientId', 'relatedEntityId', 'notes']) {
    assert(validateSync(plainToInstance(SaveCommercialProductDto, { ...dto(), [key]: 'forbidden' }), { whitelist: true, forbidNonWhitelisted: true }).length, key);
  }
});
test('media policy blocks clinical paths, credentials, signed URLs and arbitrary hosts', () => {
  for (const image of ['/api/v1/images/private', 'javascript:alert(1)', 'https://www.capillaris.com.mx/private.webp?token=secret', 'https://user:pass@www.capillaris.com.mx/x.webp', 'https://unapproved.invalid/image.webp', 'https://www.capillaris.com.mx/api/v1/images/private.webp', 'https://www.capillaris.com.mx/images/case.webp', 'https://www.capillaris.com.mx/products/%2e%2e%2fimages/private.webp']) assert.throws(() => validateCommercialContent({ ...dto(), image }, ['https://www.capillaris.com.mx']));
  validateCommercialContent(dto(), []);
});
test('pending vitamin/minerals review cannot silently disappear in phase one', () => {
  for (const id of ['ref-1325', 'ref-1330']) {
    const value = { ...seed.products.find(p => p.publicId === id), reviewNote: '' };
    assert.throws(() => validateCommercialContent(value, []));
  }
});
test('plan is idempotent, preserves edits and blocks ambiguous commercial matches', () => {
  const plan = planImport(seed, [], 'isolated'); assert.equal(plan.summary.create, 32);
  const existing = seed.products.map((p, i) => ({ publicId: p.publicId, sku: null, name: p.name, presentation: p.presentation, sourceKey: `${seed.source}:${p.publicId}`, sourceHash: plan.actions[i].sourceHash, version: 9 }));
  existing[0].name = 'Edición posterior que se debe preservar';
  assert.deepEqual(planImport(seed, existing, 'isolated').summary, { create: 0, skip: 32, conflict: 0 });
  const collision = [{ ...existing[0], sourceKey: null, publicId: 'otra-identidad', name: seed.products[0].name }];
  assert.equal(planImport(seed, collision, 'isolated').summary.conflict, 1);
  assert.notEqual(plan.planDigest, planImport(seed, existing, 'isolated').planDigest);
});
test('database target defaults to isolated loopback and never reads dotenv', () => {
  assert(importTarget('postgresql://qa@127.0.0.1:55439/capillaris_catalog_test_local', false).local);
  for (const url of ['postgresql://qa@127.0.0.1/production', 'postgresql://qa@db.example.invalid/production']) assert.throws(() => importTarget(url, false));
});

test('commercialInclude loads commercialListing for standalone products and kit components', () => {
  assert.equal(commercialInclude.product.include.commercialListing, true);
  assert.equal(commercialInclude.product.include.stockBalance, true);
  assert.equal(
    commercialInclude.product.include.kitComponents.include.component.include.commercialListing,
    true,
  );
  assert.equal(
    commercialInclude.product.include.kitComponents.include.component.include.stockBalance,
    true,
  );
});

test('standalone physical availability: initialized with stock, zero stock, and uninitialized', async () => {
  const committed = new Map([['prod-1', 2]]);

  assert.deepEqual(
    await inventory.availabilityForProduct(
      {
        id: 'prod-1',
        kind: 'product',
        commercialListing: { inventoryState: 'initialized' },
        stockBalance: { currentQuantity: 12 },
      },
      committed,
    ),
    { status: 'available', quantity: 10 },
  );

  assert.deepEqual(
    await inventory.availabilityForProduct(
      {
        id: 'prod-1',
        kind: 'product',
        commercialListing: { inventoryState: 'initialized' },
        stockBalance: { currentQuantity: 2 },
      },
      committed,
    ),
    { status: 'out_of_stock', quantity: 0 },
  );

  assert.deepEqual(
    await inventory.availabilityForProduct(
      {
        id: 'prod-1',
        kind: 'product',
        commercialListing: { inventoryState: 'uninitialized' },
        stockBalance: { currentQuantity: 12 },
      },
      committed,
    ),
    { status: 'uninitialized' },
  );

  // Regression: missing commercialListing on the loaded product (pre-fix include bug)
  // must not be treated as available even when stockBalance is present.
  assert.deepEqual(
    await inventory.availabilityForProduct(
      {
        id: 'prod-1',
        kind: 'product',
        stockBalance: { currentQuantity: 12 },
      },
      committed,
    ),
    { status: 'uninitialized' },
  );
});

test('kit availability floors on initialized components and respects commitments', async () => {
  const committed = new Map([
    ['comp-a', 1],
    ['comp-b', 0],
  ]);

  assert.deepEqual(
    await inventory.availabilityForProduct(
      {
        id: 'kit-1',
        kind: 'kit',
        kitComponents: [
          {
            quantity: 2,
            component: {
              id: 'comp-a',
              commercialListing: { inventoryState: 'initialized' },
              stockBalance: { currentQuantity: 21 },
            },
          },
          {
            quantity: 1,
            component: {
              id: 'comp-b',
              commercialListing: { inventoryState: 'initialized' },
              stockBalance: { currentQuantity: 10 },
            },
          },
        ],
      },
      committed,
    ),
    { status: 'available', quantity: 10 },
  );

  assert.deepEqual(
    await inventory.availabilityForProduct(
      {
        id: 'kit-1',
        kind: 'kit',
        kitComponents: [
          {
            quantity: 1,
            component: {
              id: 'comp-a',
              commercialListing: { inventoryState: 'initialized' },
              stockBalance: { currentQuantity: 1 },
            },
          },
        ],
      },
      committed,
    ),
    { status: 'out_of_stock', quantity: 0 },
  );

  assert.deepEqual(
    await inventory.availabilityForProduct(
      {
        id: 'kit-1',
        kind: 'kit',
        kitComponents: [
          {
            quantity: 1,
            component: {
              id: 'comp-a',
              commercialListing: { inventoryState: 'uninitialized' },
              stockBalance: { currentQuantity: 50 },
            },
          },
        ],
      },
      committed,
    ),
    { status: 'uninitialized' },
  );
});
