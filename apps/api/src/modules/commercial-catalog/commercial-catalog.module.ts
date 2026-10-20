import { Module } from '@nestjs/common';
import { CommercialCatalogService } from './commercial-catalog.service';
import { CommercialCatalogAdminGuard, CommercialCatalogController, StorefrontCatalogController } from './commercial-catalog.controller';

@Module({ providers: [CommercialCatalogService, CommercialCatalogAdminGuard], controllers: [CommercialCatalogController, StorefrontCatalogController] })
export class CommercialCatalogModule {}
