# Confirmar precios MXN desde Excel (tienda)

Script idempotente: `scripts/store/load-confirmed-prices.ts`

Fuente: `scripts/store/productos-precios.xlsx` (lista confirmada del cliente) y su espejo JSON `scripts/store/productos-precios.json` para entornos sin parser Excel.

## Qué hace

- Lee las filas del Excel (33 filas de datos; hay un kit duplicado equivalente a la misma ficha a 2000 MXN).
- Empareja por nombre/presentación normalizados contra productos que ya tienen ficha comercial.
- **Nunca crea** productos ni sobrescribe fichas no relacionadas.
- Registra filas sin coincidencia o ambiguas en el reporte.
- Con `--apply`, escribe `products.unit_price` y `commercial_products.price_state = 'confirmed'`.

Matching fixes (Step 3): typos Excel (`Denisté`→`Densité`, `Salicílilco`→`Salicílico`),
normalización `%`→`mg` en minoxidil oral, y colapso de kits duplicados sin emparejar
`ref-216` Shampoo Climbazole. Lógica pura en `scripts/store/price-match.ts`.

## Dry-run (recomendado primero)

```sh
# Desde la raíz del monorepo (usa scripts/tsconfig.json; no hace falta TS_NODE_COMPILER_OPTIONS)
npm run store:load-prices > reporte-precios.json
```

Revisa `summary`, `actions` (update/skip/unmatched) y `unmatchedCatalog`.

## Aplicar en un destino aislado / staging

```sh
npm run store:load-prices -- --apply
```

## Producción (después de revisión del PR y del reporte)

No uses `.env` a ciegas. Inyecta la URL por un canal seguro:

```sh
STORE_PRICE_DATABASE_URL="postgresql://…" \
STORE_PRICE_IMPORT_APPROVAL=approved-after-review \
npm run store:load-prices -- --apply --approve-production
```

Conserva el reporte dry-run. El script no toca inventario, pedidos ni pacientes.
