import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SaveCommercialProductDto } from './dto/save-commercial-product.dto';
import { PUBLIC_CATEGORIES, assertCommercialImage, validateCommercialContent } from './commercial-catalog.policy';

export const commercialInclude = { components: { include: { component: true }, orderBy: { componentId: 'asc' as const } } } as const;
type RecordWithComponents = Prisma.CommercialProductGetPayload<{ include: typeof commercialInclude }>;

/** Explicit public projection: no spreads of database objects or clinical relations. */
export function publicCommercialProduct(row: RecordWithComponents) {
  return {
    id: row.publicId, name: row.name, category: row.category, presentation: row.presentation,
    description: row.description, contents: row.kind === 'kit' ? row.components.map(c => `${c.quantity > 1 ? `${c.quantity} × ` : ''}${c.component.name}${c.component.name.endsWith(c.component.presentation) ? '' : ` · ${c.component.presentation}`}`) : row.contents,
    usage: row.usage, cautions: row.cautions, reviewNote: row.reviewNote || undefined,
    image: row.image, width: row.width, height: row.height,
    gallery: (row.gallery as unknown as { src: string; label: string; width: number; height: number }[]).map(g => ({ src: g.src, label: g.label, width: g.width, height: g.height })),
    kind: row.kind, featured: row.featured, sortOrder: row.sortOrder,
    components: row.components.map(c => ({ id: c.component.publicId, quantity: c.quantity })),
    availability: { status: 'uninitialized' as const }, price: { status: 'pending' as const },
  };
}

@Injectable()
export class CommercialCatalogService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  private origins() {
    return ['https://www.capillaris.com.mx', 'https://capillaris-landing.vercel.app', ...this.config.get<string>('COMMERCIAL_MEDIA_ORIGINS', '').split(',').map(s => s.trim()).filter(Boolean)];
  }

  async storefront() {
    if (this.config.get<string>('COMMERCIAL_CATALOG_PUBLIC_ENABLED') !== 'true') throw new NotFoundException();
    const rows = await this.prisma.commercialProduct.findMany({ where: { publication: 'published' }, include: commercialInclude, orderBy: [{ sortOrder: 'asc' }, { publicId: 'asc' }] });
    // An unpublished component must not become public through a published kit.
    const visible = rows.filter(r => r.kind !== 'kit' || (r.components.length > 0 && r.components.every(c => c.component.publication === 'published' && c.component.kind === 'product')));
    let products: ReturnType<typeof publicCommercialProduct>[];
    try {
      products = visible.map(row => {
        assertCommercialImage(row.image, this.origins());
        const product = publicCommercialProduct(row);
        product.gallery.forEach(view => assertCommercialImage(view.src, this.origins()));
        return product;
      });
    } catch { throw new ServiceUnavailableException('Catálogo temporalmente no disponible'); }
    return { schemaVersion: 1, categories: PUBLIC_CATEGORIES, products, inventory: { status: 'uninitialized' }, prices: { status: 'pending' } };
  }

  async list(page: number, pageSize: number) {
    const [data, total] = await Promise.all([
      this.prisma.commercialProduct.findMany({ skip: (page - 1) * pageSize, take: pageSize, include: commercialInclude, orderBy: [{ sortOrder: 'asc' }, { publicId: 'asc' }] }),
      this.prisma.commercialProduct.count(),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  async options() {
    return this.prisma.commercialProduct.findMany({ where: { kind: 'product' }, select: { publicId: true, name: true, presentation: true, publication: true }, orderBy: { name: 'asc' }, take: 1000 });
  }

  async detail(publicId: string) {
    const row = await this.prisma.commercialProduct.findUnique({ where: { publicId }, include: commercialInclude });
    if (!row) throw new NotFoundException('Ficha no encontrada');
    return row;
  }

  async save(dto: SaveCommercialProductDto, actorId: string, publicId?: string) {
    validateCommercialContent(dto, this.origins());
    if (publicId && publicId !== dto.publicId) throw new BadRequestException('El identificador público es estable y no se puede cambiar');
    if (publicId && !dto.version) throw new BadRequestException('Falta la versión de la ficha');
    try { return await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(20261020, 1)::text`;
      const components = await tx.commercialProduct.findMany({ where: { publicId: { in: dto.components.map(c => c.publicId) } }, select: { id: true, publicId: true, kind: true, publication: true } });
      if (components.length !== dto.components.length || components.some(c => c.kind !== 'product')) throw new BadRequestException('Usa únicamente componentes individuales existentes');
      if (dto.publication === 'published' && components.some(c => c.publication !== 'published')) throw new BadRequestException('Publica primero los componentes del kit');
      const data = {
        sku: dto.sku?.trim() || null, name: dto.name.trim(), category: dto.category, presentation: dto.presentation.trim(),
        description: dto.description.trim(), contents: dto.contents, usage: dto.usage.trim(), cautions: dto.cautions,
        reviewNote: dto.reviewNote?.trim() || null, image: dto.image, width: dto.width, height: dto.height,
        gallery: dto.gallery.map(g => ({ src: g.src, label: g.label.trim(), width: g.width, height: g.height })),
        kind: dto.kind, publication: dto.publication, featured: dto.featured, sortOrder: dto.sortOrder,
      };
      let id: string;
      if (publicId) {
        const current = await tx.commercialProduct.findUnique({ where: { publicId }, select: { id: true, inventoryProductId: true, kind: true, sku: true, presentation: true, usedIn: { select: { kitId: true } } } });
        if (!current) throw new NotFoundException('Ficha no encontrada');
        if (dto.kind !== current.kind) throw new BadRequestException('El tipo de ficha es estable; crea otra ficha para cambiar entre producto y kit');
        if (current.inventoryProductId && (dto.kind !== 'product' || (dto.sku?.trim() || null) !== current.sku || dto.presentation.trim() !== current.presentation)) throw new BadRequestException('La identidad de una presentación vinculada a inventario no se cambia; crea otra ficha');
        if (dto.kind === 'kit' && current.usedIn.length) throw new BadRequestException('Un componente usado por otros kits no puede convertirse en kit');
        const changed = await tx.commercialProduct.updateMany({ where: { id: current.id, version: dto.version }, data: { ...data, version: { increment: 1 }, updatedBy: actorId } });
        if (changed.count !== 1) throw new ConflictException('La ficha cambió. Recarga antes de guardar para no sobrescribir otra edición');
        id = current.id;
        await tx.commercialKitComponent.deleteMany({ where: { kitId: id } });
      } else {
        const created = await tx.commercialProduct.create({ data: { ...data, publicId: dto.publicId, sourceRows: [], createdBy: actorId } });
        id = created.id;
      }
      if (components.length) await tx.commercialKitComponent.createMany({ data: dto.components.map(c => ({ kitId: id, componentId: components.find(p => p.publicId === c.publicId)!.id, quantity: c.quantity })) });
      return tx.commercialProduct.findUniqueOrThrow({ where: { id }, include: commercialInclude });
    }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code)) throw new ConflictException('El catálogo cambió o la identidad ya existe. Recarga y revisa antes de guardar');
      throw error;
    }
  }
}
