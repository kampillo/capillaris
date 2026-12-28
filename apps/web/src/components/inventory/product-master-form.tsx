"use client";
import { useState, useId, cloneElement, type ReactElement } from "react";
import {
  useProductComponentOptions,
  type Product,
  type CreateProductData,
  type StorefrontDetails,
} from "@/hooks/use-inventory";
const input = "w-full min-w-0 rounded-md border bg-background p-2 text-sm";
function Field({
  label,
  children,
}: {
  label: string;
  children: ReactElement<{ id?: string }>;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="grid min-w-0 gap-1 text-sm font-medium">
      {label}
      {cloneElement(children, { id })}
    </label>
  );
}
const categories = [
  ["shampoocapilar", "Shampoo y acondicionador"],
  ["locioncapilar", "Loción capilar"],
  ["capsulasorales", "Cápsulas orales"],
  ["suplementoalimenticio", "Suplemento alimenticio"],
  ["kits", "Kit"],
];
const emptyShop: StorefrontDetails = {
  publicId: "",
  category: "shampoocapilar",
  contents: [],
  usage: "",
  cautions: [],
  width: 533,
  height: 800,
  gallery: [{ src: "", label: "Frente", width: 1067, height: 1600 }],
  publication: "draft",
  featured: false,
  sortOrder: 0,
  priceState: "pending",
  inventoryState: "uninitialized",
  sanitaryLegend: "",
  sanitaryRegistry: "",
  advertisingPermit: "",
  requiresWarningAck: false,
};
export function ProductMasterForm({
  defaultValues: p,
  onSubmit,
  onCancel,
  isSubmitting,
  submitLabel = "Guardar producto",
}: {
  defaultValues?: Partial<Product>;
  onSubmit: (d: CreateProductData) => Promise<void> | void;
  onCancel?: () => void;
  isSubmitting?: boolean;
  submitLabel?: string;
}) {
  const [base, setBase] = useState({
    name: p?.name || "",
    sku: p?.sku || "",
    description: p?.description || "",
    presentation: p?.presentation || "",
    imageUrl: p?.imageUrl || "",
    kind: p?.kind || ("product" as "product" | "kit"),
    stockUnit: p?.stockUnit || "",
    unit: p?.unit || "",
    content: p?.content == null ? "" : String(p.content),
    unitPrice: p?.unitPrice == null ? "" : String(p.unitPrice),
    isMedicine: p?.isMedicine || false,
    requiresPrescription: p?.requiresPrescription || false,
    minStockAlert: p?.minStockAlert ?? 5,
  });
  const [shop, setShop] = useState<StorefrontDetails>(
    p?.commercialListing || emptyShop,
  );
  const [shopEnabled, setShopEnabled] = useState(!!p?.commercialListing);
  const [components, setComponents] = useState(
    (p?.kitComponents || []).map((c) => ({
      productId: c.componentId,
      quantity: c.quantity,
    })),
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const options = useProductComponentOptions();
  const change = (key: string, value: unknown) =>
    setBase((b) => ({ ...b, [key]: value }));
  const web = (key: string, value: unknown) =>
    setShop((s) => ({ ...s, [key]: value }));
  const gallery = (
    i: number,
    patch: Partial<StorefrontDetails["gallery"][number]>,
  ) =>
    web(
      "gallery",
      shop.gallery.map((g, n) => (n === i ? { ...g, ...patch } : g)),
    );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || isSubmitting) return;
    setBusy(true);
    setError("");
    try {
      const { content, unitPrice, ...data } = base;
      const storefront = shopEnabled
        ? (Object.fromEntries(
            [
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
              "priceState",
              "inventoryState",
              "sanitaryLegend",
              "sanitaryRegistry",
              "advertisingPermit",
              "requiresWarningAck",
            ]
              .filter((k) => (shop as any)[k] != null)
              .map((k) => [k, (shop as any)[k]]),
          ) as unknown as StorefrontDetails)
        : undefined;
      await onSubmit({
        ...data,
        name: base.name.trim(),
        sku: base.sku.trim() || null,
        description: base.description.trim(),
        presentation: base.presentation.trim() || null,
        stockUnit: base.stockUnit.trim() || null,
        imageUrl: base.imageUrl || undefined,
        content: content === "" ? null : Number(content),
        unitPrice: unitPrice === "" ? null : Number(unitPrice),
        version: p?.version,
        components: base.kind === "kit" ? components : [],
        storefront,
      });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo guardar el producto",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      aria-label={p ? "Editar producto central" : "Crear producto central"}
      className="grid gap-5 rounded-lg border p-4 sm:p-6"
    >
      <h3 className="text-xl font-semibold">
        {p ? "Editar producto" : "Nuevo producto"}
      </h3>
      <p className="text-sm">
        Un solo producto para el sistema y su ficha de tienda. Confirma precio
        MXN y campos sanitarios en la sección Tienda; el inventario se
        inicializa al registrar el primer movimiento o al marcarlo explícitamente.
      </p>
      {error && (
        <p
          role="alert"
          className="rounded border border-red-300 p-3 text-red-700"
        >
          {error}
        </p>
      )}
      <fieldset disabled={busy || isSubmitting} className="grid gap-5 min-w-0">
        <section className="grid gap-3" aria-label="Datos del producto">
          <h4 className="font-semibold">Datos del producto</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nombre">
              <input
                className={input}
                required
                maxLength={255}
                value={base.name}
                onChange={(e) => change("name", e.target.value)}
              />
            </Field>
            <Field label="SKU">
              <input
                className={input}
                maxLength={50}
                value={base.sku}
                onChange={(e) => change("sku", e.target.value)}
              />
            </Field>
            <Field label="Tipo de producto">
              <select
                className={input}
                value={base.kind}
                disabled={!!p}
                onChange={(e) => {
                  change("kind", e.target.value);
                  if (e.target.value === "kit") {
                    change("isMedicine", false);
                    web("category", "kits");
                  } else {
                    web("category", "shampoocapilar");
                    setComponents([]);
                  }
                }}
              >
                <option value="product">Producto individual</option>
                <option value="kit">Kit virtual</option>
              </select>
            </Field>
            <Field label="Presentación">
              <input
                className={input}
                required={shopEnabled}
                maxLength={255}
                value={base.presentation}
                onChange={(e) => change("presentation", e.target.value)}
              />
            </Field>
          </div>
          <Field label="Descripción">
            <textarea
              className={input}
              required={shopEnabled}
              rows={3}
              maxLength={10000}
              value={base.description}
              onChange={(e) => change("description", e.target.value)}
            />
          </Field>
        </section>
        {base.kind === "kit" && (
          <section className="grid gap-3" aria-label="Componentes del kit">
            <h4 className="font-semibold">Componentes del kit virtual</h4>
            <p className="text-sm">
              El kit no tiene existencias propias. Las cantidades son
              presentaciones completas de productos individuales.
            </p>
            {components.map((c, i) => (
              <div
                key={i}
                className="grid gap-2 rounded border p-2 sm:grid-cols-[1fr_7rem_auto]"
              >
                <Field label={`Componente ${i + 1}`}>
                  <select
                    required
                    className={input}
                    value={c.productId}
                    onChange={(e) =>
                      setComponents((a) =>
                        a.map((v, n) =>
                          n === i ? { ...v, productId: e.target.value } : v,
                        ),
                      )
                    }
                  >
                    <option value="">Seleccionar producto</option>
                    {options.data
                      ?.filter((x) => x.id !== p?.id)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name} ·{" "}
                          {x.presentation || "Presentación pendiente"}
                          {x.commercialListing?.publication !== "published"
                            ? " (sin publicar)"
                            : ""}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label={`Cantidad ${i + 1}`}>
                  <input
                    className={input}
                    type="number"
                    min={1}
                    max={1000}
                    required
                    value={c.quantity}
                    onChange={(e) =>
                      setComponents((a) =>
                        a.map((v, n) =>
                          n === i
                            ? { ...v, quantity: Number(e.target.value) }
                            : v,
                        ),
                      )
                    }
                  />
                </Field>
                <button
                  type="button"
                  onClick={() =>
                    setComponents((a) => a.filter((_, n) => n !== i))
                  }
                >
                  Quitar componente {i + 1}
                </button>
              </div>
            ))}
            <button
              type="button"
              className="justify-self-start rounded border p-2"
              onClick={() =>
                setComponents((a) => [...a, { productId: "", quantity: 1 }])
              }
            >
              Añadir componente
            </button>
            {options.isError && (
              <p role="alert">No se pudieron consultar los componentes.</p>
            )}
          </section>
        )}
        {base.kind === "product" && (
          <details className="rounded border p-3">
            <summary>Clasificación interna y presentación física</summary>
            <div className="grid gap-3 pt-3 sm:grid-cols-2">
              <Field label="Unidad física de stock">
                <input
                  className={input}
                  maxLength={30}
                  value={base.stockUnit}
                  onChange={(e) => change("stockUnit", e.target.value)}
                />
              </Field>
              <Field label="Contenido">
                <input
                  className={input}
                  type="number"
                  min={0}
                  step="any"
                  value={base.content}
                  onChange={(e) => change("content", e.target.value)}
                />
              </Field>
              <Field label="Unidad del contenido">
                <input
                  className={input}
                  value={base.unit}
                  onChange={(e) => change("unit", e.target.value)}
                />
              </Field>
              <Field label="Precio unitario (MXN)">
                <input
                  className={input}
                  type="number"
                  min={0}
                  step="0.01"
                  value={base.unitPrice}
                  onChange={(e) => change("unitPrice", e.target.value)}
                />
              </Field>
              <label>
                <input
                  type="checkbox"
                  checked={base.isMedicine}
                  onChange={(e) => change("isMedicine", e.target.checked)}
                />{" "}
                Medicamento
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={base.requiresPrescription}
                  onChange={(e) =>
                    change("requiresPrescription", e.target.checked)
                  }
                />{" "}
                Requiere prescripción
              </label>
            </div>
          </details>
        )}
        <section className="grid gap-3 rounded border p-3" aria-label="Tienda">
          <h4 className="text-lg font-semibold">Tienda</h4>
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={shopEnabled}
              disabled={!!p?.commercialListing}
              onChange={(e) => setShopEnabled(e.target.checked)}
            />
            Agregar ficha de tienda a este producto
          </label>
          <p className="text-sm">
            Publica precio confirmado e inventario inicializado cuando estén
            listos. Para retirar una ficha existente usa su estado de
            publicación.
          </p>
          {shopEnabled && (
            <div className="grid gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Referencia pública estable">
                  <input
                    className={input}
                    required
                    disabled={!!p?.commercialListing}
                    pattern="[a-z0-9]+(-[a-z0-9]+)*"
                    maxLength={80}
                    value={shop.publicId}
                    onChange={(e) => web("publicId", e.target.value)}
                  />
                </Field>
                <Field label="Publicación">
                  <select
                    className={input}
                    value={shop.publication}
                    onChange={(e) => web("publication", e.target.value)}
                  >
                    <option value="draft">Borrador</option>
                    <option value="published">Publicado</option>
                    <option value="archived">Archivado</option>
                  </select>
                </Field>
                <Field label="Estado de precio">
                  <select
                    className={input}
                    value={shop.priceState || "pending"}
                    onChange={(e) => web("priceState", e.target.value)}
                  >
                    <option value="pending">Pendiente</option>
                    <option value="confirmed">Confirmado (MXN)</option>
                  </select>
                </Field>
                <Field label="Estado de inventario">
                  <select
                    className={input}
                    value={shop.inventoryState || "uninitialized"}
                    onChange={(e) => web("inventoryState", e.target.value)}
                  >
                    <option value="uninitialized">Sin inicializar</option>
                    <option value="initialized">Inicializado</option>
                  </select>
                </Field>
                <Field label="Categoría de tienda">
                  <select
                    className={input}
                    value={shop.category}
                    onChange={(e) => web("category", e.target.value)}
                  >
                    {categories
                      .filter(([k]) =>
                        base.kind === "kit" ? k === "kits" : k !== "kits",
                      )
                      .map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="Orden en tienda">
                  <input
                    className={input}
                    type="number"
                    min={0}
                    max={100000}
                    required
                    value={shop.sortOrder}
                    onChange={(e) => web("sortOrder", Number(e.target.value))}
                  />
                </Field>
              </div>
              {base.kind === "product" && (
                <Field label="Ingredientes destacados (uno por línea)">
                  <textarea
                    className={input}
                    value={shop.contents.join("\n")}
                    onChange={(e) =>
                      web(
                        "contents",
                        e.target.value.split("\n").filter(Boolean),
                      )
                    }
                  />
                </Field>
              )}
              <Field label="Modo de uso público">
                <textarea
                  className={input}
                  required
                  value={shop.usage}
                  onChange={(e) => web("usage", e.target.value)}
                />
              </Field>
              <Field label="Cuidados (uno por línea)">
                <textarea
                  className={input}
                  required
                  value={shop.cautions.join("\n")}
                  onChange={(e) =>
                    web("cautions", e.target.value.split("\n").filter(Boolean))
                  }
                />
              </Field>
              <Field label="Aviso público de validación pendiente">
                <textarea
                  className={input}
                  maxLength={2000}
                  value={shop.reviewNote || ""}
                  onChange={(e) => web("reviewNote", e.target.value)}
                />
              </Field>
              <Field label="Leyenda sanitaria">
                <textarea
                  className={input}
                  maxLength={10000}
                  value={shop.sanitaryLegend || ""}
                  onChange={(e) => web("sanitaryLegend", e.target.value)}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Registro sanitario">
                  <input
                    className={input}
                    maxLength={120}
                    value={shop.sanitaryRegistry || ""}
                    onChange={(e) => web("sanitaryRegistry", e.target.value)}
                  />
                </Field>
                <Field label="Aviso / permiso de publicidad">
                  <input
                    className={input}
                    maxLength={120}
                    value={shop.advertisingPermit || ""}
                    onChange={(e) => web("advertisingPermit", e.target.value)}
                  />
                </Field>
              </div>
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  checked={!!shop.requiresWarningAck}
                  onChange={(e) => web("requiresWarningAck", e.target.checked)}
                />
                Requiere casilla de aceptación de advertencia en checkout
              </label>
              <Field label="Imagen principal">
                <input
                  className={input}
                  required
                  maxLength={500}
                  value={base.imageUrl}
                  onChange={(e) => change("imageUrl", e.target.value)}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Ancho de imagen principal">
                  <input
                    className={input}
                    type="number"
                    min={1}
                    max={8000}
                    required
                    value={shop.width}
                    onChange={(e) => web("width", Number(e.target.value))}
                  />
                </Field>
                <Field label="Alto de imagen principal">
                  <input
                    className={input}
                    type="number"
                    min={1}
                    max={8000}
                    required
                    value={shop.height}
                    onChange={(e) => web("height", Number(e.target.value))}
                  />
                </Field>
              </div>
              <p className="text-sm">
                Usa medios públicos /products/ o /catalog/. Las imágenes
                clínicas y enlaces privados no están permitidos.
              </p>
              {shop.gallery.map((g, i) => (
                <fieldset key={i} className="grid gap-2 rounded border p-3">
                  <legend>Vista {i + 1}</legend>
                  <Field label={`URL de vista ${i + 1}`}>
                    <input
                      className={input}
                      required
                      value={g.src}
                      onChange={(e) => gallery(i, { src: e.target.value })}
                    />
                  </Field>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Field label={`Etiqueta de vista ${i + 1}`}>
                      <input
                        className={input}
                        required
                        value={g.label}
                        onChange={(e) => gallery(i, { label: e.target.value })}
                      />
                    </Field>
                    <Field label={`Ancho de vista ${i + 1}`}>
                      <input
                        className={input}
                        required
                        type="number"
                        min={1}
                        max={8000}
                        value={g.width}
                        onChange={(e) =>
                          gallery(i, { width: Number(e.target.value) })
                        }
                      />
                    </Field>
                    <Field label={`Alto de vista ${i + 1}`}>
                      <input
                        className={input}
                        required
                        type="number"
                        min={1}
                        max={8000}
                        value={g.height}
                        onChange={(e) =>
                          gallery(i, { height: Number(e.target.value) })
                        }
                      />
                    </Field>
                  </div>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      disabled={i === 0}
                      onClick={() => {
                        const a = [...shop.gallery];
                        [a[i - 1], a[i]] = [a[i], a[i - 1]];
                        web("gallery", a);
                      }}
                    >
                      Subir vista {i + 1}
                    </button>
                    <button
                      type="button"
                      disabled={shop.gallery.length === 1}
                      onClick={() =>
                        web(
                          "gallery",
                          shop.gallery.filter((_, n) => n !== i),
                        )
                      }
                    >
                      Quitar vista {i + 1}
                    </button>
                  </div>
                </fieldset>
              ))}
              <button
                type="button"
                className="justify-self-start rounded border p-2"
                disabled={shop.gallery.length >= 20}
                onClick={() =>
                  web("gallery", [
                    ...shop.gallery,
                    { src: "", label: "", width: 1067, height: 1600 },
                  ])
                }
              >
                Añadir vista
              </button>
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  checked={shop.featured}
                  onChange={(e) => web("featured", e.target.checked)}
                />
                Destacar en portada
              </label>
            </div>
          )}
        </section>
        <div className="flex flex-wrap gap-3">
          <button
            className="rounded-md bg-primary px-4 py-2 text-primary-foreground"
            type="submit"
          >
            {busy ? "Guardando…" : submitLabel}
          </button>
          <button
            className="rounded-md border px-4 py-2"
            type="button"
            onClick={onCancel}
          >
            Cancelar
          </button>
        </div>
      </fieldset>
    </form>
  );
}
