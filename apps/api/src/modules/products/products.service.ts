import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { CreateProductDto } from "./dto/create-product.dto";
import { UpdateProductDto } from "./dto/update-product.dto";
import { validateCommercialContent } from "../commercial-catalog/commercial-catalog.policy";

export const productInclude = {
  category: true,
  stockBalance: true,
  commercialListing: true,
  kitComponents: {
    include: { component: { include: { commercialListing: true } } },
    orderBy: { componentId: "asc" as const },
  },
} as const;
@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}
  async create(dto: CreateProductDto, userId?: string) {
    return this.save(undefined, dto, userId);
  }
  async update(id: string, dto: UpdateProductDto, userId?: string) {
    return this.save(id, dto, userId);
  }
  private async save(
    id: string | undefined,
    dto: CreateProductDto | UpdateProductDto,
    userId?: string,
  ) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(20261020,1)::text`;
          if (id)
            await tx.$queryRaw`SELECT id FROM products WHERE id=${id}::uuid FOR UPDATE`;
          const old = id
            ? await tx.product.findUnique({
                where: { id },
                include: { commercialListing: true },
              })
            : null;
          if (id && !old) throw new NotFoundException("Producto no disponible");
          if (old?.commercialListing && dto.version !== old.version)
            throw new ConflictException(
              "El producto cambió; recarga antes de guardar",
            );
          if (old && dto.version !== undefined && dto.version !== old.version)
            throw new ConflictException(
              "El producto cambió; recarga antes de guardar",
            );
          if (old && dto.kind !== undefined && dto.kind !== old.kind)
            throw new BadRequestException(
              "El tipo es estable; crea otro producto",
            );
          const kind = old?.kind || dto.kind || "product";
          const components = dto.components;
          if (kind !== "kit" && components?.length)
            throw new BadRequestException("Solo los kits admiten componentes");
          if (
            components &&
            new Set(components.map((c) => c.productId)).size !==
              components.length
          )
            throw new BadRequestException("Hay componentes repetidos");
          if (components?.some((c) => c.productId === id))
            throw new BadRequestException(
              "Un kit no puede incluirse a sí mismo",
            );
          if (kind === "kit" && dto.isMedicine)
            throw new BadRequestException(
              "Un kit virtual no se clasifica como medicamento",
            );
          const presentationChanges =
            old &&
            ["stockUnit", "content", "unit", "sku", "presentation"].some(
              (field) =>
                (dto as any)[field] !== undefined &&
                String((dto as any)[field] ?? "") !==
                  String((old as any)[field] ?? ""),
            );
          if (
            presentationChanges &&
            ((await tx.deliveryLine.count({ where: { productId: id } })) ||
              (await tx.prescriptionItem.count({
                where: { productId: id, fulfillmentQuantity: { not: null } },
              })))
          )
            throw new BadRequestException(
              "Esta presentación tiene entregas u objetivos autorizados; crea otro producto",
            );
          const {
            storefront,
            components: ignored,
            version,
            initialStock,
            initialStockReason,
            ...data
          } = dto as CreateProductDto;
          const hasStore = !!storefront || !!old?.commercialListing;
          if (
            hasStore &&
            old &&
            !old.commercialListing &&
            ((await tx.stockBalance.findUnique({
              where: { productId: old.id },
            })) ||
              (await tx.stockMovement.count({ where: { productId: old.id } })))
          )
            throw new BadRequestException(
              "No se puede reutilizar inventario anterior para esta ficha sin inicializar",
            );
          if (initialStock && kind === "kit")
            throw new BadRequestException(
              "Los kits virtuales no tienen existencias propias",
            );
          if (
            initialStock &&
            hasStore &&
            old?.commercialListing?.inventoryState === "uninitialized" &&
            !(
              storefront &&
              (storefront as { inventoryState?: string }).inventoryState ===
                "initialized"
            )
          )
            throw new BadRequestException(
              "Marca el inventario como inicializado antes de cargar existencias",
            );
          const product = id
            ? await tx.product.update({
                where: { id },
                data: {
                  ...data,
                  version: { increment: 1 },
                  updatedBy: userId,
                } as any,
              })
            : await tx.product.create({
                data: { ...data, kind, createdBy: userId } as any,
              });
          if (components) {
            const children = await tx.product.findMany({
              where: { id: { in: components.map((c) => c.productId) } },
              include: {
                stockBalance: true,
                _count: { select: { stockMovements: true } },
              },
            });
            if (
              children.length !== components.length ||
              children.some(
                (c) =>
                  c.kind !== "product" ||
                  c.stockBalance ||
                  c._count.stockMovements > 0,
              )
            )
              throw new BadRequestException(
                "Usa productos individuales existentes como componentes",
              );
            await tx.productKitComponent.deleteMany({
              where: { kitId: product.id },
            });
            if (components.length)
              await tx.productKitComponent.createMany({
                data: components.map((c) => ({
                  kitId: product.id,
                  componentId: c.productId,
                  quantity: c.quantity,
                })),
              });
          }
            const previousProfile = old?.commercialListing;
          const storefrontFields = [
            "publicId",
            "category",
            "contents",
            "usage",
            "cautions",
            "reviewNote",
            "width",
            "height",
            "gallery",
            "publication",
            "featured",
            "sortOrder",
            "sanitaryLegend",
            "sanitaryRegistry",
            "advertisingPermit",
            "requiresWarningAck",
            "priceState",
            "inventoryState",
          ] as const;
          const effective =
            storefront ||
            (previousProfile
              ? (Object.fromEntries(
                  storefrontFields.map((k) => [k, (previousProfile as any)[k]]),
                ) as unknown as NonNullable<CreateProductDto["storefront"]>)
              : undefined);
          if (effective) {
            if (
              old?.commercialListing &&
              effective.publicId !== old.commercialListing.publicId
            )
              throw new BadRequestException("La referencia pública es estable");
            const children = await tx.productKitComponent.findMany({
              where: { kitId: product.id },
              include: { component: { include: { commercialListing: true } } },
            });
            if (
              product.kind === "kit" &&
              (!children.length ||
                (effective.publication === "published" &&
                  children.some(
                    (c) =>
                      !c.component.isActive ||
                      c.component.commercialListing?.publication !==
                        "published",
                  )))
            )
              throw new BadRequestException(
                "El kit requiere componentes individuales; para publicarlo deben estar publicados y activos",
              );
            const policy = {
              ...effective,
              name: product.name,
              sku: product.sku || undefined,
              description: product.description || "",
              image: product.imageUrl || "",
              presentation: product.presentation || "",
              kind: product.kind,
              components: children.map((c) => ({
                publicId:
                  c.component.commercialListing?.publicId || c.component.id,
                quantity: c.quantity,
              })),
            };
            validateCommercialContent(policy, [
              "https://www.capillaris.com.mx",
              "https://capillaris-landing.vercel.app",
            ]);

            let priceState =
              effective.priceState ||
              previousProfile?.priceState ||
              "pending";
            if (priceState === "confirmed" && product.unitPrice == null) {
              throw new BadRequestException(
                "Confirma un precio MXN antes de marcar el precio como confirmado",
              );
            }
            if (
              priceState !== "confirmed" &&
              product.unitPrice != null &&
              Number(product.unitPrice) >= 0 &&
              effective.priceState !== "pending"
            ) {
              priceState = "confirmed";
            }

            const inventoryState =
              effective.inventoryState ||
              previousProfile?.inventoryState ||
              "uninitialized";

            const profile = {
              publicId: effective.publicId,
              category: effective.category,
              contents: effective.contents,
              usage: effective.usage,
              cautions: effective.cautions,
              reviewNote: effective.reviewNote ?? null,
              width: effective.width,
              height: effective.height,
              gallery: effective.gallery.map((g) => ({ ...g })),
              publication: effective.publication,
              featured: effective.featured,
              sortOrder: effective.sortOrder,
              sanitaryLegend: effective.sanitaryLegend ?? null,
              sanitaryRegistry: effective.sanitaryRegistry ?? null,
              advertisingPermit: effective.advertisingPermit ?? null,
              requiresWarningAck: effective.requiresWarningAck ?? false,
              priceState,
              inventoryState,
              name: product.name,
              sku: product.sku,
              description: product.description || "",
              image: product.imageUrl || "",
              presentation: product.presentation || "",
              kind: product.kind,
              version: product.version,
            };
            await tx.commercialProduct.upsert({
              where: { productId: product.id },
              create: {
                ...profile,
                productId: product.id,
                sourceRows: [],
                createdBy: userId,
              },
              update: { ...profile, updatedBy: userId },
            });
          }

          // Auto-confirm commercial price when unitPrice is saved on a listed product.
          if (
            product.unitPrice != null &&
            (hasStore || old?.commercialListing) &&
            !storefront?.priceState
          ) {
            await tx.commercialProduct.updateMany({
              where: { productId: product.id, priceState: "pending" },
              data: { priceState: "confirmed", updatedBy: userId },
            });
          }

          // Absence remains absence. Explicit initial stock creates balance + movement.
          if (!id && initialStock && initialStock > 0) {
            if (hasStore) {
              await tx.commercialProduct.updateMany({
                where: { productId: product.id },
                data: { inventoryState: "initialized", updatedBy: userId },
              });
            }
            await tx.stockMovement.create({
              data: {
                productId: product.id,
                movementType: "entrada",
                reason: initialStockReason || "compra",
                quantity: initialStock,
                notes: "Stock inicial",
                createdBy: userId,
              },
            });
            await tx.stockBalance.create({
              data: { productId: product.id, currentQuantity: initialStock },
            });
          } else if (
            id &&
            initialStock &&
            initialStock > 0 &&
            hasStore &&
            old?.commercialListing?.inventoryState !== "initialized"
          ) {
            await tx.commercialProduct.updateMany({
              where: { productId: product.id },
              data: { inventoryState: "initialized", updatedBy: userId },
            });
            await tx.stockMovement.create({
              data: {
                productId: product.id,
                movementType: "entrada",
                reason: initialStockReason || "compra",
                quantity: initialStock,
                notes: "Stock inicial",
                createdBy: userId,
              },
            });
            await tx.stockBalance.upsert({
              where: { productId: product.id },
              update: { currentQuantity: { increment: initialStock } },
              create: {
                productId: product.id,
                currentQuantity: initialStock,
              },
            });
          }
          return tx.product.findUniqueOrThrow({
            where: { id: product.id },
            include: productInclude,
          });
        },
        { isolationLevel: "Serializable", timeout: 30000 },
      );
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        (["P2034", "P2002"].includes(e.code) ||
          (e.code === "P2010" &&
            ["40001", "40P01"].includes(String(e.meta?.code))))
      )
        throw new ConflictException(
          "El producto cambió o existe una identidad duplicada; recarga y revisa",
        );
      throw e;
    }
  }
  async findAll(
    page = 1,
    pageSize = 20,
    isMedicine?: boolean,
    search?: string,
    isActive?: boolean,
  ) {
    page = Math.max(1, Math.floor(Number(page) || 1));
    pageSize = Math.min(500, Math.max(1, Math.floor(Number(pageSize) || 20)));
    if (search && search.length > 100)
      throw new BadRequestException("Búsqueda demasiado larga");
    const where: Prisma.ProductWhereInput = {
      ...(isMedicine !== undefined && { isMedicine, kind: "product" }),
      ...(isActive !== undefined && { isActive }),
      ...(search?.trim() && {
        OR: [
          { name: { contains: search.trim(), mode: "insensitive" } },
          { sku: { contains: search.trim(), mode: "insensitive" } },
        ],
      }),
    };
    const [data, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { name: "asc" },
        include: productInclude,
      }),
      this.prisma.product.count({ where }),
    ]);
    return {
      data,
      meta: { total, page, pageSize, totalPages: Math.ceil(total / pageSize) },
    };
  }
  async findOne(id: string) {
    const p = await this.prisma.product.findUnique({
      where: { id },
      include: {
        ...productInclude,
        stockMovements: { orderBy: { createdAt: "desc" }, take: 10 },
      },
    });
    if (!p) throw new NotFoundException("Producto no disponible");
    return p;
  }
  async componentOptions() {
    return this.prisma.product.findMany({
      where: {
        kind: "product",
        isActive: true,
        stockBalance: { is: null },
        stockMovements: { none: {} },
      },
      select: {
        id: true,
        name: true,
        presentation: true,
        commercialListing: { select: { publicId: true, publication: true } },
      },
      orderBy: { name: "asc" },
      take: 1000,
    });
  }
  async remove(id: string) {
    const p = await this.findOne(id);
    return this.update(id, { isActive: false, version: p.version });
  }
}
