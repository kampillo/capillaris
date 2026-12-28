import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StoreService } from './store.service';
import {
  CreateStoreOrderDto,
  RefundStoreOrderDto,
  ShipStoreOrderDto,
  StoreOrderListQueryDto,
  UpdateStoreSettingsDto,
} from './dto/store.dto';

/** Same clinical-role exclusion as commercial catalog admin writes. */
@Injectable()
export class StoreAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const user = context.switchToHttp().getRequest().user;
    if (
      !user?.id ||
      !Array.isArray(user.roles) ||
      user.roles.some((r: string) =>
        ['nurse', 'treatment_staff'].includes(r),
      ) ||
      !user.roles.some((r: string) =>
        ['admin', 'inventory_manager'].includes(r),
      )
    )
      throw new ForbiddenException();
    return true;
  }
}

@ApiTags('store')
@ApiBearerAuth()
@Controller('store')
export class StoreController {
  constructor(private readonly store: StoreService) {}

  @Get('settings')
  @Roles('admin', 'inventory_manager', 'receptionist')
  getSettings() {
    return this.store.getSettings();
  }

  @Put('settings')
  @Roles('admin', 'inventory_manager')
  @UseGuards(StoreAdminGuard)
  updateSettings(
    @Body() dto: UpdateStoreSettingsDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.store.updateSettings(dto, userId);
  }

  @Get('orders')
  @Roles('admin', 'inventory_manager', 'receptionist')
  listOrders(@Query() query: StoreOrderListQueryDto) {
    return this.store.listOrders(query.page, query.pageSize, query.status);
  }

  @Get('orders/:id')
  @Roles('admin', 'inventory_manager', 'receptionist')
  getOrder(@Param('id') id: string) {
    return this.store.getOrder(id);
  }

  /** Admin/test path; Stripe webhook will call the same service in Step 3. */
  @Post('orders')
  @Roles('admin', 'inventory_manager')
  @UseGuards(StoreAdminGuard)
  createOrder(
    @Body() dto: CreateStoreOrderDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.store.createPaidOrder(dto, userId);
  }

  @Post('orders/:id/ship')
  @Roles('admin', 'inventory_manager', 'receptionist')
  ship(
    @Param('id') id: string,
    @Body() dto: ShipStoreOrderDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.store.shipOrder(id, dto, userId);
  }

  @Post('orders/:id/deliver')
  @Roles('admin', 'inventory_manager', 'receptionist')
  deliver(@Param('id') id: string, @CurrentUser('id') userId: string) {
    return this.store.markDelivered(id, userId);
  }

  @Post('orders/:id/refund')
  @Roles('admin', 'inventory_manager')
  @UseGuards(StoreAdminGuard)
  refund(
    @Param('id') id: string,
    @Body() dto: RefundStoreOrderDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.store.refundOrder(id, dto, userId);
  }

  @Patch('orders/:id/refund')
  @Roles('admin', 'inventory_manager')
  @UseGuards(StoreAdminGuard)
  refundPatch(
    @Param('id') id: string,
    @Body() dto: RefundStoreOrderDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.store.refundOrder(id, dto, userId);
  }
}
