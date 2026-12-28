# Stripe checkout (Step 3) — tienda en línea

Capillaris cobra en **modo Stripe Checkout (MXN, card)** desde el storefront público.
Los pedidos (`StoreOrder`) y el inventario comprometido **solo** se crean cuando el webhook
confirma `checkout.session.completed` con `payment_status=paid`.

## Variables de entorno

| Variable | Uso |
|----------|-----|
| `STRIPE_SECRET_KEY` | Clave secreta (`sk_test_…` o `sk_live_…`). Sin ella, `POST /storefront/checkout-sessions` responde **503** y `stripeCheckoutEnabled` es `false`. |
| `STRIPE_WEBHOOK_SECRET` | Secreto del endpoint (`whsec_…`) para `constructEvent`. |
| `STORE_ALLOW_UNINITIALIZED_TEST_CHECKOUT` | Solo staging/test. Si `true`, permite checkout cuando `inventoryState=uninitialized`. **Debe estar unset/false en producción.** |

Nunca hardcodear claves ni tarifas: envíos, email de facturación, contacto de devoluciones,
URL de privacidad y festivos viven en `StoreSettings` (admin → Envíos de tienda).

## Endpoints

### Públicos (storefront / landing)

- `GET /api/v1/storefront/settings` — tarifas, cutoff Hermosillo, contactos, `stripeCheckoutEnabled`.
- `POST /api/v1/storefront/checkout-sessions` — valida carrito, crea sesión Stripe + `StoreCheckoutDraft`, **no** crea `StoreOrder` ni compromete stock.
- `GET /api/v1/storefront/checkout-sessions/:sessionId` — confirmación segura para `/tienda/exito` (sin PII del cliente).

### Webhook

- `POST /api/v1/webhooks/stripe` — body **raw** + firma `Stripe-Signature`.
  - Idempotencia estricta por `StripeWebhookEvent.stripeEventId`.
  - `checkout.session.completed` (paid) → upsert `StoreCustomer`, crear `StoreOrder` `por_surtir`, commit de stock.
  - Si el stock se agotó entre checkout y pago → pedido `reembolsado` + `stripe.refunds.create` automático + nota para avisar al cliente el mismo día.
  - `checkout.session.expired` / `payment_intent.payment_failed` → draft expired/failed, **0** órdenes, **0** commitments.
  - `charge.refunded` (completo) → `StoreOrder.status=reembolsado`.

### Admin

- `POST /api/v1/store/orders/:id/refund` (también alias `POST /api/v1/store-orders/:id/refund`)
  - Emite reembolso Stripe (total o parcial `amountMxn`).
  - Restock a inventario **solo** con `restockSealed: true` (piezas selladas/sin abrir).

## Webhook setup (test)

```sh
# Terminal A — API local with raw body enabled (Nest rawBody: true)
stripe listen --forward-to localhost:3001/api/v1/webhooks/stripe
# Copy whsec_… into STRIPE_WEBHOOK_SECRET
```

En Dashboard → Developers → Webhooks, suscribe al menos:

- `checkout.session.completed`
- `checkout.session.expired`
- `payment_intent.payment_failed`
- `charge.refunded`

## Sync de catálogo a Stripe

```sh
# Dry-run (imprime TEST vs LIVE según el prefijo de la key)
npm run store:sync-stripe -- --dry-run

# Aplicar: crea/reusa Products & Prices MXN y guarda stripeProductId / stripePriceId
npm run store:sync-stripe -- --apply
```

El script **rehúsa** ejecutarse sin `STRIPE_SECRET_KEY` y anuncia claramente el modo.

## Import de precios confirmados

```sh
npm run store:load-prices              # dry-run
npm run store:load-prices -- --apply   # staging
```

Corrige typos Excel (`Denisté`, `Salicílilco`), normaliza `%`→`mg` en minoxidil oral,
y colapsa filas kit duplicadas sin emparejar `ref-216` Shampoo Climbazole.

## Reconciliación diaria Stripe ↔ StoreOrder

1. Exportar pagos del día en Stripe (Payments / Balances) en la misma cuenta (test o live).
2. Listar `StoreOrder` con `paidAt` del día y status ∈ {`por_surtir`,`enviado`,`entregado`,`reembolsado`}.
3. Cruzar por `stripePaymentIntentId` / `stripeSessionId`.
4. Investigar:
   - Pago Stripe sin `StoreOrder` → revisar `stripe_webhook_events` y `store_checkout_drafts`.
   - `StoreOrder` sin pago → no debería ocurrir (solo drafts pre-pago); si aparece, auditar creación admin.
   - `reembolsado` con nota `AUTO-REFUND` → confirmar que el cliente fue notificado el mismo día.
5. Conservar el reporte; no borrar eventos de webhook.

## Migración

Aditiva: `20261228180000_store_stripe_checkout` (Stripe ids, drafts, webhook events, campos de orden/settings).
