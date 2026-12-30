const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require('reflect-metadata');
require('ts-node').register({
  project: path.resolve(__dirname, '../../apps/api/tsconfig.json'),
  transpileOnly: true,
});

const { plainToInstance } = require('class-transformer');
const { validateSync } = require('class-validator');
const {
  CreateCheckoutSessionDto,
  AdminStripeRefundDto,
} = require('../../apps/api/src/modules/store/dto/storefront-checkout.dto');
const {
  computeDispatchDate,
} = require('../../apps/api/src/modules/store/store-dispatch.util');
const {
  splitFullName,
  generateOrderNumber,
} = require('../../apps/api/src/modules/store/storefront-checkout.service');
const {
  StorefrontController,
} = require('../../apps/api/src/modules/store/storefront.controller');
const {
  StripeWebhookController,
} = require('../../apps/api/src/modules/store/stripe-webhook.controller');
const {
  IS_PUBLIC_KEY,
} = require('../../apps/api/src/common/decorators/public.decorator');
const { Reflector } = require('@nestjs/core');

function hermosilloInstant(y, m, d, hour) {
  return new Date(Date.UTC(y, m - 1, d, hour + 7, 0, 0));
}

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

function validCheckout(overrides = {}) {
  return {
    customer: {
      fullName: 'Ana Pérez',
      email: 'ana@example.com',
      phone: '6621234567',
      ...overrides.customer,
    },
    shipping: {
      zone: 'hermosillo_local',
      addressLine1: 'Calle 1',
      city: 'Hermosillo',
      state: 'Sonora',
      postalCode: '83000',
      ...overrides.shipping,
    },
    items: overrides.items || [{ productId: 'ref-216', quantity: 1 }],
    warningsAccepted: overrides.warningsAccepted ?? false,
    requiresInvoice: overrides.requiresInvoice,
    successUrl: 'https://www.capillaris.com.mx/tienda/exito?session_id={CHECKOUT_SESSION_ID}',
    cancelUrl: 'https://www.capillaris.com.mx/tienda/carrito',
    ...overrides.root,
  };
}

test('checkout DTO requires email, phone, items, urls', () => {
  const bad = plainToInstance(CreateCheckoutSessionDto, {
    customer: { fullName: 'X' },
    shipping: { zone: 'hermosillo_local' },
    items: [],
    warningsAccepted: false,
    successUrl: 'not-a-url',
    cancelUrl: 'also-bad',
  });
  const errors = validateSync(bad, { whitelist: true });
  assert.ok(errors.length > 0);

  const good = plainToInstance(CreateCheckoutSessionDto, validCheckout());
  const ok = validateSync(good, { whitelist: true });
  assert.equal(ok.length, 0);
});

test('checkout DTO rejects invalid shipping zone', () => {
  const dto = plainToInstance(
    CreateCheckoutSessionDto,
    validCheckout({ shipping: { zone: 'usa' } }),
  );
  // merge leaves zone as usa but nested validation needs full shipping
  dto.shipping = plainToInstance(
    require('../../apps/api/src/modules/store/dto/storefront-checkout.dto')
      .StorefrontCheckoutShippingDto,
    {
      zone: 'usa',
      addressLine1: 'x',
      city: 'x',
      state: 'x',
      postalCode: '1',
    },
  );
  const errors = validateSync(dto, { whitelist: true });
  assert.ok(errors.some((e) => e.property === 'shipping'));
});

test('admin refund DTO accepts restockSealed + amountMxn', () => {
  const dto = plainToInstance(AdminStripeRefundDto, {
    restockSealed: true,
    amountMxn: 100,
    notes: 'sellado',
  });
  assert.equal(validateSync(dto).length, 0);
});

test('dispatch date honors holidays list', () => {
  // Monday before cutoff → same day unless holiday
  const monday = hermosilloInstant(2026, 12, 28, 10);
  assert.equal(ymd(computeDispatchDate(monday, 13, [])), '2026-12-28');
  assert.equal(
    ymd(computeDispatchDate(monday, 13, ['2026-12-28'])),
    '2026-12-29',
  );
});

test('splitFullName and order number helpers', () => {
  assert.deepEqual(splitFullName('Ana María Pérez'), {
    nombre: 'Ana',
    apellido: 'María Pérez',
  });
  const n = generateOrderNumber(new Date('2026-12-28T18:00:00Z'));
  assert.match(n, /^CAP-20261228-[0-9A-F]{6}$/);
});

test('storefront + webhook controllers are @Public', () => {
  const reflector = new Reflector();
  assert.equal(
    reflector.get(IS_PUBLIC_KEY, StorefrontController.prototype.getSettings),
    true,
  );
  assert.equal(
    reflector.get(
      IS_PUBLIC_KEY,
      StorefrontController.prototype.createCheckoutSession,
    ),
    true,
  );
  assert.equal(
    reflector.get(
      IS_PUBLIC_KEY,
      StripeWebhookController.prototype.handleStripe,
    ),
    true,
  );
});

test('checkout validation: warnings required when product needs ack', async () => {
  const { StorefrontCheckoutService } = require('../../apps/api/src/modules/store/storefront-checkout.service');

  const listing = {
    id: 'c1',
    publicId: 'ref-warn',
    productId: 'p1',
    name: 'Producto con advertencia',
    presentation: '30 ml',
    publication: 'published',
    priceState: 'confirmed',
    inventoryState: 'initialized',
    requiresWarningAck: true,
    product: {
      id: 'p1',
      kind: 'product',
      isActive: true,
      unitPrice: 100,
      kitComponents: [],
      stockBalance: { currentQuantity: 5 },
    },
  };

  const prisma = {
    storeSettings: {
      findUnique: async () => ({
        id: 1,
        shippingFeeLocalMxn: 80,
        shippingFeeNationalMxn: 199,
        cutoffHour: 13,
        timezone: 'America/Hermosillo',
        billingEmail: 'billing@example.com',
        returnsContact: null,
        privacyPolicyUrl: null,
        holidays: [],
      }),
      create: async (args) => args.data,
    },
    commercialProduct: {
      findMany: async () => [listing],
    },
    product: {
      findMany: async () => [
        {
          ...listing.product,
          commercialListing: listing,
          kitComponents: [],
        },
      ],
    },
    storeCheckoutDraft: { create: async () => ({}) },
  };

  const inventory = {
    committedByProductIds: async () => new Map([['p1', 0]]),
    availabilityForProduct: async () => ({ status: 'available', quantity: 5 }),
  };

  const stripe = {
    isConfigured: () => true,
    createCheckoutSession: async () => ({
      id: 'cs_test_1',
      url: 'https://checkout.stripe.test/pay/cs_test_1',
    }),
  };

  const config = { get: () => undefined };
  const service = new StorefrontCheckoutService(
    prisma,
    inventory,
    stripe,
    config,
  );

  await assert.rejects(
    () =>
      service.createCheckoutSession(
        plainToInstance(
          CreateCheckoutSessionDto,
          validCheckout({
            items: [{ productId: 'ref-warn', quantity: 1 }],
            warningsAccepted: false,
          }),
        ),
      ),
    (err) =>
      /advertencias sanitarias/i.test(err.message) && err.status === 400,
  );
});

test('checkout rejects uninitialized inventory unless override', async () => {
  const { StorefrontCheckoutService } = require('../../apps/api/src/modules/store/storefront-checkout.service');
  const { ConflictException } = require('@nestjs/common');

  const listing = {
    id: 'c1',
    publicId: 'ref-216',
    productId: 'p1',
    name: 'Shampoo Climbazole',
    presentation: '250 ml',
    publication: 'published',
    priceState: 'confirmed',
    inventoryState: 'uninitialized',
    requiresWarningAck: false,
    product: {
      id: 'p1',
      kind: 'product',
      isActive: true,
      unitPrice: 500,
      kitComponents: [],
      stockBalance: null,
    },
  };

  const prisma = {
    storeSettings: {
      findUnique: async () => ({
        id: 1,
        shippingFeeLocalMxn: null,
        shippingFeeNationalMxn: null,
        cutoffHour: 13,
        timezone: 'America/Hermosillo',
        billingEmail: null,
        returnsContact: null,
        privacyPolicyUrl: null,
        holidays: [],
      }),
      create: async (a) => a.data,
    },
    commercialProduct: { findMany: async () => [listing] },
    product: {
      findMany: async () => [
        {
          ...listing.product,
          commercialListing: listing,
          kitComponents: [],
        },
      ],
    },
  };
  const inventory = {
    committedByProductIds: async () => new Map(),
    availabilityForProduct: async () => ({ status: 'uninitialized' }),
  };
  const stripe = { isConfigured: () => true, createCheckoutSession: async () => ({}) };
  const config = { get: () => undefined };
  const service = new StorefrontCheckoutService(prisma, inventory, stripe, config);

  await assert.rejects(
    () =>
      service.createCheckoutSession(
        plainToInstance(CreateCheckoutSessionDto, validCheckout()),
      ),
    (err) => err instanceof ConflictException,
  );
});

test('webhook idempotency: duplicate event returns without second order', async () => {
  const { StripeWebhookService } = require('../../apps/api/src/modules/store/stripe-webhook.service');
  const { Prisma } = require('@prisma/client');

  let createCalls = 0;
  const prisma = {
    stripeWebhookEvent: {
      create: async () => {
        createCalls++;
        if (createCalls > 1) {
          const err = new Prisma.PrismaClientKnownRequestError('dup', {
            code: 'P2002',
            clientVersion: 'test',
          });
          throw err;
        }
        return { id: 'evt_row' };
      },
      update: async () => ({}),
    },
    storeCheckoutDraft: {
      findUnique: async () => null,
    },
  };
  const inventory = {};
  const stripe = {
    constructEvent: () => ({
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_1', payment_status: 'paid' } },
    }),
  };

  const service = new StripeWebhookService(prisma, inventory, stripe);
  const first = await service.handleRawEvent(Buffer.from('{}'), 'sig');
  assert.equal(first.received, true);

  const second = await service.handleRawEvent(Buffer.from('{}'), 'sig');
  assert.deepEqual(second, { received: true, duplicate: true });
  assert.equal(createCalls, 2);
});

test('expired checkout marks draft only — no order path invoked', async () => {
  const { StripeWebhookService } = require('../../apps/api/src/modules/store/stripe-webhook.service');

  let orderCreates = 0;
  let draftUpdates = 0;
  const prisma = {
    stripeWebhookEvent: {
      create: async () => ({}),
      update: async () => ({}),
    },
    storeCheckoutDraft: {
      updateMany: async () => {
        draftUpdates++;
        return { count: 1 };
      },
    },
    storeOrder: {
      create: async () => {
        orderCreates++;
      },
    },
  };
  const stripe = {
    constructEvent: () => ({
      id: 'evt_exp',
      type: 'checkout.session.expired',
      data: { object: { id: 'cs_exp', object: 'checkout.session' } },
    }),
  };
  const service = new StripeWebhookService(prisma, {}, stripe);
  await service.handleRawEvent(Buffer.from('{}'), 'sig');
  assert.equal(draftUpdates, 1);
  assert.equal(orderCreates, 0);
});

test('stock race triggers auto-refund and reembolsado order', async () => {
  const { StripeWebhookService } = require('../../apps/api/src/modules/store/stripe-webhook.service');
  const { BadRequestException } = require('@nestjs/common');

  const draft = {
    id: 'd1',
    stripeSessionId: 'cs_race',
    status: 'pending',
    customerSnapshot: {
      fullName: 'Ana Pérez',
      email: 'ana@example.com',
      phone: '6621234567',
    },
    shippingSnapshot: {
      shippingType: 'local',
      addressLine1: 'Calle 1',
      city: 'Hermosillo',
      state: 'Sonora',
      postalCode: '83000',
    },
    itemsSnapshot: [
      {
        productId: 'p1',
        publicId: 'ref-216',
        name: 'Shampoo Climbazole',
        presentation: '250 ml',
        quantity: 1,
        unitPrice: 500,
        lineTotal: 500,
        kind: 'product',
        kitComponents: [],
      },
    ],
    subtotalMxn: 500,
    shippingMxn: 0,
    totalMxn: 500,
    requiresInvoice: false,
    warningsAcceptedAt: null,
    stripePaymentIntentId: 'pi_1',
  };

  let refundCalls = 0;
  let finalStatus = null;
  let commitments = 0;

  const prisma = {
    stripeWebhookEvent: {
      create: async () => ({}),
      update: async () => ({}),
    },
    storeCheckoutDraft: {
      findUnique: async () => draft,
      update: async ({ data }) => {
        Object.assign(draft, data);
        return draft;
      },
    },
    storeOrder: {
      findUnique: async () => null,
      findFirst: async () => null,
      create: async ({ data }) => {
        finalStatus = data.status;
        return { id: 'ord_1', orderNumber: data.orderNumber, notes: data.notes };
      },
      update: async ({ data }) => ({ id: 'ord_1', ...data }),
    },
    storeSettings: {
      findUnique: async () => ({ cutoffHour: 13, holidays: [] }),
    },
    storeCustomer: {
      upsert: async ({ create }) => ({ id: 'cust_1', ...create }),
    },
    patient: { findFirst: async () => null },
    $transaction: async (fn) => {
      // First attempt: commit fails. Second (OOS path): succeed create.
      const tx = {
        storeCustomer: {
          upsert: async ({ create }) => ({ id: 'cust_1', ...create }),
        },
        patient: { findFirst: async () => null },
        storeOrder: {
          findUnique: async () => null,
          create: async ({ data }) => {
            if (commitments === 0 && data.status === 'por_surtir') {
              // simulate commit throwing after create — webhook catches outer
              return { id: 'ord_tmp', orderNumber: data.orderNumber, notes: data.notes, status: data.status };
            }
            finalStatus = data.status;
            return { id: 'ord_1', orderNumber: data.orderNumber, notes: data.notes, status: data.status };
          },
        },
        storeCheckoutDraft: {
          update: async () => ({}),
        },
      };
      return fn(tx);
    },
  };

  const inventory = {
    commitForOrder: async () => {
      commitments++;
      throw new BadRequestException('Existencias insuficientes para comprometer el pedido');
    },
    releaseCommitments: async () => {},
  };

  const stripe = {
    constructEvent: () => ({
      id: 'evt_race',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_race',
          payment_status: 'paid',
          payment_intent: 'pi_1',
        },
      },
    }),
    createRefund: async (params) => {
      refundCalls++;
      assert.ok(params.idempotencyKey);
      assert.match(params.idempotencyKey, /^refund_.*_oos_full$/);
      return { id: 're_1' };
    },
  };

  const service = new StripeWebhookService(prisma, inventory, stripe);
  await service.handleRawEvent(Buffer.from('{}'), 'sig');

  assert.equal(finalStatus, 'reembolsado');
  assert.equal(refundCalls, 1);
  assert.equal(draft.status, 'refunded_oos');
});

test('StripeService.getStripe constructs a real Stripe client (no constructor mock)', () => {
  const { StripeService } = require('../../apps/api/src/modules/store/stripe.service');

  const config = {
    get: (key) =>
      key === 'STRIPE_SECRET_KEY' ? 'sk_test_dummy_constructor_check_0001' : undefined,
  };
  const service = new StripeService(config);

  // Must construct without TypeError: … is not a constructor (CJS default-import bug).
  const client = service.getStripe();

  assert.equal(typeof client, 'object');
  assert.equal(client.constructor?.name, 'Stripe');
  assert.equal(typeof client.checkout.sessions.create, 'function');
  assert.equal(typeof client.refunds.create, 'function');
  assert.equal(typeof client.webhooks.constructEvent, 'function');
  assert.equal(service.mode(), 'test');
  assert.equal(service.getStripe(), client);
});

test('refund restockSealed flag maps to inventory sealedReturn', async () => {
  const { StoreService } = require('../../apps/api/src/modules/store/store.service');

  let sealedSeen = null;
  const prisma = {
    storeOrder: {
      findUnique: async () => ({
        id: 'o1',
        status: 'enviado',
        stripePaymentIntentId: 'pi_1',
        stripeRefundId: null,
        total: 500,
        notes: null,
      }),
      update: async ({ data }) => ({
        id: 'o1',
        customer: null,
        lines: [],
        shippingFee: 0,
        subtotal: 500,
        total: 500,
        ...data,
      }),
    },
    $transaction: async (fn) =>
      fn({
        $queryRaw: async () => [],
        storeOrder: {
          findUnique: async () => ({
            id: 'o1',
            status: 'enviado',
            notes: null,
            refundedAt: null,
          }),
          update: async ({ data }) => ({
            id: 'o1',
            customer: null,
            lines: [],
            shippingFee: 0,
            subtotal: 500,
            total: 500,
            ...data,
          }),
        },
      }),
    $queryRaw: async () => [],
  };
  const inventory = {
    releaseCommitments: async (_tx, _id, opts) => {
      sealedSeen = opts.sealedReturn;
    },
  };
  let refundIdempotency = null;
  const stripe = {
    isConfigured: () => true,
    createRefund: async (params) => {
      refundIdempotency = params.idempotencyKey;
      return { id: 're_admin' };
    },
  };
  const service = new StoreService(prisma, inventory, stripe);
  await service.refundOrder('o1', { restockSealed: true, notes: 'sellado' }, 'u1');
  assert.equal(sealedSeen, true);
  assert.equal(refundIdempotency, 'refund_o1_sealed_full');
});

test('ShipStoreOrderDto allows empty tracking (validated in service by shipping type)', () => {
  const {
    ShipStoreOrderDto,
  } = require('../../apps/api/src/modules/store/dto/store.dto');
  const empty = plainToInstance(ShipStoreOrderDto, {});
  assert.equal(validateSync(empty).length, 0);
  const withTracking = plainToInstance(ShipStoreOrderDto, {
    trackingNumber: 'GUIDE-123',
  });
  assert.equal(validateSync(withTracking).length, 0);
});

test('shipOrder requires tracking for national but not local', async () => {
  const { StoreService } = require('../../apps/api/src/modules/store/store.service');
  const { BadRequestException } = require('@nestjs/common');

  function makePrisma(shippingType) {
    return {
      storeCheckoutDraft: { findMany: async () => [] },
      $transaction: async (fn) =>
        fn({
          $queryRaw: async () => [],
          storeOrder: {
            findUnique: async () => ({
              id: 'o1',
              status: 'por_surtir',
              shippingType,
            }),
            update: async ({ data }) => ({
              id: 'o1',
              customer: null,
              lines: [],
              shippingFee: 0,
              subtotal: 100,
              total: 100,
              shippingType,
              ...data,
            }),
          },
        }),
    };
  }
  const inventory = { fulfillCommitments: async () => {} };
  const stripe = { isConfigured: () => false };

  const national = new StoreService(makePrisma('national'), inventory, stripe);
  await assert.rejects(
    () => national.shipOrder('o1', {}, 'u1'),
    (err) => err instanceof BadRequestException,
  );

  const local = new StoreService(makePrisma('local'), inventory, stripe);
  const shipped = await local.shipOrder('o1', {}, 'u1');
  assert.equal(shipped.status, 'enviado');
  assert.equal(shipped.trackingNumber, null);
});

test('refundOrder fails when payment intent exists but Stripe is not configured', async () => {
  const { StoreService } = require('../../apps/api/src/modules/store/store.service');
  const { BadRequestException } = require('@nestjs/common');

  const prisma = {
    storeOrder: {
      findUnique: async () => ({
        id: 'o1',
        status: 'por_surtir',
        stripePaymentIntentId: 'pi_missing_stripe',
        stripeRefundId: null,
        total: 200,
        notes: null,
      }),
    },
    $transaction: async () => {
      throw new Error('should not mark refunded locally');
    },
  };
  const inventory = { releaseCommitments: async () => {} };
  const stripe = { isConfigured: () => false };
  const service = new StoreService(prisma, inventory, stripe);

  await assert.rejects(
    () => service.refundOrder('o1', { restockSealed: false }, 'u1'),
    (err) =>
      err instanceof BadRequestException &&
      /STRIPE_SECRET_KEY/i.test(err.message),
  );
});

test('listOrders exposes shippingAddress from customer + checkout draft', async () => {
  const { StoreService } = require('../../apps/api/src/modules/store/store.service');

  const prisma = {
    storeOrder: {
      findMany: async () => [
        {
          id: 'o1',
          shippingFee: 80,
          subtotal: 420,
          total: 500,
          notes: 'timbre rojo',
          customer: {
            nombre: 'Ana',
            apellido: 'Pérez',
            email: 'ana@example.com',
            phone: '6621234567',
            addressLine1: 'Calle Vieja',
            addressLine2: null,
            city: 'Hermosillo',
            state: 'Sonora',
            postalCode: '83000',
            country: 'Mexico',
          },
          lines: [],
        },
      ],
      count: async () => 1,
    },
    storeCheckoutDraft: {
      findMany: async () => [
        {
          storeOrderId: 'o1',
          shippingSnapshot: {
            addressLine1: 'Calle Nueva 10',
            addressLine2: 'Int 2',
            neighborhood: 'Centro',
            city: 'Hermosillo',
            state: 'Sonora',
            postalCode: '83000',
            notes: 'dejar con el portero',
          },
        },
      ],
    },
  };
  const service = new StoreService(prisma, {}, { isConfigured: () => false });
  const result = await service.listOrders(1, 20);
  assert.equal(result.data.length, 1);
  assert.deepEqual(result.data[0].shippingAddress, {
    nombre: 'Ana',
    apellido: 'Pérez',
    phone: '6621234567',
    email: 'ana@example.com',
    addressLine1: 'Calle Nueva 10',
    addressLine2: 'Int 2',
    neighborhood: 'Centro',
    city: 'Hermosillo',
    state: 'Sonora',
    postalCode: '83000',
    country: 'Mexico',
    references: 'dejar con el portero',
  });
});

test('UpdateStoreSettingsDto validates holidays YYYY-MM-DD and https privacy URL', () => {
  const {
    UpdateStoreSettingsDto,
  } = require('../../apps/api/src/modules/store/dto/store.dto');

  const bad = plainToInstance(UpdateStoreSettingsDto, {
    holidays: ['25/12/2026', '2026-13-40'],
    privacyPolicyUrl: 'http://insecure.example/privacy',
  });
  const badErrors = validateSync(bad, { whitelist: true });
  assert.ok(badErrors.some((e) => e.property === 'holidays'));
  assert.ok(badErrors.some((e) => e.property === 'privacyPolicyUrl'));

  const good = plainToInstance(UpdateStoreSettingsDto, {
    holidays: ['2026-12-25', '2027-01-01'],
    privacyPolicyUrl: 'https://www.capillaris.com.mx/aviso',
  });
  assert.equal(validateSync(good, { whitelist: true }).length, 0);

  const clearUrl = plainToInstance(UpdateStoreSettingsDto, {
    privacyPolicyUrl: null,
    holidays: [],
  });
  assert.equal(validateSync(clearUrl, { whitelist: true }).length, 0);
});

test('StripeService.createRefund forwards idempotency key', async () => {
  const { StripeService } = require('../../apps/api/src/modules/store/stripe.service');

  let seenRequestOptions = null;
  const config = {
    get: (key) =>
      key === 'STRIPE_SECRET_KEY' ? 'sk_test_dummy_refund_idem_0001' : undefined,
  };
  const service = new StripeService(config);
  const client = service.getStripe();
  const original = client.refunds.create.bind(client.refunds);
  client.refunds.create = async (params, options) => {
    seenRequestOptions = options;
    return { id: 're_test', ...params };
  };

  try {
    await service.createRefund({
      paymentIntentId: 'pi_1',
      amountCents: 15000,
      idempotencyKey: 'refund_o1_release_15000',
      metadata: { storeOrderId: 'o1' },
    });
  } finally {
    client.refunds.create = original;
  }

  assert.deepEqual(seenRequestOptions, {
    idempotencyKey: 'refund_o1_release_15000',
  });
});
