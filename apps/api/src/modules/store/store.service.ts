import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { StoreInventoryService } from './store-inventory.service';
import {
  CreateStoreOrderDto,
  RefundStoreOrderDto,
  ShipStoreOrderDto,
  UpdateStoreSettingsDto,
  UpsertStoreCustomerDto,
} from './dto/store.dto';

const HERMOSILLO_TZ = 'America/Hermosillo';

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function normalizePhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (digits.length > 20) throw new BadRequestException('Teléfono demasiado largo');
  return digits;
}

/** Weekday in America/Hermosillo: 0=Sun … 6=Sat */
function hermosilloParts(date: Date) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: HERMOSILLO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    weekday: 'short',
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).map((p) => [p.type, p.value]),
  );
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    weekday: weekdayMap[parts.weekday] ?? 0,
  };
}

function addCalendarDays(
  y: number,
  m: number,
  d: number,
  days: number,
): { year: number; month: number; day: number } {
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

/**
 * Cutoff dispatch date per spec §5.1 (America/Hermosillo, cutoff default 13:00).
 * Holidays are [pendiente] and intentionally ignored.
 */
export function computeDispatchDate(
  paidAt: Date,
  cutoffHour = 13,
): Date {
  const p = hermosilloParts(paidAt);
  let target: { year: number; month: number; day: number };

  if (p.weekday >= 1 && p.weekday <= 4) {
    // Mon–Thu
    target =
      p.hour < cutoffHour
        ? { year: p.year, month: p.month, day: p.day }
        : addCalendarDays(p.year, p.month, p.day, 1);
  } else if (p.weekday === 5) {
    // Friday
    target =
      p.hour < cutoffHour
        ? { year: p.year, month: p.month, day: p.day }
        : addCalendarDays(p.year, p.month, p.day, 3); // → Monday
  } else if (p.weekday === 6) {
    // Saturday → Monday
    target = addCalendarDays(p.year, p.month, p.day, 2);
  } else {
    // Sunday → Monday
    target = addCalendarDays(p.year, p.month, p.day, 1);
  }

  return new Date(
    Date.UTC(target.year, target.month - 1, target.day),
  );
}

@Injectable()
export class StoreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: StoreInventoryService,
  ) {}

  async getSettings() {
    const row =
      (await this.prisma.storeSettings.findUnique({ where: { id: 1 } })) ??
      (await this.prisma.storeSettings.create({ data: { id: 1 } }));
    return {
      shippingFeeNationalMxn: Number(row.shippingFeeNationalMxn),
      shippingFeeLocalMxn: Number(row.shippingFeeLocalMxn),
      cutoffHour: row.cutoffHour,
      timezone: row.timezone,
      updatedAt: row.updatedAt,
    };
  }

  async updateSettings(dto: UpdateStoreSettingsDto, userId?: string) {
    const row = await this.prisma.storeSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        shippingFeeNationalMxn: dto.shippingFeeNationalMxn,
        shippingFeeLocalMxn: dto.shippingFeeLocalMxn,
        cutoffHour: dto.cutoffHour ?? 13,
        timezone: dto.timezone ?? HERMOSILLO_TZ,
        updatedBy: userId,
      },
      update: {
        shippingFeeNationalMxn: dto.shippingFeeNationalMxn,
        shippingFeeLocalMxn: dto.shippingFeeLocalMxn,
        ...(dto.cutoffHour !== undefined && { cutoffHour: dto.cutoffHour }),
        ...(dto.timezone !== undefined && { timezone: dto.timezone }),
        updatedBy: userId,
      },
    });
    return {
      shippingFeeNationalMxn: Number(row.shippingFeeNationalMxn),
      shippingFeeLocalMxn: Number(row.shippingFeeLocalMxn),
      cutoffHour: row.cutoffHour,
      timezone: row.timezone,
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
    return {
      data: data.map((o) => this.serializeOrder(o)),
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
    return this.serializeOrder(order);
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
        ? settings.shippingFeeLocalMxn
        : settings.shippingFeeNationalMxn);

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
    const dispatchDate = computeDispatchDate(paidAt, settings.cutoffHour);

    try {
      const order = await this.prisma.$transaction(
        async (tx) => {
          const customer = await this.upsertCustomerInTx(tx, dto.customer, userId);
          const created = await tx.storeOrder.create({
            data: {
              origin: 'tienda_en_linea',
              status: 'por_surtir',
              storeCustomerId: customer.id,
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
        await this.inventory.fulfillCommitments(tx, id, userId);
        const updated = await tx.storeOrder.update({
          where: { id },
          data: {
            status: 'enviado',
            trackingNumber: dto.trackingNumber.trim(),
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

  async refundOrder(id: string, dto: RefundStoreOrderDto, userId?: string) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM store_orders WHERE id = ${id}::uuid FOR UPDATE`;
        const order = await tx.storeOrder.findUnique({ where: { id } });
        if (!order) throw new NotFoundException('Pedido no encontrado');
        if (order.status === 'reembolsado') {
          return this.serializeOrder(
            await tx.storeOrder.findUniqueOrThrow({
              where: { id },
              include: { customer: true, lines: true },
            }),
          );
        }
        if (!['por_surtir', 'enviado', 'entregado', 'paid'].includes(order.status)) {
          throw new BadRequestException('Estado no admite reembolso');
        }
        await this.inventory.releaseCommitments(tx, id, {
          sealedReturn: dto.sealedReturn === true,
          userId,
        });
        const updated = await tx.storeOrder.update({
          where: { id },
          data: {
            status: 'reembolsado',
            refundedAt: new Date(),
            notes: dto.notes
              ? [order.notes, dto.notes].filter(Boolean).join('\n')
              : order.notes,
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

  private serializeOrder(order: any) {
    return {
      ...order,
      shippingFee: Number(order.shippingFee),
      subtotal: Number(order.subtotal),
      total: Number(order.total),
      lines: order.lines?.map((l: any) => ({
        ...l,
        unitPrice: Number(l.unitPrice),
        lineTotal: Number(l.lineTotal),
      })),
    };
  }
}
