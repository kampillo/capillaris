import {
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  BadRequestException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { StripeWebhookService } from './stripe-webhook.service';

@ApiExcludeController()
@Controller('webhooks')
export class StripeWebhookController {
  constructor(private readonly webhooks: StripeWebhookService) {}

  @Public()
  @Post('stripe')
  @HttpCode(200)
  async handleStripe(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('stripe-signature') signature?: string,
  ) {
    if (!signature) {
      throw new BadRequestException('Falta encabezado stripe-signature');
    }
    const rawBody = req.rawBody;
    if (!rawBody || !Buffer.isBuffer(rawBody)) {
      throw new BadRequestException(
        'Cuerpo raw no disponible para verificar la firma de Stripe',
      );
    }
    return this.webhooks.handleRawEvent(rawBody, signature);
  }
}
