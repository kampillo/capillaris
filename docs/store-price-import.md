# Confirmar precios MXN desde Excel (tienda)

Script idempotente: `scripts/store/load-confirmed-prices.ts`

Fuente: `scripts/store/productos-precios.xlsx` (lista confirmada del cliente) y su espejo JSON `scripts/store/productos-precios.json` para entornos sin parser Excel.

## Qué hace

- Lee las filas del Excel (33 filas de datos; hay un kit duplicado equivalente a la misma ficha a 2000 MXN).
- Empareja por nombre/presentación normalizados contra productos que ya tienen ficha comercial.
- **Nunca crea** productos ni sobrescribe fichas no relacionadas.
- Registra filas sin coincidencia o ambiguas en el reporte.
- Con `--apply`, escribe `products.unit_price` y `commercial_products.price_state = 'confirmed'`.

## Dry-run (recomendado primero)

```sh
# Desde la raíz del monorepo, con DATABASE_URL apuntando a un destino revisado
npx ts-node --transpile-only scripts/store/load-confirmed-prices.ts > reporte-precios.json
```

Revisa `summary`, `actions` (update/skip/unmatched) y `unmatchedCatalog`.

## Aplicar en un destino aislado / staging

```sh
npx ts-node --transpile-only scripts/store/load-confirmed-prices.ts --apply
```

## Producción (después de revisión del PR y del reporte)

No uses `.env` a ciegas. Inyecta la URL por un canal seguro:

```sh
STORE_PRICE_DATABASE_URL="postgresql://…" \
STORE_PRICE_IMPORT_APPROVAL=approved-after-review \
npx ts-node --transpile-only scripts/store/load-confirmed-prices.ts --apply --approve-production
```

Conserva el reporte dry-run. El script no toca inventario, pedidos ni pacientes.
