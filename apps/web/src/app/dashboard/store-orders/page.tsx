'use client';

import { useState } from 'react';
import { useHasRole, useRequireRole } from '@/hooks/use-has-role';
import {
  useDeliverStoreOrder,
  useRefundStoreOrder,
  useShipStoreOrder,
  useStoreOrders,
  type StoreOrder,
} from '@/hooks/use-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const STATUS_LABEL: Record<StoreOrder['status'], string> = {
  paid: 'Pagado',
  por_surtir: 'Por surtir',
  enviado: 'Enviado',
  entregado: 'Entregado',
  reembolsado: 'Reembolsado',
};

type RefundIntent = {
  order: StoreOrder;
  restockSealed: boolean;
};

function formatMoney(value: number) {
  return `$${Number(value).toFixed(2)} MXN`;
}

function ShippingAddressBlock({ order }: { order: StoreOrder }) {
  const addr = order.shippingAddress;
  const customer = order.customer;
  const nombre =
    [addr?.nombre ?? customer?.nombre, addr?.apellido ?? customer?.apellido]
      .filter(Boolean)
      .join(' ')
      .trim() || '—';
  const phone = addr?.phone ?? customer?.phone ?? '—';
  const email = addr?.email ?? customer?.email ?? '—';
  const street = addr?.addressLine1 ?? customer?.addressLine1 ?? null;
  const interior = addr?.addressLine2 ?? customer?.addressLine2 ?? null;
  const colonia = addr?.neighborhood ?? null;
  const city = addr?.city ?? customer?.city ?? null;
  const state = addr?.state ?? customer?.state ?? null;
  const cp = addr?.postalCode ?? customer?.postalCode ?? null;
  const references = addr?.references ?? null;
  const hasAddress = Boolean(street || interior || colonia || city || state || cp);

  return (
    <div className="rounded-md border bg-muted/30 p-3 text-sm">
      <p className="mb-1 font-medium">Dirección de envío</p>
      <dl className="grid gap-1 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">Nombre</dt>
          <dd>{nombre}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Teléfono</dt>
          <dd>{phone}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs text-muted-foreground">Email</dt>
          <dd className="break-all">{email}</dd>
        </div>
        {hasAddress ? (
          <>
            {street && (
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Calle</dt>
                <dd>{street}</dd>
              </div>
            )}
            {interior && (
              <div>
                <dt className="text-xs text-muted-foreground">Interior / apto</dt>
                <dd>{interior}</dd>
              </div>
            )}
            {colonia && (
              <div>
                <dt className="text-xs text-muted-foreground">Colonia</dt>
                <dd>{colonia}</dd>
              </div>
            )}
            {city && (
              <div>
                <dt className="text-xs text-muted-foreground">Ciudad</dt>
                <dd>{city}</dd>
              </div>
            )}
            {state && (
              <div>
                <dt className="text-xs text-muted-foreground">Estado</dt>
                <dd>{state}</dd>
              </div>
            )}
            {cp && (
              <div>
                <dt className="text-xs text-muted-foreground">CP</dt>
                <dd>{cp}</dd>
              </div>
            )}
          </>
        ) : (
          <p className="sm:col-span-2 text-muted-foreground">
            Sin dirección capturada.
          </p>
        )}
        {references && (
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted-foreground">Referencias</dt>
            <dd className="whitespace-pre-wrap">{references}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

export default function StoreOrdersPage() {
  const authorized = useRequireRole(
    'admin',
    'inventory_manager',
    'receptionist',
  );
  const canRefund = useHasRole('admin', 'inventory_manager');
  const [status, setStatus] = useState<string>('por_surtir');
  const [page, setPage] = useState(1);
  const orders = useStoreOrders(page, 20, status === 'all' ? undefined : status);
  const ship = useShipStoreOrder();
  const deliver = useDeliverStoreOrder();
  const refund = useRefundStoreOrder();
  const [trackingById, setTrackingById] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [refundIntent, setRefundIntent] = useState<RefundIntent | null>(null);

  if (!authorized) return null;

  async function onShip(order: StoreOrder) {
    setError('');
    const trackingNumber = (trackingById[order.id] || '').trim();
    if (order.shippingType !== 'local' && !trackingNumber) {
      setError('Captura la guía de rastreo antes de confirmar el empaque.');
      return;
    }
    try {
      await ship.mutateAsync({
        id: order.id,
        trackingNumber: trackingNumber || undefined,
      });
    } catch (err: any) {
      setError(err?.message || 'No se pudo marcar como enviado');
    }
  }

  async function onDeliver(order: StoreOrder) {
    setError('');
    try {
      await deliver.mutateAsync(order.id);
    } catch (err: any) {
      setError(err?.message || 'No se pudo marcar como entregado');
    }
  }

  async function confirmRefund() {
    if (!refundIntent) return;
    setError('');
    const { order, restockSealed } = refundIntent;
    try {
      await refund.mutateAsync({
        id: order.id,
        restockSealed,
        sealedReturn: restockSealed,
      });
      setRefundIntent(null);
    } catch (err: any) {
      setError(err?.message || 'No se pudo registrar el reembolso');
      setRefundIntent(null);
    }
  }

  const refundStockLabel = refundIntent
    ? refundIntent.restockSealed
      ? 'Se liberará el compromiso y se reintegrará stock sellado/devolución.'
      : 'Se liberará el compromiso de inventario (sin reintegrar unidades selladas).'
    : '';

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Pedidos Tienda</h1>
        <p className="text-sm text-muted-foreground">
          Pedidos con origen tienda en línea. Confirma empaque, guía, entrega o
          reembolso.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label>Estado</Label>
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="h-11 w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="por_surtir">Por surtir</SelectItem>
              <SelectItem value="enviado">Enviado</SelectItem>
              <SelectItem value="entregado">Entregado</SelectItem>
              <SelectItem value="reembolsado">Reembolsado</SelectItem>
              <SelectItem value="all">Todos</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {orders.isLoading && (
        <p className="text-sm text-muted-foreground">Cargando pedidos…</p>
      )}
      {orders.isError && (
        <p role="alert" className="text-sm text-destructive">
          No se pudieron cargar los pedidos.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => orders.refetch()}
          >
            Reintentar
          </button>
        </p>
      )}

      <div className="space-y-4">
        {(orders.data?.data || []).map((order) => (
          <article
            key={order.id}
            className="space-y-3 rounded-lg border p-4"
            aria-label={`Pedido ${order.id}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium">
                  {order.orderNumber || order.id.slice(0, 8)} ·{' '}
                  {order.customer?.nombre} {order.customer?.apellido || ''}
                </p>
                <p className="text-sm text-muted-foreground">
                  {order.customer?.email} · {order.customer?.phone}
                </p>
                <p className="text-xs text-muted-foreground">
                  {STATUS_LABEL[order.status]} ·{' '}
                  {order.shippingType === 'local' ? 'Local' : 'Nacional'} ·
                  salida {order.dispatchDate?.slice(0, 10) || '—'} · total $
                  {Number(order.total).toFixed(2)} MXN
                  {order.stripeRefundId
                    ? ` · refund ${order.stripeRefundId}`
                    : ''}
                </p>
              </div>
              {order.invoiceRequested && (
                <span className="rounded border px-2 py-0.5 text-xs">
                  Requiere factura
                </span>
              )}
            </div>

            <ShippingAddressBlock order={order} />

            <ul className="space-y-1 text-sm">
              {(order.lines || []).map((line) => (
                <li key={line.id}>
                  {line.quantity} × {line.productName}
                  {line.presentation ? ` · ${line.presentation}` : ''} — $
                  {Number(line.lineTotal).toFixed(2)}
                </li>
              ))}
            </ul>

            {order.status === 'por_surtir' && (
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`tracking-${order.id}`}>
                    Guía de rastreo
                    {order.shippingType === 'local' ? ' (opcional)' : ''}
                  </Label>
                  <Input
                    id={`tracking-${order.id}`}
                    className="h-11 w-56"
                    value={trackingById[order.id] || ''}
                    onChange={(e) =>
                      setTrackingById((m) => ({
                        ...m,
                        [order.id]: e.target.value,
                      }))
                    }
                    placeholder={
                      order.shippingType === 'local'
                        ? 'Opcional para entrega local'
                        : 'Número de guía'
                    }
                  />
                </div>
                <Button
                  onClick={() => onShip(order)}
                  disabled={ship.isPending}
                >
                  Confirmar empaque → Enviado
                </Button>
                {canRefund && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      setRefundIntent({ order, restockSealed: false })
                    }
                    disabled={refund.isPending}
                  >
                    Reembolsado (libera compromiso)
                  </Button>
                )}
              </div>
            )}

            {order.status === 'enviado' && (
              <div className="flex flex-wrap gap-3">
                <p className="text-sm text-muted-foreground">
                  Guía: {order.trackingNumber || '—'}
                </p>
                <Button
                  onClick={() => onDeliver(order)}
                  disabled={deliver.isPending}
                >
                  Marcar entregado
                </Button>
                {canRefund && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      setRefundIntent({ order, restockSealed: true })
                    }
                    disabled={refund.isPending}
                  >
                    Reembolsado (devolución sellada)
                  </Button>
                )}
              </div>
            )}

            {order.status === 'entregado' && canRefund && (
              <Button
                variant="outline"
                onClick={() => setRefundIntent({ order, restockSealed: true })}
                disabled={refund.isPending}
              >
                Registrar reembolso (sellado)
              </Button>
            )}
          </article>
        ))}
        {orders.data && orders.data.data.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No hay pedidos en este filtro.
          </p>
        )}
      </div>

      {orders.data && orders.data.meta.totalPages > 1 && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Anterior
          </Button>
          <span className="self-center text-sm text-muted-foreground">
            Página {page} de {orders.data.meta.totalPages}
          </span>
          <Button
            variant="outline"
            disabled={page >= orders.data.meta.totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Siguiente
          </Button>
        </div>
      )}

      <Dialog
        open={!!refundIntent}
        onOpenChange={(open) => {
          if (!open) setRefundIntent(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirmar reembolso</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  Vas a reembolsar el pedido{' '}
                  <strong className="text-foreground">
                    {refundIntent?.order.orderNumber ||
                      refundIntent?.order.id.slice(0, 8)}
                  </strong>{' '}
                  por{' '}
                  <strong className="text-foreground">
                    {refundIntent
                      ? formatMoney(Number(refundIntent.order.total))
                      : ''}
                  </strong>
                  .
                </p>
                <p>{refundStockLabel}</p>
                <p>Esta acción llama a Stripe cuando el pedido tiene pago.</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setRefundIntent(null)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={confirmRefund}
              disabled={refund.isPending}
            >
              {refund.isPending ? 'Reembolsando…' : 'Confirmar reembolso'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
