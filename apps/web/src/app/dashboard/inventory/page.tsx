"use client";

import { QueryFeedback } from "@/components/clinic/form-layout";

import { useState } from "react";
import Link from "next/link";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Package,
  ArrowRightLeft,
  Pencil,
  PackagePlus,
  Eye,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useProducts,
  useUpdateProduct,
  useDeleteProduct,
  useLowStock,
  type Product,
} from "@/hooks/use-inventory";
import { ProductMasterForm } from "@/components/inventory/product-master-form";
import { StockMovementForm } from "@/components/inventory/stock-movement-form";
import { useHasRole } from "@/hooks/use-has-role";

export default function InventoryPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [stockSaving, setStockSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [editTarget, setEditTarget] = useState<Product | null>(null);
  const [stockTarget, setStockTarget] = useState<Product | null>(null);
  const canManageProducts = useHasRole("admin", "inventory_manager");

  const { data, isLoading, error, refetch } = useProducts(page, 20, { search });
  const { data: lowStock } = useLowStock();
  const updateMutation = useUpdateProduct();
  const deleteMutation = useDeleteProduct();

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteMutation.mutateAsync(deleteTarget.id);
      setDeleteTarget(null);
    } catch {
      /* Shown in the dialog. */
    }
  };

  const products = data?.data || [];
  const meta = data?.meta;
  const lowStockCount = lowStock?.length ?? 0;

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-2xl font-bold tracking-tight">Productos</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {meta
              ? `${meta.total} productos registrados`
              : "Gestión de inventario y productos"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {canManageProducts && (
            <Button variant="outline" className="h-10" asChild>
              <Link href="/dashboard/catalog">Catálogo de tienda</Link>
            </Button>
          )}
          <Button variant="outline" className="h-10" asChild>
            <Link href="/dashboard/inventory/movements">
              <ArrowRightLeft className="mr-2 h-4 w-4" />
              Movimientos
            </Link>
          </Button>
          {canManageProducts && (
            <Button className="h-10 font-medium shadow-sm" asChild>
              <Link href="/dashboard/inventory/products/new">
                <Plus className="mr-2 h-4 w-4" />
                Nuevo Producto
              </Link>
            </Button>
          )}
        </div>
      </div>

      <label className="grid gap-1 text-sm font-medium">
        Buscar producto por nombre o SKU
        <Input
          value={search}
          maxLength={100}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </label>
      {/* Low Stock Alert */}
      {lowStockCount > 0 && (
        <Card className="border-amber-200 bg-amber-50/50 shadow-sm">
          <CardContent className="flex items-center gap-3 p-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
            </div>
            <p className="text-sm">
              <strong>
                {lowStockCount} producto{lowStockCount !== 1 ? "s" : ""}
              </strong>{" "}
              con stock bajo o agotado
            </p>
          </CardContent>
        </Card>
      )}

      {/* Products Table */}
      <Card className="min-w-0 shadow-sm">
        <CardContent className="min-w-0 p-0">
          {isLoading ? (
            <div className="flex items-center justify-center py-16">
              <p role="status" className="text-sm text-muted-foreground">
                Cargando productos...
              </p>
            </div>
          ) : error ? (
            <QueryFeedback error label="productos" onRetry={() => refetch()} />
          ) : products.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                <Package className="h-6 w-6 text-muted-foreground" />
              </div>
              <p className="text-sm text-muted-foreground">
                No se encontraron productos
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="text-xs font-semibold uppercase tracking-wider">
                    Producto
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wider">
                    SKU
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wider">
                    Categoría
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wider">
                    Precio
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wider">
                    Stock
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wider">
                    Tipo
                  </TableHead>
                  <TableHead className="text-right text-xs font-semibold uppercase tracking-wider">
                    Acciones
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((product) => {
                  const stock = product.stockBalance?.currentQuantity ?? null;
                  const isLow =
                    stock !== null && stock <= product.minStockAlert;
                  return (
                    <TableRow
                      key={product.id}
                      className="hover:bg-accent/50 transition-colors"
                    >
                      <TableCell className="font-medium">
                        <Link
                          href={`/dashboard/inventory/products/${product.id}`}
                          className="hover:underline"
                        >
                          {product.name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {product.sku || "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {product.category?.name || "—"}
                      </TableCell>
                      <TableCell>
                        {product.unitPrice
                          ? `$${Number(product.unitPrice).toFixed(2)}`
                          : "—"}
                      </TableCell>
                      <TableCell>
                        <span
                          className={
                            isLow ? "text-destructive font-medium" : ""
                          }
                        >
                          {product.kind === "kit"
                            ? "No aplica · kit virtual"
                            : stock === null
                              ? "Sin inicializar"
                              : stock}
                        </span>
                        {isLow && (
                          <AlertTriangle className="inline ml-1 h-3 w-3 text-destructive" />
                        )}
                      </TableCell>
                      <TableCell>
                        {product.kind === "kit" ? (
                          <span>Kit virtual</span>
                        ) : product.isMedicine ? (
                          <span className="inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium bg-violet-50 text-violet-700 border-violet-200">
                            Medicamento
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium bg-slate-50 text-slate-600 border-slate-200">
                            Producto
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {canManageProducts && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 px-2 text-xs"
                            disabled={
                              product.kind === "kit" ||
                              !product.stockBalance ||
                              !!product.commercialListing
                            }
                            onClick={() => setStockTarget(product)}
                            title="Agregar stock"
                          >
                            <PackagePlus className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {canManageProducts && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 px-2 text-xs"
                            onClick={() => setEditTarget(product)}
                            title="Editar"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-xs"
                          asChild
                          title="Ver detalle"
                        >
                          <Link
                            href={`/dashboard/inventory/products/${product.id}`}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                        {canManageProducts && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 text-xs text-destructive hover:text-destructive"
                            onClick={() => setDeleteTarget(product)}
                          >
                            Desactivar
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>

        {meta && meta.totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t">
            <p className="text-xs text-muted-foreground">
              Página {meta.page} de {meta.totalPages} ({meta.total} resultados)
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                <ChevronLeft className="h-4 w-4 mr-1" /> Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                disabled={page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Siguiente <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Edit Product Dialog */}
      <Dialog
        open={!!editTarget}
        onOpenChange={(open) => {
          if (!open && !updateMutation.isPending) setEditTarget(null);
        }}
      >
        <DialogContent className="max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Editar producto</DialogTitle>
            <DialogDescription>{editTarget?.name}</DialogDescription>
          </DialogHeader>
          {editTarget && (
            <ProductMasterForm
              key={editTarget.id}
              defaultValues={editTarget}
              isSubmitting={updateMutation.isPending}
              submitLabel="Guardar cambios"
              onCancel={() => setEditTarget(null)}
              onSubmit={async (data) => {
                await updateMutation.mutateAsync({ id: editTarget.id, data });
                setEditTarget(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Add Stock Dialog */}
      <Dialog
        open={!!stockTarget}
        onOpenChange={(open) => {
          if (!open && !stockSaving) setStockTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Agregar stock</DialogTitle>
            <DialogDescription>
              Stock actual:{" "}
              <strong>
                {stockTarget?.stockBalance?.currentQuantity ??
                  "Sin inicializar"}
              </strong>
            </DialogDescription>
          </DialogHeader>
          {stockTarget && (
            <StockMovementForm
              onSavingChange={setStockSaving}
              productId={stockTarget.id}
              productName={stockTarget.name}
              defaultMovementType="entrada"
              lockMovementType
              onCancel={() => setStockTarget(null)}
              onDone={() => setStockTarget(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setDeleteTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Desactivar Producto</DialogTitle>
            <DialogDescription>
              ¿Estás seguro de que deseas desactivar{" "}
              <strong>{deleteTarget?.name}</strong>? El producto no se
              eliminará, solo se marcará como inactivo.
            </DialogDescription>
          </DialogHeader>
          {deleteMutation.isError && (
            <p role="alert" className="text-sm text-destructive">
              No se pudo completar la operación. Puedes reintentar.
            </p>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              disabled={deleteMutation.isPending}
              onClick={() => setDeleteTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? "Desactivando..." : "Desactivar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
