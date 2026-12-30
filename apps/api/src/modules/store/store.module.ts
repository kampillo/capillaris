import { Module } from '@nestjs/common';
import { StoreAdminGuard, StoreController } from './store.controller';
import { StoreService } from './store.service';
import { StoreInventoryService } from './store-inventory.service';
import { StripeService } from './stripe.service';
import { StorefrontCheckoutService } from './storefront-checkout.service';
import { StorefrontController } from './storefront.controller';
import { StripeWebhookService } from './stripe-webhook.service';
import { StripeWebhookController } from './stripe-webhook.controller';
import { StoreOrdersAliasController } from './store-orders-alias.controller';

@Module({
  controllers: [
    StoreController,
    StorefrontController,
    StripeWebhookController,
    StoreOrdersAliasController,
  ],
  providers: [
    StoreService,
    StoreInventoryService,
    StoreAdminGuard,
    StripeService,
    StorefrontCheckoutService,
    StripeWebhookService,
  ],
  exports: [StoreService, StoreInventoryService, StripeService],
})
export class StoreModule {}
