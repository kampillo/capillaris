import { Module } from '@nestjs/common';
import { StoreAdminGuard, StoreController } from './store.controller';
import { StoreService } from './store.service';
import { StoreInventoryService } from './store-inventory.service';

@Module({
  controllers: [StoreController],
  providers: [StoreService, StoreInventoryService, StoreAdminGuard],
  exports: [StoreService, StoreInventoryService],
})
export class StoreModule {}
