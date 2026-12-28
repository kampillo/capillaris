import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class StorefrontCheckoutCustomerDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  fullName: string;

  @ApiProperty()
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  phone: string;
}

export class StorefrontCheckoutShippingDto {
  @ApiProperty({ enum: ['hermosillo_local', 'mexico_national'] })
  @IsIn(['hermosillo_local', 'mexico_national'])
  zone: 'hermosillo_local' | 'mexico_national';

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  addressLine1: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  addressLine2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  neighborhood?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  state: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  postalCode: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class StorefrontCheckoutItemDto {
  /** Commercial publicId or Product UUID */
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  productId: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(100)
  quantity: number;
}

export class CreateCheckoutSessionDto {
  @ValidateNested()
  @Type(() => StorefrontCheckoutCustomerDto)
  customer: StorefrontCheckoutCustomerDto;

  @ValidateNested()
  @Type(() => StorefrontCheckoutShippingDto)
  shipping: StorefrontCheckoutShippingDto;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => StorefrontCheckoutItemDto)
  items: StorefrontCheckoutItemDto[];

  @IsBoolean()
  warningsAccepted: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresInvoice?: boolean;

  @IsUrl({ require_tld: false })
  @MaxLength(2000)
  successUrl: string;

  @IsUrl({ require_tld: false })
  @MaxLength(2000)
  cancelUrl: string;
}

export class AdminStripeRefundDto {
  @ApiPropertyOptional({ description: 'Partial refund amount in MXN' })
  @IsOptional()
  @Type(() => Number)
  amountMxn?: number;

  @ApiPropertyOptional({
    description: 'Return sealed/unopened stock to inventory',
  })
  @IsOptional()
  @IsBoolean()
  restockSealed?: boolean;

  /** Legacy alias used by Pedidos Tienda UI */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  sealedReturn?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}
