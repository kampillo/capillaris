import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { StoreInventoryService } from './store-inventory.service';
import { StripeService } from './stripe.service';
import { computeDispatchDate } from './store-dispatch.util';
import { CreateCheckoutSessionDto } from './dto/storefront-checkout.dto';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ResolvedLine = {
  productId: string;
  publicId: string;
  name: string;
  presentation: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  kind: string;
  requiresWarningAck: boolean;
  inventoryState: string;
  kitComponents: { componentId: string; quantity: number }[];
};

@Injectable()
export class StorefrontCheckoutService {
  private readonly logger = new Logger(StorefrontCheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: StoreInventoryService,
    private readonly stripe: StripeService,
    private readonly config: ConfigService,
  ) {}

  async getPublicSettings() {
    const row =
      (await this.prisma.storeSettings.findUnique({ where: { id: 1 } })) ??
      (await this.prisma.storeSettings.create({ data: { id: 1 } }));

    const holidays = Array.isArray(row.holidays)
      ? (row.holidays as string[])
      : [];

    return {
      localShippingMxn:
        row.shippingFeeLocalMxn == null
          ? null
          : Number(row.shippingFeeLocalMxn),
      nationalShippingMxn:
        row.shippingFeeNationalMxn == null
          ? null
          : Number(row.shippingFeeNationalMxn),
      cutoffHourHermosillo: row.cutoffHour,
      cutoffTimezone: row.timezone,
      billingEmail: row.billingEmail,
      returnsContact: row.returnsContact,
      privacyPolicyUrl: row.privacyPolicyUrl,
      holidays,
      stripeCheckoutEnabled: this.stripe.isConfigured(),
    };
  }

  async createCheckoutSession(dto: CreateCheckoutSessionDto) {
    if (!this.stripe.isConfigured()) {
      throw new ServiceUnavailableException(
        'Checkout no disponible: STRIPE_SECRET_KEY no configurada',
      );
    }
    if (!dto.customer?.email?.trim() || !dto.customer?.phone?.trim()) {
      throw new BadRequestException('Email y teléfono son obligatorios');
    }
    if (!dto.customer.fullName?.trim()) {
      throw new BadRequestException('Nombre completo es obligatorio');
    }

    const settings = await this.getPublicSettings();
    const lines = await this.resolveAndValidateLines(dto);

    const needsWarning = lines.some((l) => l.requiresWarningAck);
    if (needsWarning && dto.warningsAccepted !== true) {
      throw new BadRequestException(
        'Debes aceptar las advertencias sanitarias para continuar',
      );
    }

    await this.assertInventoryAvailable(lines);

    const shippingType =
      dto.shipping.zone === 'hermosillo_local' ? 'local' : 'national';
    const configuredShipping =
      shippingType === 'local'
        ? settings.localShippingMxn
        : settings.nationalShippingMxn;
    const shippingMxn = configuredShipping == null ? 0 : configuredShipping;
    const shippingLabel =
      configuredShipping == null
        ? 'Envío (tarifa por confirmar)'
        : shippingType === 'local'
          ? 'Envío local Hermosillo'
          : 'Envío nacional México';

    const subtotalMxn = lines.reduce((s, l) => s + l.lineTotal, 0);
    const totalMxn = subtotalMxn + shippingMxn;
    const estimatedShipDate = computeDispatchDate(
      new Date(),
      settings.cutoffHourHermosillo,
      settings.holidays,
    );

    const { nombre, apellido } = splitFullName(dto.customer.fullName);
    const customerSnapshot = {
      fullName: dto.customer.fullName.trim(),
      nombre,
      apellido,
      email: dto.customer.email.trim(),
      phone: dto.customer.phone.trim(),
    };
    const shippingSnapshot = {
      zone: dto.shipping.zone,
      shippingType,
      addressLine1: dto.shipping.addressLine1.trim(),
      addressLine2: dto.shipping.addressLine2?.trim() || null,
      neighborhood: dto.shipping.neighborhood?.trim() || null,
      city: dto.shipping.city.trim(),
      state: dto.shipping.state.trim(),
      postalCode: dto.shipping.postalCode.trim(),
      notes: dto.shipping.notes?.trim() || null,
    };
    const itemsSnapshot = lines.map((l) => ({
      productId: l.productId,
      publicId: l.publicId,
      name: l.name,
      presentation: l.presentation,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
      kind: l.kind,
      kitComponents: l.kitComponents,
    }));

    const warningsAcceptedAt =
      dto.warningsAccepted === true ? new Date() : null;

    const draftIdempotency = createHash('sha256')
      .update(
        JSON.stringify({
          email: customerSnapshot.email,
          phone: customerSnapshot.phone,
          items: itemsSnapshot,
          shipping: shippingSnapshot,
          totalMxn,
          tsBucket: Math.floor(Date.now() / 60_000),
        }),
      )
      .digest('hex')
      .slice(0, 48);

    const stripeLineItems = [
      ...lines.map((l) => ({
        quantity: l.quantity,
        price_data: {
          currency: 'mxn' as const,
          unit_amount: Math.round(l.unitPrice * 100),
          product_data: {
            name: l.name,
            ...(l.presentation
              ? { description: l.presentation }
              : {}),
          },
        },
      })),
      {
        quantity: 1,
        price_data: {
          currency: 'mxn' as const,
          unit_amount: Math.round(shippingMxn * 100),
          product_data: { name: shippingLabel },
        },
      },
    ];

    const session = await this.stripe.createCheckoutSession({
      lineItems: stripeLineItems,
      successUrl: dto.successUrl,
      cancelUrl: dto.cancelUrl,
      customerEmail: customerSnapshot.email,
      metadata: {
        shippingType,
        requiresInvoice: dto.requiresInvoice ? 'true' : 'false',
      },
      idempotencyKey: `checkout_${draftIdempotency}`,
    });

    if (!session.id || !session.url) {
      throw new ServiceUnavailableException(
        'Stripe no devolvió una sesión de checkout válida',
      );
    }

    await this.prisma.storeCheckoutDraft.create({
      data: {
        stripeSessionId: session.id,
        status: 'pending',
        customerSnapshot,
        shippingSnapshot,
        itemsSnapshot,
        subtotalMxn,
        shippingMxn,
        totalMxn,
        currency: 'MXN',
        estimatedShipDate,
        requiresInvoice: dto.requiresInvoice === true,
        warningsAcceptedAt,
        stripePaymentIntentId:
          typeof session.payment_intent === 'string'
            ? session.payment_intent
            : session.payment_intent?.id ?? null,
      },
    });

    return {
      sessionId: session.id,
      checkoutUrl: session.url,
      currency: 'MXN' as const,
      subtotalMxn,
      shippingMxn,
      totalMxn,
      estimatedShipDate: estimatedShipDate.toISOString().slice(0, 10),
    };
  }

  async getCheckoutSession(sessionId: string) {
    if (!sessionId?.trim()) throw new NotFoundException('Sesión no encontrada');

    const draft = await this.prisma.storeCheckoutDraft.findUnique({
      where: { stripeSessionId: sessionId },
    });
    if (!draft) throw new NotFoundException('Sesión no encontrada');

    const settings = await this.getPublicSettings();
    const order = draft.storeOrderId
      ? await this.prisma.storeOrder.findUnique({
          where: { id: draft.storeOrderId },
          select: {
            orderNumber: true,
            total: true,
            dispatchDate: true,
            invoiceRequested: true,
            status: true,
          },
        })
      : null;

    if (draft.status === 'completed' || order) {
      return {
        status: 'paid' as const,
        orderNumber: order?.orderNumber ?? null,
        totalMxn: order ? Number(order.total) : Number(draft.totalMxn),
        currency: 'MXN' as const,
        estimatedShipDate: (
          order?.dispatchDate ?? draft.estimatedShipDate
        )
          .toISOString()
          .slice(0, 10),
        requiresInvoice: order?.invoiceRequested ?? draft.requiresInvoice,
        billingEmail: settings.billingEmail,
      };
    }

    if (draft.status === 'expired' || draft.status === 'failed') {
      return {
        status: 'expired' as const,
        currency: 'MXN' as const,
        totalMxn: Number(draft.totalMxn),
        estimatedShipDate: draft.estimatedShipDate.toISOString().slice(0, 10),
        requiresInvoice: draft.requiresInvoice,
        billingEmail: settings.billingEmail,
      };
    }

    return {
      status: 'pending' as const,
      currency: 'MXN' as const,
      totalMxn: Number(draft.totalMxn),
      estimatedShipDate: draft.estimatedShipDate.toISOString().slice(0, 10),
      requiresInvoice: draft.requiresInvoice,
      billingEmail: settings.billingEmail,
    };
  }

  private async resolveAndValidateLines(
    dto: CreateCheckoutSessionDto,
  ): Promise<ResolvedLine[]> {
    const ids = dto.items.map((i) => i.productId.trim());
    const uuidIds = ids.filter((id) => UUID_RE.test(id));
    const publicIds = ids.filter((id) => !UUID_RE.test(id));

    const listings = await this.prisma.commercialProduct.findMany({
      where: {
        OR: [
          ...(uuidIds.length
            ? [{ productId: { in: uuidIds } }, { id: { in: uuidIds } }]
            : []),
          ...(publicIds.length ? [{ publicId: { in: publicIds } }] : []),
        ],
        publication: 'published',
        product: { isActive: true },
      },
      include: {
        product: {
          include: {
            kitComponents: true,
            stockBalance: true,
          },
        },
      },
    });

    const byKey = new Map<string, (typeof listings)[number]>();
    for (const l of listings) {
      byKey.set(l.publicId, l);
      byKey.set(l.productId, l);
      byKey.set(l.id, l);
    }

    const lines: ResolvedLine[] = [];
    for (const item of dto.items) {
      const listing = byKey.get(item.productId.trim());
      if (!listing) {
        throw new BadRequestException(
          `Producto no disponible o no publicado: ${item.productId}`,
        );
      }
      if (listing.priceState !== 'confirmed') {
        throw new BadRequestException(
          `El producto "${listing.name}" no tiene precio confirmado`,
        );
      }
      const unitPrice =
        listing.product.unitPrice == null
          ? 0
          : Number(listing.product.unitPrice);
      if (!(unitPrice > 0)) {
        throw new BadRequestException(
          `El producto "${listing.name}" no tiene precio MXN válido`,
        );
      }
      lines.push({
        productId: listing.productId,
        publicId: listing.publicId,
        name: listing.name,
        presentation: listing.presentation,
        quantity: item.quantity,
        unitPrice,
        lineTotal: unitPrice * item.quantity,
        kind: listing.product.kind,
        requiresWarningAck: listing.requiresWarningAck,
        inventoryState: listing.inventoryState,
        kitComponents: listing.product.kitComponents.map((c) => ({
          componentId: c.componentId,
          quantity: c.quantity,
        })),
      });
    }
    return lines;
  }

  private async assertInventoryAvailable(lines: ResolvedLine[]) {
    const allowUninitialized =
      this.config.get<string>('STORE_ALLOW_UNINITIALIZED_TEST_CHECKOUT') ===
      'true';

    const productIds = lines.map((l) => l.productId);
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      include: {
        commercialListing: true,
        stockBalance: true,
        kitComponents: {
          include: {
            component: {
              include: {
                commercialListing: true,
                stockBalance: true,
              },
            },
          },
        },
      },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const stockIds = new Set<string>();
    for (const p of products) {
      if (p.kind === 'kit') {
        for (const c of p.kitComponents) stockIds.add(c.component.id);
      } else {
        stockIds.add(p.id);
      }
    }
    const committed = await this.inventory.committedByProductIds([...stockIds]);

    for (const line of lines) {
      const product = byId.get(line.productId);
      if (!product) {
        throw new BadRequestException(`Producto no encontrado: ${line.name}`);
      }
      const availability = await this.inventory.availabilityForProduct(
        product,
        committed,
      );
      if (availability.status === 'uninitialized') {
        if (!allowUninitialized) {
          throw new ConflictException(
            `Inventario no inicializado para "${line.name}". Checkout bloqueado.`,
          );
        }
        this.logger.warn(
          `STORE_ALLOW_UNINITIALIZED_TEST_CHECKOUT: allowing ${line.name}`,
        );
        continue;
      }
      if (
        availability.status === 'out_of_stock' ||
        availability.quantity < line.quantity
      ) {
        throw new ConflictException(
          `Existencias insuficientes para "${line.name}"`,
        );
      }
    }
  }
}

export function splitFullName(fullName: string): {
  nombre: string;
  apellido: string | null;
} {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { nombre: parts[0] || 'Cliente', apellido: null };
  return {
    nombre: parts[0],
    apellido: parts.slice(1).join(' '),
  };
}

export function generateOrderNumber(paidAt = new Date()): string {
  const y = paidAt.getUTCFullYear();
  const m = String(paidAt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(paidAt.getUTCDate()).padStart(2, '0');
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `CAP-${y}${m}${d}-${suffix}`;
}

export type { ResolvedLine };
