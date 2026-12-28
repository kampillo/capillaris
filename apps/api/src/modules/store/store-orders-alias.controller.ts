import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StoreAdminGuard } from './store.controller';
import { StoreService } from './store.service';
import { AdminStripeRefundDto } from './dto/storefront-checkout.dto';

/** Alias path from Step 3 spec: POST /api/v1/store-orders/:id/refund */
@ApiTags('store-orders')
@ApiBearerAuth()
@Controller('store-orders')
export class StoreOrdersAliasController {
  constructor(private readonly store: StoreService) {}

  @Post(':id/refund')
  @Roles('admin', 'inventory_manager')
  @UseGuards(StoreAdminGuard)
  refund(
    @Param('id') id: string,
    @Body() dto: AdminStripeRefundDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.store.refundOrder(id, dto, userId);
  }
}
