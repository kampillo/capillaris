import { Type } from "class-transformer";
import { IsArray, ArrayMaxSize, IsIn, ValidateNested } from "class-validator";
import {
  ProductStorefrontDto,
  ProductComponentDto,
} from "./product-storefront.dto";
import {
  IsOptional,
  IsString,
  IsUUID,
  IsBoolean,
  IsNumber,
  IsInt,
  Min,
  MaxLength,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";

export class UpdateProductDto {
  @ApiPropertyOptional({ example: "Minoxidil 5%" })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ example: "MIN-5-60", type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  sku?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string;

  @ApiPropertyOptional({ description: "Category UUID" })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ example: 60, type: Number, nullable: true })
  @IsOptional()
  @IsNumber()
  content?: number | null;

  @ApiPropertyOptional({ example: "ml" })
  @IsOptional()
  @IsString()
  unit?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  stockUnit?: string | null;

  @ApiPropertyOptional({ example: 350.0, type: Number, nullable: true })
  @IsOptional()
  @IsNumber()
  unitPrice?: number | null;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isMedicine?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  requiresPrescription?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @IsInt()
  @Min(0)
  minStockAlert?: number;

  @IsOptional() @IsIn(["product", "kit"]) kind?: string;
  @IsOptional() @IsString() @MaxLength(255) presentation?: string | null;
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProductComponentDto)
  components?: ProductComponentDto[];
  @IsOptional()
  @ValidateNested()
  @Type(() => ProductStorefrontDto)
  storefront?: ProductStorefrontDto;
}
