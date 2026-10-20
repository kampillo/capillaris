import { Type } from "class-transformer";
import { IsArray, ArrayMaxSize, IsIn, ValidateNested } from "class-validator";
import {
  ProductStorefrontDto,
  ProductComponentDto,
} from "./product-storefront.dto";
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  IsBoolean,
  IsNumber,
  IsInt,
  Min,
  MaxLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class CreateProductDto {
  @ApiProperty({ example: "Minoxidil 5%" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({ example: "MIN-5-60" })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  sku?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string;

  @ApiPropertyOptional({ description: "Category UUID" })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ example: 60 })
  @IsOptional()
  @IsNumber()
  content?: number;

  @ApiPropertyOptional({ example: "ml" })
  @IsOptional()
  @IsString()
  unit?: string;

  @ApiPropertyOptional({
    description:
      "Unidad física de stock: frasco, caja, pieza…; independiente del contenido",
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  stockUnit?: string;

  @ApiPropertyOptional({ example: 350.0 })
  @IsOptional()
  @IsNumber()
  unitPrice?: number;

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

  @ApiPropertyOptional({
    example: 10,
    description: "Stock inicial; si > 0 genera un movimiento de entrada",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  initialStock?: number;

  @ApiPropertyOptional({
    example: "compra",
    description: "Razón del movimiento de stock inicial",
  })
  @IsOptional()
  @IsString()
  initialStockReason?: string;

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
