import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { StorefrontCheckoutService } from './storefront-checkout.service';
import { CreateCheckoutSessionDto } from './dto/storefront-checkout.dto';

@ApiTags('storefront')
@Controller('storefront')
export class StorefrontController {
  constructor(private readonly checkout: StorefrontCheckoutService) {}

  @Public()
  @Get('settings')
  @Header('Cache-Control', 'no-store')
  getSettings() {
    return this.checkout.getPublicSettings();
  }

  @Public()
  @Post('checkout-sessions')
  @HttpCode(201)
  createCheckoutSession(@Body() dto: CreateCheckoutSessionDto) {
    return this.checkout.createCheckoutSession(dto);
  }

  @Public()
  @Get('checkout-sessions/:sessionId')
  @Header('Cache-Control', 'no-store')
  getCheckoutSession(@Param('sessionId') sessionId: string) {
    return this.checkout.getCheckoutSession(sessionId);
  }
}
