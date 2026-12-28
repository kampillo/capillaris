'use client';

import { useState } from 'react';
import { useRequireRole } from '@/hooks/use-has-role';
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

const STATUS_LABEL: Record<StoreOrder['status'], string> = {
  paid: 'Pagado',
  por_surtir: 'Por surtir',
  enviado: 'Enviado',
  entregado: 'Entregado',
  reembolsado: 'Reembolsado',
};

export default function StoreOrdersPage() {
  const authorized = useRequireRole(
    'admin',
    'inventory_manager',
    'receptionist',
  );
  const [status, setStatus] = useState<string>('por_surtir');
  const [page, setPage] = useState(1);
  const orders = useStoreOrders(page, 20, status === 'all' ? undefined : status);
  const ship = useShipStoreOrder();
  const deliver = useDeliverStoreOrder();
  const refund = useRefundStoreOrder();
  const [trackingById, setTrackingById] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  if (!authorized) return null;

  async function onShip(order: StoreOrder) {
    setError('');
    const trackingNumber = (trackingById[order.id] || '').trim();
    if (!trackingNumber) {
      setError('Captura la guía de rastreo antes de confirmar el empaque.');
      return;
    }
    try {
      await ship.mutateAsync({ id: order.id, trackingNumber });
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

  async function onRefund(order: StoreOrder, restockSealed: boolean) {
    setError('');
    try {
      await refund.mutateAsync({
        id: order.id,
        restockSealed,
        sealedReturn: restockSealed,
      });
    } catch (err: any) {
      setError(err?.message || 'No se pudo registrar el reembolso');
    }
  }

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
                  <Label htmlFor={`tracking-${order.id}`}>Guía de rastreo</Label>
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
                    placeholder="Número de guía"
                  />
                </div>
                <Button
                  onClick={() => onShip(order)}
                  disabled={ship.isPending}
                >
                  Confirmar empaque → Enviado
                </Button>
                <Button
                  variant="outline"
                  onClick={() => onRefund(order, false)}
                  disabled={refund.isPending}
                >
                  Reembolsado (libera compromiso)
                </Button>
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
                <Button
                  variant="outline"
                  onClick={() => onRefund(order, true)}
                  disabled={refund.isPending}
                >
                  Reembolsado (devolución sellada)
                </Button>
              </div>
            )}

            {order.status === 'entregado' && (
              <Button
                variant="outline"
                onClick={() => onRefund(order, true)}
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
    </div>
  );
}
