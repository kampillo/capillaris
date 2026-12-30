import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
// CJS interop: Stripe's default export is not a constructable ESM import under Nest CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import Stripe = require('stripe');
import { PrismaService } from '../../prisma/prisma.service';
import { StoreInventoryService } from './store-inventory.service';
import { StripeService } from './stripe.service';
import { computeDispatchDate } from './store-dispatch.util';
import {
  generateOrderNumber,
  splitFullName,
} from './storefront-checkout.service';

type DraftItem = {
  productId: string;
  publicId: string;
  name: string;
  presentation: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  kind: string;
  kitComponents: { componentId: string; quantity: number }[];
};

@Injectable()
export class StripeWebhookService {
  private readonly logger = new Logger(StripeWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: StoreInventoryService,
    private readonly stripe: StripeService,
  ) {}

  async handleRawEvent(rawBody: Buffer, signature: string) {
    let event: Stripe.Event;
    try {
      event = this.stripe.constructEvent(rawBody, signature);
    } catch (err: any) {
      this.logger.warn(`Stripe signature verification failed: ${err?.message}`);
      throw new BadRequestException('Firma de webhook inválida');
    }

    // Strict idempotency: claim the event id first.
    try {
      await this.prisma.stripeWebhookEvent.create({
        data: {
          stripeEventId: event.id,
          eventType: event.type,
          status: 'received',
          payloadSummary: summarizeEvent(event),
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        this.logger.log(`Duplicate Stripe event ${event.id} — returning 200`);
        return { received: true, duplicate: true };
      }
      throw e;
    }

    try {
      await this.dispatch(event);
      await this.prisma.stripeWebhookEvent.update({
        where: { stripeEventId: event.id },
        data: { status: 'processed', processedAt: new Date() },
      });
      return { received: true };
    } catch (err: any) {
      const message = err?.message || String(err);
      this.logger.error(`Webhook ${event.id} failed: ${message}`);
      await this.prisma.stripeWebhookEvent.update({
        where: { stripeEventId: event.id },
        data: {
          status: 'error',
          errorMessage: message.slice(0, 4000),
          processedAt: new Date(),
        },
      });
      // Return 200 after recording so Stripe does not infinite-retry poison events
      // that we intentionally handled as business failures (e.g. missing draft).
      // Re-throw only for unexpected infra issues that should retry.
      if (err instanceof BadRequestException) {
        return { received: true, error: message };
      }
      throw err;
    }
  }

  private async dispatch(event: Stripe.Event) {
    switch (event.type) {
      case 'checkout.session.completed':
        await this.onCheckoutCompleted(
          event.data.object as Stripe.Checkout.Session,
        );
        return;
      case 'checkout.session.expired':
        await this.onCheckoutExpired(
          event.data.object as Stripe.Checkout.Session,
        );
        return;
      case 'payment_intent.payment_failed':
        await this.onPaymentFailed(
          event.data.object as Stripe.PaymentIntent,
        );
        return;
      case 'charge.refunded':
        await this.onChargeRefunded(event.data.object as Stripe.Charge);
        return;
      default:
        await this.prisma.stripeWebhookEvent.update({
          where: { stripeEventId: event.id },
          data: { status: 'ignored', processedAt: new Date() },
        });
    }
  }

  private async onCheckoutCompleted(session: Stripe.Checkout.Session) {
    if (session.payment_status !== 'paid') {
      this.logger.log(
        `Session ${session.id} completed with payment_status=${session.payment_status}; skipping order`,
      );
      return;
    }

    const draft = await this.prisma.storeCheckoutDraft.findUnique({
      where: { stripeSessionId: session.id },
    });
    if (!draft) {
      throw new BadRequestException(
        `StoreCheckoutDraft no encontrado para session ${session.id}`,
      );
    }
    if (draft.status === 'completed' && draft.storeOrderId) {
      return;
    }

    const existing = await this.prisma.storeOrder.findUnique({
      where: { stripeSessionId: session.id },
    });
    if (existing) {
      await this.prisma.storeCheckoutDraft.update({
        where: { id: draft.id },
        data: {
          status: 'completed',
          storeOrderId: existing.id,
          stripePaymentIntentId:
            typeof session.payment_intent === 'string'
              ? session.payment_intent
              : session.payment_intent?.id ?? draft.stripePaymentIntentId,
        },
      });
      return;
    }

    const customer = draft.customerSnapshot as Record<string, any>;
    const shipping = draft.shippingSnapshot as Record<string, any>;
    const items = draft.itemsSnapshot as DraftItem[];
    const paymentIntentId =
      typeof session.payment_intent === 'string'
        ? session.payment_intent
        : session.payment_intent?.id ?? null;

    const settings = await this.prisma.storeSettings.findUnique({
      where: { id: 1 },
    });
    const holidays = Array.isArray(settings?.holidays)
      ? (settings!.holidays as string[])
      : [];
    const paidAt = new Date();
    const dispatchDate = computeDispatchDate(
      paidAt,
      settings?.cutoffHour ?? 13,
      holidays,
    );
    const orderNumber = generateOrderNumber(paidAt);
    const idempotencyKey = `stripe_session_${session.id}`;

    let stockError: string | null = null;
    let orderId: string | null = null;

    try {
      const order = await this.prisma.$transaction(
        async (tx) => {
          const storeCustomer = await this.upsertCustomerFromDraft(
            tx,
            customer,
            shipping,
          );

          const created = await tx.storeOrder.create({
            data: {
              origin: 'tienda_en_linea',
              status: 'por_surtir',
              storeCustomerId: storeCustomer.id,
              orderNumber,
              idempotencyKey,
              stripeSessionId: session.id,
              stripePaymentIntentId: paymentIntentId,
              shippingType: shipping.shippingType || 'national',
              shippingFee: draft.shippingMxn,
              subtotal: draft.subtotalMxn,
              total: draft.totalMxn,
              currency: 'MXN',
              invoiceRequested: draft.requiresInvoice,
              warningsAcceptedAt: draft.warningsAcceptedAt,
              dispatchDate,
              paidAt,
              notes: shipping.notes || null,
              lines: {
                create: items.map((l) => ({
                  productId: l.productId,
                  publicId: l.publicId,
                  productName: l.name,
                  presentation: l.presentation,
                  quantity: l.quantity,
                  unitPrice: l.unitPrice,
                  lineTotal: l.lineTotal,
                })),
              },
            },
          });

          await this.inventory.commitForOrder(
            tx,
            created.id,
            items.map((l) => ({
              productId: l.productId,
              quantity: l.quantity,
              kind: l.kind,
              kitComponents: l.kitComponents,
            })),
          );

          await tx.storeCheckoutDraft.update({
            where: { id: draft.id },
            data: {
              status: 'completed',
              storeOrderId: created.id,
              stripePaymentIntentId: paymentIntentId,
            },
          });

          return created;
        },
        { isolationLevel: 'Serializable', timeout: 30000 },
      );
      orderId = order.id;
      this.logger.log(`Created StoreOrder ${order.orderNumber} from ${session.id}`);
      return;
    } catch (e: any) {
      stockError = e?.message || String(e);
      this.logger.error(
        `Stock race / commit failure for session ${session.id}: ${stockError}`,
      );
    }

    // Concurrent out-of-stock: record order as reembolsado, auto-refund, no stock commit.
    const refundedOrder = await this.prisma.$transaction(async (tx) => {
      const already = await tx.storeOrder.findUnique({
        where: { stripeSessionId: session.id },
      });
      if (already) return already;

      const storeCustomer = await this.upsertCustomerFromDraft(
        tx,
        customer,
        shipping,
      );

      return tx.storeOrder.create({
        data: {
          origin: 'tienda_en_linea',
          status: 'reembolsado',
          storeCustomerId: storeCustomer.id,
          orderNumber: generateOrderNumber(paidAt),
          idempotencyKey: `${idempotencyKey}_oos`,
          stripeSessionId: session.id,
          stripePaymentIntentId: paymentIntentId,
          shippingType: shipping.shippingType || 'national',
          shippingFee: draft.shippingMxn,
          subtotal: draft.subtotalMxn,
          total: draft.totalMxn,
          currency: 'MXN',
          invoiceRequested: draft.requiresInvoice,
          warningsAcceptedAt: draft.warningsAcceptedAt,
          dispatchDate,
          paidAt,
          refundedAt: new Date(),
          notes: [
            'AUTO-REFUND: existencias insuficientes al confirmar el pago.',
            'Notificar al cliente el mismo día.',
            stockError,
          ]
            .filter(Boolean)
            .join('\n'),
          lines: {
            create: items.map((l) => ({
              productId: l.productId,
              publicId: l.publicId,
              productName: l.name,
              presentation: l.presentation,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              lineTotal: l.lineTotal,
            })),
          },
        },
      });
    });

    orderId = refundedOrder.id;

    let refundId: string | null = null;
    if (paymentIntentId) {
      try {
        const refund = await this.stripe.createRefund({
          paymentIntentId,
          reason: 'requested_by_customer',
          metadata: {
            reason: 'out_of_stock_after_payment',
            storeOrderId: orderId,
            sessionId: session.id,
          },
          idempotencyKey: `refund_${orderId}_oos_full`,
        });
        refundId = refund.id;
      } catch (refundErr: any) {
        this.logger.error(
          `Failed auto-refund for order ${orderId}: ${refundErr?.message}`,
        );
      }
    }

    await this.prisma.storeOrder.update({
      where: { id: orderId },
      data: {
        stripeRefundId: refundId,
        notes: [
          refundedOrder.notes,
          refundId
            ? `Stripe refund ${refundId}`
            : 'Stripe refund pendiente — revisar manualmente',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    });

    await this.prisma.storeCheckoutDraft.update({
      where: { id: draft.id },
      data: {
        status: 'refunded_oos',
        storeOrderId: orderId,
        stripePaymentIntentId: paymentIntentId,
        errorMessage: stockError,
      },
    });
  }

  private async onCheckoutExpired(session: Stripe.Checkout.Session) {
    await this.prisma.storeCheckoutDraft.updateMany({
      where: {
        stripeSessionId: session.id,
        status: 'pending',
      },
      data: { status: 'expired' },
    });
  }

  private async onPaymentFailed(pi: Stripe.PaymentIntent) {
    const sessionId =
      typeof pi.metadata?.checkoutSessionId === 'string'
        ? pi.metadata.checkoutSessionId
        : null;

    if (sessionId) {
      await this.prisma.storeCheckoutDraft.updateMany({
        where: { stripeSessionId: sessionId, status: 'pending' },
        data: {
          status: 'failed',
          stripePaymentIntentId: pi.id,
          errorMessage: pi.last_payment_error?.message || 'payment_failed',
        },
      });
      return;
    }

    await this.prisma.storeCheckoutDraft.updateMany({
      where: { stripePaymentIntentId: pi.id, status: 'pending' },
      data: {
        status: 'failed',
        errorMessage: pi.last_payment_error?.message || 'payment_failed',
      },
    });
  }

  private async onChargeRefunded(charge: Stripe.Charge) {
    const paymentIntentId =
      typeof charge.payment_intent === 'string'
        ? charge.payment_intent
        : charge.payment_intent?.id;
    if (!paymentIntentId) return;

    const order = await this.prisma.storeOrder.findFirst({
      where: { stripePaymentIntentId: paymentIntentId },
    });
    if (!order) return;

    const fullyRefunded =
      charge.amount_refunded > 0 &&
      charge.amount_refunded >= charge.amount;

    if (!fullyRefunded) {
      await this.prisma.storeOrder.update({
        where: { id: order.id },
        data: {
          notes: [
            order.notes,
            `Reembolso parcial Stripe charge=${charge.id} amount_refunded=${charge.amount_refunded}`,
          ]
            .filter(Boolean)
            .join('\n'),
        },
      });
      return;
    }

    if (order.status === 'reembolsado') return;

    await this.prisma.$transaction(async (tx) => {
      await this.inventory.releaseCommitments(tx, order.id, {
        sealedReturn: false,
      });
      await tx.storeOrder.update({
        where: { id: order.id },
        data: {
          status: 'reembolsado',
          refundedAt: new Date(),
          stripeRefundId:
            typeof charge.refunds?.data?.[0]?.id === 'string'
              ? charge.refunds.data[0].id
              : order.stripeRefundId,
          notes: [
            order.notes,
            `charge.refunded ${charge.id} (reembolso completo)`,
          ]
            .filter(Boolean)
            .join('\n'),
        },
      });
    });
  }

  private async upsertCustomerFromDraft(
    tx: Prisma.TransactionClient,
    customer: Record<string, any>,
    shipping: Record<string, any>,
  ) {
    const email = String(customer.email || '').trim();
    const phone = String(customer.phone || '').trim();
    const emailNormalized = email.toLowerCase();
    const phoneNormalized = phone.replace(/\D/g, '');
    const { nombre, apellido } =
      customer.nombre != null
        ? {
            nombre: String(customer.nombre),
            apellido: customer.apellido ? String(customer.apellido) : null,
          }
        : splitFullName(String(customer.fullName || 'Cliente'));

    const patient = await tx.patient.findFirst({
      where: {
        deletedAt: null,
        OR: [
          { email: { equals: emailNormalized, mode: 'insensitive' } },
          ...(phoneNormalized
            ? [{ celularNormalized: phoneNormalized }]
            : []),
        ],
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    const data = {
      nombre,
      apellido,
      email,
      emailNormalized,
      phone,
      phoneNormalized: phoneNormalized || '0',
      addressLine1: shipping.addressLine1 || null,
      addressLine2: shipping.addressLine2 || null,
      city: shipping.city || null,
      state: shipping.state || null,
      postalCode: shipping.postalCode || null,
      country: 'Mexico',
      patientId: patient?.id ?? null,
    };

    return tx.storeCustomer.upsert({
      where: { emailNormalized },
      create: data,
      update: data,
    });
  }
}

function summarizeEvent(event: Stripe.Event): string {
  const obj = event.data.object as any;
  return JSON.stringify({
    type: event.type,
    id: event.id,
    object: obj?.object,
    sessionId: obj?.id,
    paymentIntent: obj?.payment_intent || obj?.id,
    paymentStatus: obj?.payment_status,
    amount: obj?.amount_total ?? obj?.amount,
  }).slice(0, 2000);
}
