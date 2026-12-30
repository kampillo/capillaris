import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateStoreSettingsDto {
  @ApiPropertyOptional({
    example: 199,
    description: 'Null = tarifa por confirmar (checkout cobra 0 MXN con etiqueta)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsNumber()
  @Min(0)
  shippingFeeNationalMxn?: number | null;

  @ApiPropertyOptional({ example: 80 })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsNumber()
  @Min(0)
  shippingFeeLocalMxn?: number | null;

  @ApiPropertyOptional({ example: 13 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  cutoffHour?: number;

  @ApiPropertyOptional({ example: 'America/Hermosillo' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, v) => v != null && v !== '')
  @IsEmail()
  @MaxLength(255)
  billingEmail?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  returnsContact?: string | null;

  @ApiPropertyOptional({ example: 'https://www.capillaris.com.mx/aviso-de-privacidad' })
  @IsOptional()
  @ValidateIf((_, v) => v != null && v !== '')
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(500)
  privacyPolicyUrl?: string | null;

  @ApiPropertyOptional({ type: [String], example: ['2026-12-25'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    each: true,
    message: 'Cada festivo debe ser una fecha YYYY-MM-DD',
  })
  holidays?: string[];
}

export class StoreOrderLineInputDto {
  @IsUUID()
  productId: string;

  @IsInt()
  @Min(1)
  @Max(1000)
  quantity: number;

  @IsNumber()
  @Min(0)
  unitPrice: number;
}

export class UpsertStoreCustomerDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  nombre: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  apellido?: string;

  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  addressLine1?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  addressLine2?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;
}

/** Internal/admin creation of a paid→por_surtir order (Stripe webhook will use this in Step 3). */
export class CreateStoreOrderDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  idempotencyKey: string;

  @ValidateNested()
  @Type(() => UpsertStoreCustomerDto)
  customer: UpsertStoreCustomerDto;

  @IsIn(['national', 'local'])
  shippingType: 'national' | 'local';

  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingFee?: number;

  @IsOptional()
  @IsBoolean()
  invoiceRequested?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  stripeSessionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  stripePaymentIntentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => StoreOrderLineInputDto)
  lines: StoreOrderLineInputDto[];
}

export class ShipStoreOrderDto {
  @ApiPropertyOptional({
    description:
      'Guía de rastreo. Obligatoria para envío nacional; opcional para entrega local.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  trackingNumber?: string;
}

export class RefundStoreOrderDto {
  @IsOptional()
  @IsBoolean()
  sealedReturn?: boolean;

  @ApiPropertyOptional({
    description: 'Return sealed/unopened units to inventory (alias of sealedReturn)',
  })
  @IsOptional()
  @IsBoolean()
  restockSealed?: boolean;

  @ApiPropertyOptional({ description: 'Partial refund amount in MXN' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  amountMxn?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class StoreOrderListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;

  @IsOptional()
  @IsIn(['paid', 'por_surtir', 'enviado', 'entregado', 'reembolsado'])
  status?: string;
}
