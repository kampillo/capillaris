import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import {
  PUBLIC_CATEGORIES,
  assertCommercialImage,
} from "./commercial-catalog.policy";
export const commercialInclude = {
  product: {
    include: {
      kitComponents: {
        include: { component: { include: { commercialListing: true } } },
        orderBy: { componentId: "asc" as const },
      },
    },
  },
} as const;
type Row = Prisma.CommercialProductGetPayload<{
  include: typeof commercialInclude;
}>;
export function publicCommercialProduct(row: Row) {
  const p = row.product;
  return {
    id: row.publicId,
    name: p.name,
    category: row.category,
    presentation: p.presentation || "",
    description: p.description || "",
    contents:
      p.kind === "kit"
        ? p.kitComponents.map(
            (c) =>
              `${c.quantity > 1 ? `${c.quantity} × ` : ""}${c.component.name}${c.component.name.endsWith(c.component.presentation || "") ? "" : ` · ${c.component.presentation || ""}`}`,
          )
        : row.contents,
    usage: row.usage,
    cautions: row.cautions,
    reviewNote: row.reviewNote || undefined,
    image: p.imageUrl || "",
    width: row.width,
    height: row.height,
    gallery: (
      row.gallery as unknown as {
        src: string;
        label: string;
        width: number;
        height: number;
      }[]
    ).map((g) => ({
      src: g.src,
      label: g.label,
      width: g.width,
      height: g.height,
    })),
    kind: p.kind,
    featured: row.featured,
    sortOrder: row.sortOrder,
    components: p.kitComponents.map((c) => ({
      id: c.component.commercialListing!.publicId,
      quantity: c.quantity,
    })),
    availability: { status: "uninitialized" as const },
    price: { status: "pending" as const },
  };
}
@Injectable()
export class CommercialCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}
  private origins() {
    return [
      "https://www.capillaris.com.mx",
      "https://capillaris-landing.vercel.app",
      ...this.config
        .get<string>("COMMERCIAL_MEDIA_ORIGINS", "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ];
  }
  async storefront() {
    if (this.config.get<string>("COMMERCIAL_CATALOG_PUBLIC_ENABLED") !== "true")
      throw new NotFoundException();
    const rows = await this.prisma.commercialProduct.findMany({
      where: { publication: "published", product: { isActive: true } },
      include: commercialInclude,
      orderBy: [{ sortOrder: "asc" }, { publicId: "asc" }],
    });
    const visible = rows.filter(
      (r) =>
        r.product.kind !== "kit" ||
        (r.product.kitComponents.length > 0 &&
          r.product.kitComponents.every(
            (c) =>
              c.component.kind === "product" &&
              c.component.isActive &&
              c.component.commercialListing?.publication === "published",
          )),
    );
    try {
      const products = visible.map((r) => {
        assertCommercialImage(r.product.imageUrl || "", this.origins());
        const p = publicCommercialProduct(r);
        p.gallery.forEach((g) => assertCommercialImage(g.src, this.origins()));
        return p;
      });
      return {
        schemaVersion: 1,
        categories: PUBLIC_CATEGORIES,
        products,
        inventory: { status: "uninitialized" },
        prices: { status: "pending" },
      };
    } catch {
      throw new ServiceUnavailableException(
        "Catálogo temporalmente no disponible",
      );
    }
  }
  async list(page: number, pageSize: number) {
    const [data, total] = await Promise.all([
      this.prisma.commercialProduct.findMany({
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: commercialInclude,
        orderBy: [{ sortOrder: "asc" }, { publicId: "asc" }],
      }),
      this.prisma.commercialProduct.count(),
    ]);
    return { data, meta: { page, pageSize, total } };
  }
  async options() {
    return this.prisma.commercialProduct.findMany({
      where: { kind: "product" },
      select: {
        productId: true,
        publicId: true,
        name: true,
        presentation: true,
        publication: true,
      },
      orderBy: { name: "asc" },
      take: 1000,
    });
  }
  async detail(publicId: string) {
    const row = await this.prisma.commercialProduct.findUnique({
      where: { publicId },
      include: commercialInclude,
    });
    if (!row) throw new NotFoundException("Ficha no encontrada");
    return row;
  }
}
