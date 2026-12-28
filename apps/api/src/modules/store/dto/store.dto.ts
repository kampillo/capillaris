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
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateStoreSettingsDto {
  @ApiProperty({ example: 199 })
  @IsNumber()
  @Min(0)
  shippingFeeNationalMxn: number;

  @ApiProperty({ example: 80 })
  @IsNumber()
  @Min(0)
  shippingFeeLocalMxn: number;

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
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  trackingNumber: string;
}

export class RefundStoreOrderDto {
  @IsOptional()
  @IsBoolean()
  sealedReturn?: boolean;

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
