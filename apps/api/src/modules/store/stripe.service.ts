import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
// CJS interop: Stripe's default export is not a constructable ESM import under Nest CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import Stripe = require('stripe');

@Injectable()
export class StripeService {
  private readonly logger = new Logger(StripeService.name);
  private client: Stripe | null = null;

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.getSecretKey());
  }

  mode(): 'test' | 'live' | 'unset' {
    const key = this.getSecretKey();
    if (!key) return 'unset';
    if (key.startsWith('sk_test_')) return 'test';
    if (key.startsWith('sk_live_')) return 'live';
    return 'test';
  }

  getStripe(): Stripe {
    const key = this.getSecretKey();
    if (!key) {
      throw new ServiceUnavailableException(
        'Checkout no disponible: STRIPE_SECRET_KEY no configurada',
      );
    }
    if (!this.client) {
      this.client = new Stripe(key, {
        apiVersion: '2026-12-16.endive',
        typescript: true,
      });
    }
    return this.client;
  }

  constructEvent(rawBody: Buffer | string, signature: string): Stripe.Event {
    const secret = this.config.get<string>('STRIPE_WEBHOOK_SECRET')?.trim();
    if (!secret) {
      throw new ServiceUnavailableException(
        'Webhook no disponible: STRIPE_WEBHOOK_SECRET no configurada',
      );
    }
    return this.getStripe().webhooks.constructEvent(rawBody, signature, secret);
  }

  async createCheckoutSession(params: {
    lineItems: Stripe.Checkout.SessionCreateParams.LineItem[];
    successUrl: string;
    cancelUrl: string;
    customerEmail: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Promise<Stripe.Checkout.Session> {
    return this.getStripe().checkout.sessions.create(
      {
        mode: 'payment',
        currency: 'mxn',
        // Stripe API 2026+: payment_method_types → allowed_payment_method_types filter
        allowed_payment_method_types: ['card'],
        customer_email: params.customerEmail,
        line_items: params.lineItems,
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
        metadata: params.metadata,
      },
      { idempotencyKey: params.idempotencyKey },
    );
  }

  async createRefund(params: {
    paymentIntentId: string;
    amountCents?: number;
    reason?: Stripe.RefundCreateParams.Reason;
    metadata?: Record<string, string>;
    idempotencyKey: string;
  }): Promise<Stripe.Refund> {
    this.logger.warn(
      `Creating Stripe refund for PI ${params.paymentIntentId}` +
        (params.amountCents != null ? ` amount=${params.amountCents}` : ' (full)') +
        ` idempotency=${params.idempotencyKey}`,
    );
    return this.getStripe().refunds.create(
      {
        payment_intent: params.paymentIntentId,
        ...(params.amountCents != null ? { amount: params.amountCents } : {}),
        ...(params.reason ? { reason: params.reason } : {}),
        metadata: params.metadata,
      },
      { idempotencyKey: params.idempotencyKey },
    );
  }

  private getSecretKey(): string | undefined {
    const key = this.config.get<string>('STRIPE_SECRET_KEY')?.trim();
    return key || undefined;
  }
}
