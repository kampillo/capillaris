const { test, before, after } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
require("reflect-metadata");
require("ts-node").register({
  project: path.resolve(__dirname, "../../apps/api/tsconfig.json"),
  transpileOnly: true,
});
const { Client } = require(process.env.CATALOG_PG_MODULE || "pg"),
  { PrismaClient } = require("@prisma/client");
const {
  ProductsService,
  productInclude,
} = require("../../apps/api/src/modules/products/products.service");
const {
  CommercialCatalogService,
} = require("../../apps/api/src/modules/commercial-catalog/commercial-catalog.service");
const { NestFactory, APP_GUARD } = require("@nestjs/core"),
  { Module, ValidationPipe } = require("@nestjs/common"),
  { ConfigService } = require("@nestjs/config"),
  { JwtService } = require("@nestjs/jwt");
const { PrismaService } = require("../../apps/api/src/prisma/prisma.service"),
  {
    JwtStrategy,
  } = require("../../apps/api/src/modules/auth/strategies/jwt.strategy"),
  { JwtAuthGuard } = require("../../apps/api/src/common/guards/jwt-auth.guard"),
  { RolesGuard } = require("../../apps/api/src/common/guards/roles.guard");
const {
    ProductsModule,
  } = require("../../apps/api/src/modules/products/products.module"),
  {
    CommercialCatalogModule,
  } = require("../../apps/api/src/modules/commercial-catalog/commercial-catalog.module");
const url = process.env.PRODUCT_MASTER_TEST_DATABASE_URL;
if (
  !url ||
  new URL(url).hostname !== "127.0.0.1" ||
  !/^\/capillaris_catalog_test_unification_[a-z0-9_]+$/.test(
    new URL(url).pathname,
  )
)
  throw Error("New isolated synthetic database required");
const sql = new Client({ connectionString: url }),
  db = new PrismaClient({ datasources: { db: { url } } });
const root = path.resolve(__dirname, "../.."),
  seed = require("../catalog/storefront-v1.json"),
  migration = fs.readFileSync(
    path.join(
      root,
      "apps/api/prisma/migrations/20261020180000_product_master/migration.sql",
    ),
    "utf8",
  );
const products = new ProductsService(db),
  config = {
    get: (k) => (k === "COMMERCIAL_CATALOG_PUBLIC_ENABLED" ? "true" : ""),
  },
  store = new CommercialCatalogService(db, config),
  actor = "00000000-0000-4000-8000-000000000001";
const key = "synthetic-product-master-test-only-not-a-real-credential",
  signer = new JwtService({ secret: key }),
  roles = {
    admin: ["admin"],
    inventory: ["inventory_manager"],
    doctor: ["doctor"],
    nurse: ["nurse"],
    treatment: ["treatment_staff"],
    mixed: ["admin", "nurse"],
  };
const identity = {
  user: {
    findUnique: async ({ where }) =>
      roles[where.id]
        ? {
            id: actor,
            email: "synthetic@example.invalid",
            authVersion: 0,
            isActive: true,
            deletedAt: null,
            userRoles: roles[where.id].map((name) => ({ role: { name } })),
          }
        : null,
  },
};
class FixtureModule {}
Module({
  imports: [ProductsModule, CommercialCatalogModule],
  providers: [
    { provide: PrismaService, useValue: db },
    { provide: ConfigService, useValue: config },
    {
      provide: JwtStrategy,
      useFactory: () => new JwtStrategy({ get: () => key }, identity),
    },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [PrismaService, ConfigService],
})(FixtureModule);
Reflect.defineMetadata("__module:global__", true, FixtureModule);
let app, origin, sentinel, beforeRows, editedId;
const digest = (x) =>
  crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex");
async function snapshot() {
  return (
    await sql.query(
      "SELECT id,public_id,sku,name,category,presentation,description,contents,usage,cautions,review_note,image,width,height,gallery,kind,publication,inventory_state,price_state,featured,sort_order,version,source_key,source_hash,source_rows,created_at,updated_at FROM commercial_products ORDER BY id",
    )
  ).rows;
}
async function request(route, method = "GET", body, who) {
  const r = await fetch(origin + "/api/v1" + route, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(who
        ? {
            Authorization:
              "Bearer " + signer.sign({ sub: who }, { expiresIn: "1h" }),
          }
        : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, body: await r.json() };
}
function input(p) {
  const c = p.commercialListing;
  const keys = [
    "publicId",
    "category",
    "contents",
    "usage",
    "cautions",
    "reviewNote",
    "width",
    "height",
    "gallery",
    "publication",
    "featured",
    "sortOrder",
  ];
  return {
    name: p.name,
    sku: p.sku,
    description: p.description,
    imageUrl: p.imageUrl,
    kind: p.kind,
    presentation: p.presentation,
    version: p.version,
    components: p.kitComponents.map((x) => ({
      productId: x.componentId,
      quantity: x.quantity,
    })),
    storefront: c
      ? Object.fromEntries(
          keys.filter((k) => c[k] != null).map((k) => [k, c[k]]),
        )
      : undefined,
  };
}
before(async () => {
  await sql.connect();
  assert.equal(
    (await sql.query("SELECT to_regclass('public.products') AS name")).rows[0]
      .name,
    null,
    "Refuse an existing database",
  );
  const dirs = fs
    .readdirSync(path.join(root, "apps/api/prisma/migrations"))
    .filter((x) => x < "20261020180000_product_master")
    .sort();
  for (const d of dirs) {
    const p = path.join(root, "apps/api/prisma/migrations", d, "migration.sql");
    if (fs.existsSync(p)) await sql.query(fs.readFileSync(p, "utf8"));
  }
  sentinel = crypto.randomUUID();
  await sql.query(
    "INSERT INTO products(id,name,sku,updated_at) VALUES($1,$2,$3,NOW())",
    [sentinel, seed.products[0].name, "SYNTHETIC-LEGACY-SENTINEL"],
  );
  await sql.query(
    "INSERT INTO stock_balances(id,product_id,current_quantity,updated_at) VALUES($1,$2,7,NOW())",
    [crypto.randomUUID(), sentinel],
  );
  const ids = new Map(
    seed.products.map((x) => [x.publicId, crypto.randomUUID()]),
  );
  for (const row of seed.products) {
    const pub = row.reviewNote ? "draft" : "published";
    await sql.query(
      `INSERT INTO commercial_products(id,public_id,sku,name,category,presentation,description,contents,usage,cautions,review_note,image,width,height,gallery,kind,publication,featured,sort_order,source_key,source_hash,source_rows,version,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,2,NOW())`,
      [
        ids.get(row.publicId),
        row.publicId,
        row.sku || null,
        row.name,
        row.category,
        row.presentation,
        row.description,
        row.contents,
        row.usage,
        row.cautions,
        row.reviewNote || null,
        row.image,
        row.width,
        row.height,
        JSON.stringify(row.gallery),
        row.kind,
        pub,
        row.featured,
        row.sortOrder,
        "capillaris-storefront-v1:" + row.publicId,
        digest(row),
        row.sourceRows,
      ],
    );
  }
  for (const row of seed.products)
    for (const c of row.components)
      await sql.query(
        "INSERT INTO commercial_kit_components VALUES($1,$2,$3)",
        [ids.get(row.publicId), ids.get(c.publicId), c.quantity],
      );
  editedId = ids.get("ref-216");
  await sql.query(
    "UPDATE commercial_products SET description='Synthetic later user edit preserved',gallery=jsonb_set(gallery,'{0,label}','\"Synthetic updated gallery label\"'),version=3 WHERE id=$1",
    [editedId],
  );
  beforeRows = await snapshot();
});
after(async () => {
  if (app) await app.close();
  await db.$disconnect();
  await sql.end();
});
test("migration failure rolls back atomically with all legacy and commercial data intact", async () => {
  await assert.rejects(() =>
    sql.query(migration.replace(/COMMIT;\s*$/, "SELECT 1/0; COMMIT;")),
  );
  await sql.query("ROLLBACK");
  assert.deepEqual(await snapshot(), beforeRows);
  assert.equal(
    (await sql.query("SELECT count(*)::int n FROM products")).rows[0].n,
    1,
  );
  assert.equal(
    (
      await sql.query(
        "SELECT column_name FROM information_schema.columns WHERE table_name='commercial_products' AND column_name='product_id'",
      )
    ).rowCount,
    0,
  );
});
test("migration creates 32 central identities from current rows, preserving later edits and the legacy sentinel", async () => {
  await sql.query(migration);
  assert.deepEqual(await snapshot(), beforeRows);
  assert.equal(await db.product.count(), 33);
  assert.equal(
    await db.commercialProduct.count({
      where: { productId: { not: undefined } },
    }),
    32,
  );
  assert.equal(await db.productKitComponent.count(), 46);
  assert.equal(
    (await sql.query("SELECT count(*)::int n FROM commercial_kit_components"))
      .rows[0].n,
    46,
  );
  assert.equal(
    (await db.stockBalance.findUnique({ where: { productId: sentinel } }))
      .currentQuantity,
    7,
  );
  assert.equal(await db.stockBalance.count(), 1);
  assert.equal(await db.stockMovement.count(), 0);
  const p = await products.findOne(editedId);
  assert.equal(p.name, seed.products[0].name);
  assert.equal(p.description, "Synthetic later user edit preserved");
  assert.equal(
    p.commercialListing.gallery[0].label,
    "Synthetic updated gallery label",
  );
  assert.equal(p.stockBalance, null);
});
test("migration rerun is idempotent and never restores old content or removed kit components", async () => {
  const kit = await db.product.findFirst({
    where: { kind: "kit" },
    include: productInclude,
  });
  const removed = kit.kitComponents[0];
  await db.productKitComponent.delete({
    where: {
      kitId_componentId: { kitId: kit.id, componentId: removed.componentId },
    },
  });
  await sql.query(migration);
  assert.equal(await db.product.count(), 33);
  assert.deepEqual(await snapshot(), beforeRows);
  assert.equal(await db.productKitComponent.count(), 45);
  await db.productKitComponent.create({
    data: {
      kitId: kit.id,
      componentId: removed.componentId,
      quantity: removed.quantity,
    },
  });
});
test("central product identity is required and unique, and the commercial projection cannot override the master", async () => {
  const row = await db.commercialProduct.findUnique({
    where: { publicId: "ref-216" },
  });
  await assert.rejects(() =>
    db.commercialProduct.update({
      where: { id: row.id },
      data: { name: "Divergent profile" },
    }),
  );
  await assert.rejects(() =>
    db.commercialProduct.update({
      where: { id: row.id },
      data: { productId: sentinel },
    }),
  );
  const { id, createdAt, updatedAt, ...copy } = row;
  await assert.rejects(() =>
    db.commercialProduct.create({
      data: {
        ...copy,
        publicId: "synthetic-duplicate",
        sourceKey: null,
        sku: null,
      },
    }),
  );
});
test("central save updates public content and stale concurrent saves cannot overwrite it", async () => {
  const p = await products.findOne(editedId),
    form = {
      ...input(p),
      description: "Synthetic central edit reflected publicly",
    };
  const result = await Promise.allSettled([
    products.update(p.id, form, actor),
    products.update(p.id, form, actor),
  ]);
  assert.equal(result.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(
    result.find((x) => x.status === "rejected").reason.getStatus(),
    409,
  );
  assert.equal(
    (await store.storefront()).products.find((x) => x.id === "ref-216")
      .description,
    form.description,
  );
});
test("central creation never initializes a balance and the single editor can add a commercial extension", async () => {
  const p = await products.create(
    { name: "Synthetic new bare product" },
    actor,
  );
  assert.equal(p.stockBalance, null);
  assert.equal(p.commercialListing, null);
  const source = await products.findOne(editedId);
  const form = input(source);
  form.name = "Synthetic new commercial product";
  form.sku = null;
  form.version = p.version;
  form.storefront.publicId = "synthetic-new-product";
  form.storefront.publication = "draft";
  await products.update(p.id, form, actor);
  assert.equal(
    (await products.findOne(p.id)).commercialListing.productId,
    p.id,
  );
  assert.equal(await db.stockBalance.count(), 1);
});
test('previous balances cannot be repurposed through the new profile or kit entry points',async()=>{
 const source=await products.findOne(editedId),legacy=await products.findOne(sentinel),form=input(source);form.version=legacy.version;form.storefront.publicId='synthetic-legacy-binding';await assert.rejects(()=>products.update(sentinel,form,actor),e=>e.getStatus()===400);
 const kit=await db.product.findFirst({where:{kind:'kit'}});await assert.rejects(()=>db.productKitComponent.create({data:{kitId:kit.id,componentId:sentinel,quantity:1}}));assert.equal((await db.stockBalance.findUnique({where:{productId:sentinel}})).currentQuantity,7);
});
test("virtual kits keep canonical Product components, reject invalid graphs and cannot own or initialize stock", async () => {
  const kit = await db.product.findFirst({
    where: { kind: "kit" },
    include: productInclude,
  });
  const form = input(kit);
  form.components[0].quantity = 2;
  await products.update(kit.id, form, actor);
  const publicKit = (await store.storefront()).products.find(
    (x) => x.id === kit.commercialListing.publicId,
  );
  assert(publicKit.components.some((x) => x.quantity === 2));
  assert(publicKit.contents.some((x) => x.startsWith("2 × ")));
  await assert.rejects(() =>
    db.stockBalance.create({ data: { productId: kit.id, currentQuantity: 0 } }),
  );
  await assert.rejects(() =>
    db.stockMovement.create({
      data: {
        productId: kit.id,
        movementType: "entrada",
        reason: "compra",
        quantity: 1,
      },
    }),
  );
  await assert.rejects(() =>
    db.stockBalance.create({
      data: { productId: editedId, currentQuantity: 0 },
    }),
  );
  await assert.rejects(() =>
    db.productKitComponent.create({
      data: { kitId: kit.id, componentId: kit.id, quantity: 1 },
    }),
  );
  const other = await db.product.findFirst({
    where: { kind: "kit", id: { not: kit.id } },
  });
  await assert.rejects(() =>
    db.productKitComponent.create({
      data: { kitId: kit.id, componentId: other.id, quantity: 1 },
    }),
  );
  assert.equal(
    (await db.stockBalance.findUnique({ where: { productId: sentinel } }))
      .currentQuantity,
    7,
  );
});
test("unpublished or inactive components hide dependent kits and public data contains no internal identifiers or prices", async () => {
  const p = await products.findOne(editedId),
    form = input(p);
  form.storefront.publication = "draft";
  await products.update(p.id, form, actor);
  let data = await store.storefront();
  assert(!data.products.some((x) => x.id === "ref-216"));
  const kits = await db.productKitComponent.findMany({
    where: { componentId: p.id },
    include: { kit: { include: { commercialListing: true } } },
  });
  for (const k of kits)
    assert(
      !data.products.some((x) => x.id === k.kit.commercialListing.publicId),
    );
  form.version = (await products.findOne(p.id)).version;
  form.storefront.publication = "published";
  await products.update(p.id, form, actor);
  await products.update(
    p.id,
    { isActive: false, version: (await products.findOne(p.id)).version },
    actor,
  );
  assert(!(await store.storefront()).products.some((x) => x.id === "ref-216"));
  await products.update(
    p.id,
    { isActive: true, version: (await products.findOne(p.id)).version },
    actor,
  );
  data = await store.storefront();
  for (const forbidden of [
    "productId",
    "sourceKey",
    "createdBy",
    "stockBalance",
    "unitPrice",
    "patientId",
    "currentQuantity",
  ])
    assert(!JSON.stringify(data).includes('"' + forbidden + '"'));
  assert(
    data.products.every(
      (x) =>
        ["pending", "confirmed"].includes(x.price.status) &&
        ["uninitialized", "available", "out_of_stock"].includes(
          x.availability.status,
        ),
    ),
  );
  // Fresh fixture remains pending/uninitialized until prices/stock are confirmed.
  assert(
    data.products.every(
      (x) =>
        x.price.status === "pending" &&
        x.availability.status === "uninitialized",
    ),
  );
});
test("real Nest JWT and role guards isolate central writes and retire the old editing endpoint", async () => {
  app = await NestFactory.create(FixtureModule, { logger: false });
  app.setGlobalPrefix("api/v1");
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.listen(0, "127.0.0.1");
  origin = await app.getUrl();
  assert.equal((await request("/products")).status, 401);
  for (const who of ["doctor", "nurse", "treatment", "mixed"])
    assert.equal(
      (await request("/products", "POST", { name: "Forbidden" }, who)).status,
      403,
    );
  assert.equal(
    (await request("/products", "GET", undefined, "inventory")).status,
    200,
  );
  assert.equal(
    (await request("/products/components/options", "GET", undefined, "admin"))
      .status,
    200,
  );
  const old = { ...seed.products[0] };
  delete old.sourceRows;
  assert.equal(
    (await request("/commercial-catalog/ref-216", "PUT", old, "admin")).status,
    410,
  );
  const p = await products.findOne(editedId);
  assert.equal(
    (
      await request(
        "/products/" + p.id,
        "PUT",
        { ...input(p), patientId: "private" },
        "admin",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        "/products/" + p.id,
        "PUT",
        {
          ...input(p),
          storefront: { ...input(p).storefront, priceState: "confirmed" },
        },
        "admin",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        "/products",
        "POST",
        { name: "Synthetic API created" },
        "admin",
      )
    ).status,
    201,
  );
  const current=await products.findOne(editedId);const changed=await request('/products/'+current.id,'PUT',{...input(current),description:'Synthetic successful HTTP master edit'},'inventory');assert.equal(changed.status,200);assert.equal((await request('/storefront/catalog')).body.products.find(x=>x.id==='ref-216').description,'Synthetic successful HTTP master edit');
 const create=input(await products.findOne(editedId));delete create.version;create.name='Synthetic HTTP commercial creation';create.sku=null;create.storefront.publicId='synthetic-http-creation';create.storefront.publication='draft';const created=await request('/products','POST',create,'admin');assert.equal(created.status,201);assert.equal(created.body.stockBalance,null);assert.equal(created.body.commercialListing.productId,created.body.id);
 assert.equal((await request("/storefront/catalog")).status, 200);
});
