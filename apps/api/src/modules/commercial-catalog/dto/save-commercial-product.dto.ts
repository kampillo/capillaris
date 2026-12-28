import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export const COMMERCIAL_CATEGORIES = ['shampoocapilar', 'locioncapilar', 'capsulasorales', 'suplementoalimenticio', 'kits'] as const;

export class CommercialImageDto {
  @IsString() @MaxLength(1000) src: string;
  @IsString() @IsNotEmpty() @MaxLength(100) label: string;
  @IsInt() @Min(1) @Max(8000) width: number;
  @IsInt() @Min(1) @Max(8000) height: number;
}
export class CommercialComponentDto {
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(80) publicId: string;
  @IsInt() @Min(1) @Max(1000) quantity: number;
}
/** Full replacement of commercial content only. Inventory and prices are not writable. */
export class SaveCommercialProductDto {
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(80) publicId: string;
  @IsOptional() @IsString() @MaxLength(50) sku?: string;
  @IsString() @IsNotEmpty() @MaxLength(255) name: string;
  @IsIn(COMMERCIAL_CATEGORIES) category: string;
  @IsString() @IsNotEmpty() @MaxLength(255) presentation: string;
  @IsString() @IsNotEmpty() @MaxLength(10000) description: string;
  @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(500, { each: true }) contents: string[];
  @IsString() @IsNotEmpty() @MaxLength(10000) usage: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(1000, { each: true }) cautions: string[];
  @IsOptional() @IsString() @MaxLength(2000) reviewNote?: string;
  @IsString() @MaxLength(500) image: string;
  @IsInt() @Min(1) @Max(8000) width: number;
  @IsInt() @Min(1) @Max(8000) height: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => CommercialImageDto) gallery: CommercialImageDto[];
  @IsIn(['product', 'kit']) kind: string;
  @IsIn(['draft', 'published', 'archived']) publication: string;
  @IsBoolean() featured: boolean;
  @IsInt() @Min(0) @Max(100000) sortOrder: number;
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CommercialComponentDto) components: CommercialComponentDto[];
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsOptional() @IsString() @MaxLength(10000) sanitaryLegend?: string | null;
  @IsOptional() @IsString() @MaxLength(120) sanitaryRegistry?: string | null;
  @IsOptional() @IsString() @MaxLength(120) advertisingPermit?: string | null;
  @IsOptional() @IsBoolean() requiresWarningAck?: boolean;
  /** Confirm published MXN price when provided with a positive unit price on the product. */
  @IsOptional() @IsIn(['pending', 'confirmed']) priceState?: string;
  /** Mark inventory as initialized so stock movements are allowed. */
  @IsOptional() @IsIn(['uninitialized', 'initialized']) inventoryState?: string;
}

export class CommercialListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 100;
}
