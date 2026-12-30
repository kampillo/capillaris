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
import { StoreInventoryService } from "../store/store-inventory.service";

export const commercialInclude = {
  product: {
    include: {
      // Required for standalone physical availability (inventoryState).
      commercialListing: true,
      stockBalance: true,
      kitComponents: {
        include: {
          component: {
            include: {
              commercialListing: true,
              stockBalance: true,
            },
          },
        },
        orderBy: { componentId: "asc" as const },
      },
    },
  },
} as const;

type Row = Prisma.CommercialProductGetPayload<{
  include: typeof commercialInclude;
}>;

function money(value: Prisma.Decimal | number | null | undefined) {
  if (value == null) return null;
  return Number(value);
}

export function publicPrice(row: Row) {
  const amount = money(row.product.unitPrice);
  if (row.priceState === "confirmed" && amount != null && amount >= 0) {
    return {
      status: "confirmed" as const,
      amount,
      currency: "MXN" as const,
    };
  }
  return { status: "pending" as const };
}

export async function publicAvailability(
  row: Row,
  inventory: StoreInventoryService,
  committedMap: Map<string, number>,
) {
  return inventory.availabilityForProduct(row.product, committedMap);
}

export function publicCommercialProduct(
  row: Row,
  availability: Awaited<ReturnType<StoreInventoryService["availabilityForProduct"]>>,
) {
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
    availability,
    price: publicPrice(row),
    sanitaryLegend: row.sanitaryLegend || null,
    sanitaryRegistry: row.sanitaryRegistry || null,
    advertisingPermit: row.advertisingPermit || null,
    requiresWarningAck: row.requiresWarningAck,
  };
}

@Injectable()
export class CommercialCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly inventory: StoreInventoryService,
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

    const stockProductIds = new Set<string>();
    for (const r of visible) {
      if (r.product.kind === "kit") {
        for (const c of r.product.kitComponents) stockProductIds.add(c.component.id);
      } else {
        stockProductIds.add(r.product.id);
      }
    }
    const committedMap = await this.inventory.committedByProductIds([
      ...stockProductIds,
    ]);

    try {
      const products = [];
      for (const r of visible) {
        assertCommercialImage(r.product.imageUrl || "", this.origins());
        const availability = await this.inventory.availabilityForProduct(
          r.product,
          committedMap,
        );
        const p = publicCommercialProduct(r, availability);
        p.gallery.forEach((g) => assertCommercialImage(g.src, this.origins()));
        products.push(p);
      }
      const anyConfirmed = products.some((p) => p.price.status === "confirmed");
      const anyInitialized = products.some(
        (p) => p.availability.status !== "uninitialized",
      );
      return {
        schemaVersion: 1,
        categories: PUBLIC_CATEGORIES,
        products,
        inventory: {
          status: anyInitialized ? ("ready" as const) : ("uninitialized" as const),
        },
        prices: {
          status: anyConfirmed ? ("ready" as const) : ("pending" as const),
        },
        settings: await this.publicSettings(),
      };
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      throw new ServiceUnavailableException(
        "Catálogo temporalmente no disponible",
      );
    }
  }

  private async publicSettings() {
    const row = await this.prisma.storeSettings.findUnique({ where: { id: 1 } });
    if (!row) {
      return {
        shippingFeeNationalMxn: null,
        shippingFeeLocalMxn: null,
        cutoffHour: 13,
        timezone: "America/Hermosillo",
        billingEmail: null,
        returnsContact: null,
        privacyPolicyUrl: null,
        holidays: [] as string[],
      };
    }
    return {
      shippingFeeNationalMxn:
        row.shippingFeeNationalMxn == null
          ? null
          : Number(row.shippingFeeNationalMxn),
      shippingFeeLocalMxn:
        row.shippingFeeLocalMxn == null
          ? null
          : Number(row.shippingFeeLocalMxn),
      cutoffHour: row.cutoffHour,
      timezone: row.timezone,
      billingEmail: row.billingEmail,
      returnsContact: row.returnsContact,
      privacyPolicyUrl: row.privacyPolicyUrl,
      holidays: Array.isArray(row.holidays) ? (row.holidays as string[]) : [],
    };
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
