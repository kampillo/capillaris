import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { StoreInventoryService } from './store-inventory.service';
import { StripeService } from './stripe.service';
import {
  computeDispatchDate,
  HERMOSILLO_TZ,
} from './store-dispatch.util';
import {
  CreateStoreOrderDto,
  RefundStoreOrderDto,
  ShipStoreOrderDto,
  UpdateStoreSettingsDto,
  UpsertStoreCustomerDto,
} from './dto/store.dto';
import { AdminStripeRefundDto } from './dto/storefront-checkout.dto';
import { generateOrderNumber } from './storefront-checkout.service';

export { computeDispatchDate } from './store-dispatch.util';

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function normalizePhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (digits.length > 20) throw new BadRequestException('Teléfono demasiado largo');
  return digits;
}

function moneyOrNull(value: number | null | undefined): number | null {
  if (value == null) return null;
  return Number(value);
}

@Injectable()
export class StoreService {
  private readonly logger = new Logger(StoreService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: StoreInventoryService,
    private readonly stripe: StripeService,
  ) {}

  async getSettings() {
    const row =
      (await this.prisma.storeSettings.findUnique({ where: { id: 1 } })) ??
      (await this.prisma.storeSettings.create({ data: { id: 1 } }));
    return this.serializeSettings(row);
  }

  async updateSettings(dto: UpdateStoreSettingsDto, userId?: string) {
    const holidays =
      dto.holidays === undefined
        ? undefined
        : Array.isArray(dto.holidays)
          ? dto.holidays
          : [];
    const row = await this.prisma.storeSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        shippingFeeNationalMxn: dto.shippingFeeNationalMxn ?? null,
        shippingFeeLocalMxn: dto.shippingFeeLocalMxn ?? null,
        cutoffHour: dto.cutoffHour ?? 13,
        timezone: dto.timezone ?? HERMOSILLO_TZ,
        billingEmail: dto.billingEmail ?? null,
        returnsContact: dto.returnsContact ?? null,
        privacyPolicyUrl: dto.privacyPolicyUrl ?? null,
        holidays: holidays ?? [],
        updatedBy: userId,
      },
      update: {
        ...(dto.shippingFeeNationalMxn !== undefined && {
          shippingFeeNationalMxn: dto.shippingFeeNationalMxn,
        }),
        ...(dto.shippingFeeLocalMxn !== undefined && {
          shippingFeeLocalMxn: dto.shippingFeeLocalMxn,
        }),
        ...(dto.cutoffHour !== undefined && { cutoffHour: dto.cutoffHour }),
        ...(dto.timezone !== undefined && { timezone: dto.timezone }),
        ...(dto.billingEmail !== undefined && {
          billingEmail: dto.billingEmail || null,
        }),
        ...(dto.returnsContact !== undefined && {
          returnsContact: dto.returnsContact || null,
        }),
        ...(dto.privacyPolicyUrl !== undefined && {
          privacyPolicyUrl: dto.privacyPolicyUrl || null,
        }),
        ...(holidays !== undefined && { holidays }),
        updatedBy: userId,
      },
    });
    return this.serializeSettings(row);
  }

  private serializeSettings(row: {
    shippingFeeNationalMxn: Prisma.Decimal | null;
    shippingFeeLocalMxn: Prisma.Decimal | null;
    cutoffHour: number;
    timezone: string;
    billingEmail: string | null;
    returnsContact: string | null;
    privacyPolicyUrl: string | null;
    holidays: Prisma.JsonValue;
    updatedAt: Date;
  }) {
    return {
      shippingFeeNationalMxn: moneyOrNull(row.shippingFeeNationalMxn as any),
      shippingFeeLocalMxn: moneyOrNull(row.shippingFeeLocalMxn as any),
      cutoffHour: row.cutoffHour,
      timezone: row.timezone,
      billingEmail: row.billingEmail,
      returnsContact: row.returnsContact,
      privacyPolicyUrl: row.privacyPolicyUrl,
      holidays: Array.isArray(row.holidays) ? (row.holidays as string[]) : [],
      updatedAt: row.updatedAt,
    };
  }

  async upsertCustomer(dto: UpsertStoreCustomerDto, userId?: string) {
    const emailNormalized = normalizeEmail(dto.email);
    const phoneNormalized = normalizePhone(dto.phone);
    if (!phoneNormalized) throw new BadRequestException('Teléfono obligatorio');

    const patient = await this.prisma.patient.findFirst({
      where: {
        deletedAt: null,
        OR: [
          { email: { equals: emailNormalized, mode: 'insensitive' } },
          { celularNormalized: phoneNormalized },
        ],
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    const data = {
      nombre: dto.nombre.trim(),
      apellido: dto.apellido?.trim() || null,
      email: dto.email.trim(),
      emailNormalized,
      phone: dto.phone.trim(),
      phoneNormalized,
      addressLine1: dto.addressLine1?.trim() || null,
      addressLine2: dto.addressLine2?.trim() || null,
      city: dto.city?.trim() || null,
      state: dto.state?.trim() || null,
      postalCode: dto.postalCode?.trim() || null,
      country: dto.country?.trim() || 'Mexico',
      patientId: patient?.id ?? null,
      updatedBy: userId,
    };

    return this.prisma.storeCustomer.upsert({
      where: { emailNormalized },
      create: { ...data, createdBy: userId },
      update: data,
    });
  }

  async listOrders(page = 1, pageSize = 20, status?: string) {
    page = Math.max(1, Math.floor(Number(page) || 1));
    pageSize = Math.min(100, Math.max(1, Math.floor(Number(pageSize) || 20)));
    const where = status ? { status } : {};
    const [data, total] = await Promise.all([
      this.prisma.storeOrder.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          customer: true,
          lines: { orderBy: { productName: 'asc' } },
        },
      }),
      this.prisma.storeOrder.count({ where }),
    ]);
    const snapshots = await this.loadShippingSnapshots(data.map((o) => o.id));
    return {
      data: data.map((o) => this.serializeOrder(o, snapshots.get(o.id))),
      meta: {
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      },
    };
  }

  async getOrder(id: string) {
    const order = await this.prisma.storeOrder.findUnique({
      where: { id },
      include: {
        customer: true,
        lines: { orderBy: { productName: 'asc' } },
        commitments: true,
      },
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    const snapshots = await this.loadShippingSnapshots([id]);
    return this.serializeOrder(order, snapshots.get(id));
  }

  /**
   * Create paid order → immediately move to por_surtir and commit stock.
   * Idempotent on idempotencyKey / Stripe ids.
   */
  async createPaidOrder(dto: CreateStoreOrderDto, userId?: string) {
    const existing = await this.prisma.storeOrder.findFirst({
      where: {
        OR: [
          { idempotencyKey: dto.idempotencyKey },
          ...(dto.stripeSessionId
            ? [{ stripeSessionId: dto.stripeSessionId }]
            : []),
          ...(dto.stripePaymentIntentId
            ? [{ stripePaymentIntentId: dto.stripePaymentIntentId }]
            : []),
        ],
      },
      include: { customer: true, lines: true },
    });
    if (existing) return this.serializeOrder(existing);

    const settings = await this.getSettings();
    const shippingFee =
      dto.shippingFee ??
      (dto.shippingType === 'local'
        ? settings.shippingFeeLocalMxn ?? 0
        : settings.shippingFeeNationalMxn ?? 0);

    const productIds = [...new Set(dto.lines.map((l) => l.productId))];
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds }, isActive: true },
      include: {
        commercialListing: true,
        kitComponents: true,
        stockBalance: true,
      },
    });
    if (products.length !== productIds.length) {
      throw new BadRequestException('Uno o más productos no están disponibles');
    }
    const byId = new Map(products.map((p) => [p.id, p]));

    let subtotal = 0;
    const lineRows = dto.lines.map((l) => {
      const p = byId.get(l.productId)!;
      const unitPrice = l.unitPrice;
      const lineTotal = unitPrice * l.quantity;
      subtotal += lineTotal;
      return {
        productId: p.id,
        publicId: p.commercialListing?.publicId ?? null,
        productName: p.name,
        presentation: p.presentation,
        quantity: l.quantity,
        unitPrice,
        lineTotal,
        kind: p.kind,
        kitComponents: p.kitComponents.map((c) => ({
          componentId: c.componentId,
          quantity: c.quantity,
        })),
      };
    });
    const total = subtotal + shippingFee;
    const paidAt = new Date();
    const dispatchDate = computeDispatchDate(
      paidAt,
      settings.cutoffHour,
      settings.holidays,
    );

    try {
      const order = await this.prisma.$transaction(
        async (tx) => {
          const customer = await this.upsertCustomerInTx(tx, dto.customer, userId);
          const created = await tx.storeOrder.create({
            data: {
              origin: 'tienda_en_linea',
              status: 'por_surtir',
              storeCustomerId: customer.id,
              orderNumber: generateOrderNumber(paidAt),
              idempotencyKey: dto.idempotencyKey,
              stripeSessionId: dto.stripeSessionId || null,
              stripePaymentIntentId: dto.stripePaymentIntentId || null,
              shippingType: dto.shippingType,
              shippingFee,
              subtotal,
              total,
              currency: 'MXN',
              invoiceRequested: dto.invoiceRequested ?? false,
              dispatchDate,
              paidAt,
              notes: dto.notes || null,
              createdBy: userId,
              updatedBy: userId,
              lines: {
                create: lineRows.map(
                  ({ kind: _k, kitComponents: _c, ...line }) => line,
                ),
              },
            },
            include: { customer: true, lines: true },
          });

          await this.inventory.commitForOrder(
            tx,
            created.id,
            lineRows.map((l) => ({
              productId: l.productId,
              quantity: l.quantity,
              kind: l.kind,
              kitComponents: l.kitComponents,
            })),
          );

          return created;
        },
        { isolationLevel: 'Serializable', timeout: 30000 },
      );
      return this.serializeOrder(order);
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const again = await this.prisma.storeOrder.findFirst({
          where: { idempotencyKey: dto.idempotencyKey },
          include: { customer: true, lines: true },
        });
        if (again) return this.serializeOrder(again);
        throw new ConflictException('Pedido duplicado');
      }
      throw e;
    }
  }

  async shipOrder(id: string, dto: ShipStoreOrderDto, userId?: string) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM store_orders WHERE id = ${id}::uuid FOR UPDATE`;
        const order = await tx.storeOrder.findUnique({ where: { id } });
        if (!order) throw new NotFoundException('Pedido no encontrado');
        if (order.status !== 'por_surtir') {
          throw new BadRequestException(
            'Solo se puede confirmar empaque en pedidos por surtir',
          );
        }
        const trackingNumber = dto.trackingNumber?.trim() || '';
        if (order.shippingType !== 'local' && !trackingNumber) {
          throw new BadRequestException(
            'Guía de rastreo obligatoria para envíos nacionales',
          );
        }
        await this.inventory.fulfillCommitments(tx, id, userId);
        const updated = await tx.storeOrder.update({
          where: { id },
          data: {
            status: 'enviado',
            trackingNumber: trackingNumber || null,
            shippedAt: new Date(),
            updatedBy: userId,
          },
          include: { customer: true, lines: true },
        });
        return this.serializeOrder(updated);
      },
      { isolationLevel: 'Serializable', timeout: 30000 },
    );
  }

  async markDelivered(id: string, userId?: string) {
    const order = await this.prisma.storeOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    if (order.status !== 'enviado') {
      throw new BadRequestException(
        'Solo se puede marcar entregado un pedido enviado',
      );
    }
    const updated = await this.prisma.storeOrder.update({
      where: { id },
      data: {
        status: 'entregado',
        deliveredAt: new Date(),
        updatedBy: userId,
      },
      include: { customer: true, lines: true },
    });
    return this.serializeOrder(updated);
  }

  async refundOrder(
    id: string,
    dto: RefundStoreOrderDto | AdminStripeRefundDto,
    userId?: string,
  ) {
    const restockSealed =
      ('restockSealed' in dto && dto.restockSealed === true) ||
      dto.sealedReturn === true;
    const amountMxn =
      'amountMxn' in dto && dto.amountMxn != null
        ? Number(dto.amountMxn)
        : undefined;

    const order = await this.prisma.storeOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    if (order.status === 'reembolsado' && !amountMxn) {
      return this.getOrder(id);
    }
    if (!['por_surtir', 'enviado', 'entregado', 'paid', 'reembolsado'].includes(order.status)) {
      throw new BadRequestException('Estado no admite reembolso');
    }

    let stripeRefundId = order.stripeRefundId;
    if (order.stripePaymentIntentId && this.stripe.isConfigured()) {
      try {
        const amountCents =
          amountMxn != null && Number.isFinite(amountMxn)
            ? Math.round(amountMxn * 100)
            : undefined;
        const kind = restockSealed ? 'sealed' : 'release';
        const amountKey =
          amountCents != null ? String(amountCents) : 'full';
        const refund = await this.stripe.createRefund({
          paymentIntentId: order.stripePaymentIntentId,
          amountCents,
          metadata: {
            storeOrderId: order.id,
            restockSealed: restockSealed ? 'true' : 'false',
          },
          idempotencyKey: `refund_${order.id}_${kind}_${amountKey}`,
        });
        stripeRefundId = refund.id;
      } catch (err: any) {
        this.logger.error(
          `Stripe refund failed for order ${id}: ${err?.message}`,
        );
        throw new BadRequestException(
          `No se pudo emitir el reembolso en Stripe: ${err?.message || 'error'}`,
        );
      }
    } else if (order.stripePaymentIntentId && !this.stripe.isConfigured()) {
      throw new BadRequestException(
        'No se puede reembolsar: el pedido tiene pago en Stripe pero STRIPE_SECRET_KEY no está configurada. Configure Stripe antes de marcar el reembolso.',
      );
    } else if (!order.stripePaymentIntentId) {
      this.logger.warn(
        `Order ${id} refunded without Stripe payment intent (manual/admin path)`,
      );
    }

    const isPartial =
      amountMxn != null &&
      Number.isFinite(amountMxn) &&
      amountMxn > 0 &&
      amountMxn < Number(order.total);

    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM store_orders WHERE id = ${id}::uuid FOR UPDATE`;
        const locked = await tx.storeOrder.findUnique({ where: { id } });
        if (!locked) throw new NotFoundException('Pedido no encontrado');

        if (!isPartial) {
          await this.inventory.releaseCommitments(tx, id, {
            sealedReturn: restockSealed,
            userId,
          });
        }

        const updated = await tx.storeOrder.update({
          where: { id },
          data: {
            status: isPartial ? locked.status : 'reembolsado',
            refundedAt: isPartial ? locked.refundedAt : new Date(),
            stripeRefundId,
            notes: [
              locked.notes,
              dto.notes,
              stripeRefundId ? `Stripe refund ${stripeRefundId}` : null,
              isPartial ? `Reembolso parcial ${amountMxn} MXN` : null,
              restockSealed ? 'Restock sellado aplicado' : null,
            ]
              .filter(Boolean)
              .join('\n'),
            updatedBy: userId,
          },
          include: { customer: true, lines: true },
        });
        return this.serializeOrder(updated);
      },
      { isolationLevel: 'Serializable', timeout: 30000 },
    );
  }

  private async upsertCustomerInTx(
    tx: Prisma.TransactionClient,
    dto: UpsertStoreCustomerDto,
    userId?: string,
  ) {
    const emailNormalized = normalizeEmail(dto.email);
    const phoneNormalized = normalizePhone(dto.phone);
    if (!phoneNormalized) throw new BadRequestException('Teléfono obligatorio');

    const patient = await tx.patient.findFirst({
      where: {
        deletedAt: null,
        OR: [
          { email: { equals: emailNormalized, mode: 'insensitive' } },
          { celularNormalized: phoneNormalized },
        ],
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    const data = {
      nombre: dto.nombre.trim(),
      apellido: dto.apellido?.trim() || null,
      email: dto.email.trim(),
      emailNormalized,
      phone: dto.phone.trim(),
      phoneNormalized,
      addressLine1: dto.addressLine1?.trim() || null,
      addressLine2: dto.addressLine2?.trim() || null,
      city: dto.city?.trim() || null,
      state: dto.state?.trim() || null,
      postalCode: dto.postalCode?.trim() || null,
      country: dto.country?.trim() || 'Mexico',
      patientId: patient?.id ?? null,
      updatedBy: userId,
    };

    return tx.storeCustomer.upsert({
      where: { emailNormalized },
      create: { ...data, createdBy: userId },
      update: data,
    });
  }

  private async loadShippingSnapshots(
    orderIds: string[],
  ): Promise<Map<string, Record<string, any>>> {
    const map = new Map<string, Record<string, any>>();
    if (!orderIds.length) return map;
    const drafts = await this.prisma.storeCheckoutDraft.findMany({
      where: { storeOrderId: { in: orderIds } },
      select: { storeOrderId: true, shippingSnapshot: true },
    });
    for (const draft of drafts) {
      if (!draft.storeOrderId) continue;
      const snap =
        draft.shippingSnapshot &&
        typeof draft.shippingSnapshot === 'object' &&
        !Array.isArray(draft.shippingSnapshot)
          ? (draft.shippingSnapshot as Record<string, any>)
          : null;
      if (snap) map.set(draft.storeOrderId, snap);
    }
    return map;
  }

  private buildShippingAddress(
    order: any,
    shippingSnapshot?: Record<string, any> | null,
  ) {
    const customer = order.customer || {};
    const snap = shippingSnapshot || {};
    const references =
      typeof snap.notes === 'string' && snap.notes.trim()
        ? snap.notes.trim()
        : null;
    return {
      nombre: customer.nombre ?? null,
      apellido: customer.apellido ?? null,
      phone: customer.phone ?? null,
      email: customer.email ?? null,
      addressLine1: snap.addressLine1 ?? customer.addressLine1 ?? null,
      addressLine2: snap.addressLine2 ?? customer.addressLine2 ?? null,
      neighborhood: snap.neighborhood ?? null,
      city: snap.city ?? customer.city ?? null,
      state: snap.state ?? customer.state ?? null,
      postalCode: snap.postalCode ?? customer.postalCode ?? null,
      country: customer.country ?? 'Mexico',
      references,
    };
  }

  private serializeOrder(
    order: any,
    shippingSnapshot?: Record<string, any> | null,
  ) {
    return {
      ...order,
      shippingFee: Number(order.shippingFee),
      subtotal: Number(order.subtotal),
      total: Number(order.total),
      shippingAddress: this.buildShippingAddress(order, shippingSnapshot),
      lines: order.lines?.map((l: any) => ({
        ...l,
        unitPrice: Number(l.unitPrice),
        lineTotal: Number(l.lineTotal),
      })),
    };
  }
}
