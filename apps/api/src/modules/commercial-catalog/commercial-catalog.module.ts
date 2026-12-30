import { Module } from '@nestjs/common';
import { CommercialCatalogService } from './commercial-catalog.service';
import {
  CommercialCatalogAdminGuard,
  CommercialCatalogController,
  StorefrontCatalogController,
} from './commercial-catalog.controller';
import { StoreModule } from '../store/store.module';

@Module({
  imports: [StoreModule],
  providers: [CommercialCatalogService, CommercialCatalogAdminGuard],
  controllers: [CommercialCatalogController, StorefrontCatalogController],
})
export class CommercialCatalogModule {}
