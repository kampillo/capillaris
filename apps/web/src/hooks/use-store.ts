import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface StoreSettings {
  shippingFeeNationalMxn: number;
  shippingFeeLocalMxn: number;
  cutoffHour: number;
  timezone: string;
  updatedAt?: string;
}

export interface StoreOrderLine {
  id: string;
  productId: string;
  publicId?: string | null;
  productName: string;
  presentation?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface StoreCustomer {
  id: string;
  nombre: string;
  apellido?: string | null;
  email: string;
  phone: string;
  patientId?: string | null;
  city?: string | null;
  state?: string | null;
}

export interface StoreOrder {
  id: string;
  origin: string;
  status: 'paid' | 'por_surtir' | 'enviado' | 'entregado' | 'reembolsado';
  shippingType: 'national' | 'local';
  shippingFee: number;
  subtotal: number;
  total: number;
  currency: string;
  trackingNumber?: string | null;
  invoiceRequested: boolean;
  dispatchDate?: string | null;
  paidAt?: string | null;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  refundedAt?: string | null;
  notes?: string | null;
  customer?: StoreCustomer;
  lines?: StoreOrderLine[];
  createdAt: string;
  updatedAt: string;
}

export function useStoreSettings() {
  return useQuery<StoreSettings>({
    queryKey: ['store-settings'],
    queryFn: () => api.get<StoreSettings>('/store/settings'),
  });
}

export function useUpdateStoreSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<StoreSettings> & {
      shippingFeeNationalMxn: number;
      shippingFeeLocalMxn: number;
    }) => api.put<StoreSettings>('/store/settings', data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['store-settings'] }),
  });
}

export function useStoreOrders(page = 1, pageSize = 20, status?: string) {
  const params: Record<string, string> = {
    page: String(page),
    pageSize: String(pageSize),
  };
  if (status) params.status = status;
  return useQuery<{
    data: StoreOrder[];
    meta: { total: number; page: number; pageSize: number; totalPages: number };
  }>({
    queryKey: ['store-orders', page, pageSize, status],
    queryFn: () =>
      api.get('/store/orders', { params }),
  });
}

export function useShipStoreOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, trackingNumber }: { id: string; trackingNumber: string }) =>
      api.post<StoreOrder>(`/store/orders/${id}/ship`, { trackingNumber }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['store-orders'] }),
  });
}

export function useDeliverStoreOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<StoreOrder>(`/store/orders/${id}/deliver`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['store-orders'] }),
  });
}

export function useRefundStoreOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      sealedReturn,
      notes,
    }: {
      id: string;
      sealedReturn?: boolean;
      notes?: string;
    }) => api.post<StoreOrder>(`/store/orders/${id}/refund`, { sealedReturn, notes }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['store-orders'] }),
  });
}
