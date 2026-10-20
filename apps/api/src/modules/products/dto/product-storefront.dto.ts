import { OmitType } from "@nestjs/swagger";
import { IsInt, IsUUID, Max, Min } from "class-validator";
import { SaveCommercialProductDto } from "../../commercial-catalog/dto/save-commercial-product.dto";
export class ProductStorefrontDto extends OmitType(SaveCommercialProductDto, [
  "name",
  "sku",
  "description",
  "image",
  "presentation",
  "kind",
  "version",
  "components",
] as const) {}
export class ProductComponentDto {
  @IsUUID() productId: string;
  @IsInt() @Min(1) @Max(1000) quantity: number;
}
