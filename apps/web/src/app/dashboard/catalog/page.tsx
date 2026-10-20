"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useHasRole } from "@/hooks/use-has-role";
type Listing = {
  publicId: string;
  productId: string;
  name: string;
  presentation: string;
  publication: string;
  reviewNote?: string;
};
export default function CommercialCatalogPage() {
  const allowed = useHasRole("admin", "inventory_manager");
  const list = useQuery<{ data: Listing[] }>({
    queryKey: ["commercial-catalog"],
    queryFn: () =>
      api.get("/commercial-catalog", {
        params: { page: "1", pageSize: "100" },
      }),
    enabled: allowed,
  });
  if (!allowed)
    return <p role="alert">Tu cuenta no tiene acceso al catálogo de tienda.</p>;
  return (
    <div className="grid gap-5">
      <div>
        <h2 className="text-2xl font-bold">Catálogo de tienda</h2>
        <p>
          Vista de los productos con ficha de tienda. La creación y edición se
          realizan desde Productos.
        </p>
      </div>
      <div className="flex gap-4">
        <Link className="underline" href="/dashboard/inventory">
          Ir a Productos
        </Link>
        <Link className="underline" href="/dashboard/inventory/products/new">
          Nuevo producto
        </Link>
      </div>
      {list.isLoading && <p role="status">Cargando fichas…</p>}
      {list.isError && <p role="alert">No se pudo consultar el catálogo.</p>}
      <ul className="grid gap-3">
        {list.data?.data.map((p) => (
          <li
            key={p.publicId}
            className="flex flex-wrap justify-between gap-3 rounded border p-4"
          >
            <div>
              <h3 className="font-semibold">{p.name}</h3>
              <p>
                {p.presentation} ·{" "}
                {p.publication === "published"
                  ? "Publicado"
                  : p.publication === "draft"
                    ? "Borrador"
                    : "Archivado"}
              </p>
              {p.reviewNote && <p>Validación pendiente: {p.reviewNote}</p>}
            </div>
            <Link
              className="underline"
              href={`/dashboard/inventory/products/${p.productId}`}
            >
              Abrir producto
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
