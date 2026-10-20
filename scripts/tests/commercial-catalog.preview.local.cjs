const assert = require('node:assert/strict');
const path = require('node:path');
require('reflect-metadata');
require('ts-node').register({ project: path.resolve(__dirname, '../../apps/api/tsconfig.json'), transpileOnly: true });
const { NestFactory } = require('@nestjs/core');
const { Module, ValidationPipe, Controller, Get } = require('@nestjs/common');
const { APP_GUARD } = require('@nestjs/core');
const { ConfigService } = require('@nestjs/config');
const { JwtService } = require('@nestjs/jwt');
const { PrismaClient } = require('@prisma/client');
const { PrismaService } = require('../../apps/api/src/prisma/prisma.service');
const { JwtStrategy } = require('../../apps/api/src/modules/auth/strategies/jwt.strategy');
const { JwtAuthGuard } = require('../../apps/api/src/common/guards/jwt-auth.guard');
const { RolesGuard } = require('../../apps/api/src/common/guards/roles.guard');
const { CurrentUser } = require('../../apps/api/src/common/decorators/current-user.decorator');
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
class FixtureProfile { me(user) { return { id: user.id, nombre: 'Catálogo', apellido: 'Pruebas', email: 'synthetic@example.invalid', roles: user.roles }; } }
Controller('auth')(FixtureProfile);
Get('me')(FixtureProfile.prototype, 'me', Object.getOwnPropertyDescriptor(FixtureProfile.prototype, 'me'));
CurrentUser()(FixtureProfile.prototype, 'me', 0);
class FixtureModule {}
// Only commercial tables and synthetic actors: the clinical AppModule is never bootstrapped.
Module({ controllers: [FixtureProfile], imports: [CommercialCatalogModule], providers: [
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

(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE commercial_kit_components, commercial_products CASCADE');
  const target = importTarget(testUrl, false).fingerprint;
  await prisma.$transaction(tx => applyImport(tx, seed, planImport(seed, [], target).planDigest, target));
  await prisma.commercialProduct.updateMany({ data: { publication: 'published' } });
  configuration.enabled = true;
  app = await NestFactory.create(FixtureModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableCors({ origin: ['http://127.0.0.1:6033', 'http://127.0.0.1:6034'] });
  await app.listen(6032, '127.0.0.1');
  console.log('Commercial synthetic preview ready on 127.0.0.1:6032; no clinical routes or real users.');
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await app.close(); await prisma.$disconnect(); process.exit(0); });
})().catch(() => { console.error('Local catalog preview failed'); process.exitCode = 1; });
