import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

export type Availability =
  | { status: 'uninitialized' }
  | { status: 'available'; quantity: number }
  | { status: 'out_of_stock'; quantity: 0 };

@Injectable()
export class StoreInventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async committedByProductIds(productIds: string[], tx?: Tx) {
    if (!productIds.length) return new Map<string, number>();
    const db = tx ?? this.prisma;
    const rows = await db.stockCommitment.groupBy({
      by: ['productId'],
      where: { productId: { in: productIds }, status: 'active' },
      _sum: { quantity: true },
    });
    return new Map(rows.map((r) => [r.productId, r._sum.quantity ?? 0]));
  }

  onHandAvailable(onHand: number | null | undefined, committed: number): number {
    return Math.max(0, (onHand ?? 0) - committed);
  }

  /**
   * Available units for a product or kit.
   * Kits never own stock: availability is the min floor of component availability / required qty.
   */
  async availabilityForProduct(
    product: {
      id: string;
      kind: string;
      stockBalance?: { currentQuantity: number } | null;
      commercialListing?: { inventoryState: string } | null;
      kitComponents?: {
        quantity: number;
        component: {
          id: string;
          stockBalance?: { currentQuantity: number } | null;
          commercialListing?: { inventoryState: string } | null;
        };
      }[];
    },
    committedMap?: Map<string, number>,
    tx?: Tx,
  ): Promise<Availability> {
    if (product.kind === 'kit') {
      const components = product.kitComponents ?? [];
      if (!components.length) return { status: 'uninitialized' };
      const ids = components.map((c) => c.component.id);
      const committed =
        committedMap ?? (await this.committedByProductIds(ids, tx));
      let minKits = Number.POSITIVE_INFINITY;
      let anyInitialized = false;
      for (const c of components) {
        const state = c.component.commercialListing?.inventoryState;
        if (state !== 'initialized') continue;
        anyInitialized = true;
        const avail = this.onHandAvailable(
          c.component.stockBalance?.currentQuantity,
          committed.get(c.component.id) ?? 0,
        );
        minKits = Math.min(minKits, Math.floor(avail / c.quantity));
      }
      if (!anyInitialized) return { status: 'uninitialized' };
      const quantity = Number.isFinite(minKits) ? Math.max(0, minKits) : 0;
      return quantity > 0
        ? { status: 'available', quantity }
        : { status: 'out_of_stock', quantity: 0 };
    }

    if (product.commercialListing?.inventoryState !== 'initialized') {
      return { status: 'uninitialized' };
    }
    const committed =
      committedMap ??
      (await this.committedByProductIds([product.id], tx));
    const quantity = this.onHandAvailable(
      product.stockBalance?.currentQuantity,
      committed.get(product.id) ?? 0,
    );
    return quantity > 0
      ? { status: 'available', quantity }
      : { status: 'out_of_stock', quantity: 0 };
  }

  /** Expand kit lines into physical component quantities to commit/ship. */
  expandToComponentQuantities(
    lines: {
      productId: string;
      quantity: number;
      kind: string;
      kitComponents?: { componentId: string; quantity: number }[];
    }[],
  ): Map<string, number> {
    const needed = new Map<string, number>();
    for (const line of lines) {
      if (line.kind === 'kit') {
        for (const c of line.kitComponents ?? []) {
          needed.set(
            c.componentId,
            (needed.get(c.componentId) ?? 0) + c.quantity * line.quantity,
          );
        }
      } else {
        needed.set(line.productId, (needed.get(line.productId) ?? 0) + line.quantity);
      }
    }
    return needed;
  }

  /**
   * Reserve stock for a por_surtir order with row-level locks.
   * Throws if any component would oversell.
   */
  async commitForOrder(
    tx: Tx,
    orderId: string,
    lines: {
      productId: string;
      quantity: number;
      kind: string;
      kitComponents?: { componentId: string; quantity: number }[];
    }[],
  ) {
    const needed = this.expandToComponentQuantities(lines);
    const productIds = [...needed.keys()].sort();
    for (const productId of productIds) {
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE`;
      const listing = await tx.commercialProduct.findUnique({
        where: { productId },
        select: { inventoryState: true },
      });
      if (listing && listing.inventoryState !== 'initialized') {
        throw new BadRequestException(
          'Hay productos sin inventario inicializado; no se puede comprometer existencias',
        );
      }
      const balance = await tx.stockBalance.findUnique({ where: { productId } });
      const committed = await tx.stockCommitment.aggregate({
        where: { productId, status: 'active' },
        _sum: { quantity: true },
      });
      const available = this.onHandAvailable(
        balance?.currentQuantity,
        committed._sum.quantity ?? 0,
      );
      const qty = needed.get(productId)!;
      if (available < qty) {
        throw new BadRequestException(
          'Existencias insuficientes para comprometer el pedido',
        );
      }
      await tx.stockCommitment.create({
        data: {
          productId,
          storeOrderId: orderId,
          quantity: qty,
          status: 'active',
        },
      });
    }
  }

  /** On ship: write salida movements for committed components and mark fulfilled. */
  async fulfillCommitments(tx: Tx, orderId: string, userId?: string) {
    const commitments = await tx.stockCommitment.findMany({
      where: { storeOrderId: orderId, status: 'active' },
      orderBy: { productId: 'asc' },
    });
    for (const c of commitments) {
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${c.productId}::uuid FOR UPDATE`;
      const changed = await tx.stockBalance.updateMany({
        where: {
          productId: c.productId,
          currentQuantity: { gte: c.quantity },
        },
        data: { currentQuantity: { decrement: c.quantity } },
      });
      if (changed.count !== 1) {
        throw new BadRequestException(
          'Existencias insuficientes al confirmar el empaque',
        );
      }
      await tx.stockMovement.create({
        data: {
          productId: c.productId,
          movementType: 'salida',
          reason: 'venta_tienda',
          quantity: c.quantity,
          relatedEntityType: 'store_order',
          relatedEntityId: orderId,
          notes: 'Salida por pedido de tienda en línea',
          createdBy: userId,
        },
      });
      await tx.stockCommitment.update({
        where: { id: c.id },
        data: { status: 'fulfilled', fulfilledAt: new Date() },
      });
    }
  }

  /**
   * Release commitments (refund/cancel).
   * If sealedReturn is true and commitments were already fulfilled, return stock via entrada.
   */
  async releaseCommitments(
    tx: Tx,
    orderId: string,
    opts: { sealedReturn?: boolean; userId?: string } = {},
  ) {
    const active = await tx.stockCommitment.findMany({
      where: { storeOrderId: orderId, status: 'active' },
    });
    for (const c of active) {
      await tx.stockCommitment.update({
        where: { id: c.id },
        data: { status: 'released', releasedAt: new Date() },
      });
    }

    if (!opts.sealedReturn) return;

    const fulfilled = await tx.stockCommitment.findMany({
      where: { storeOrderId: orderId, status: 'fulfilled' },
    });
    for (const c of fulfilled) {
      await tx.stockBalance.upsert({
        where: { productId: c.productId },
        update: { currentQuantity: { increment: c.quantity } },
        create: { productId: c.productId, currentQuantity: c.quantity },
      });
      await tx.stockMovement.create({
        data: {
          productId: c.productId,
          movementType: 'entrada',
          reason: 'devolucion',
          quantity: c.quantity,
          relatedEntityType: 'store_order',
          relatedEntityId: orderId,
          notes: 'Devolución sellada de pedido de tienda',
          createdBy: opts.userId,
        },
      });
      await tx.stockCommitment.update({
        where: { id: c.id },
        data: { status: 'released', releasedAt: new Date() },
      });
    }
  }
}
