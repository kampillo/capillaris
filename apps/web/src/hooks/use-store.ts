import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface StoreSettings {
  shippingFeeNationalMxn: number | null;
  shippingFeeLocalMxn: number | null;
  cutoffHour: number;
  timezone: string;
  billingEmail?: string | null;
  returnsContact?: string | null;
  privacyPolicyUrl?: string | null;
  holidays?: string[];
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
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
}

export interface StoreShippingAddress {
  nombre?: string | null;
  apellido?: string | null;
  phone?: string | null;
  email?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  references?: string | null;
}

export interface StoreOrder {
  id: string;
  origin: string;
  status: 'paid' | 'por_surtir' | 'enviado' | 'entregado' | 'reembolsado';
  orderNumber?: string | null;
  shippingType: 'national' | 'local';
  shippingFee: number;
  subtotal: number;
  total: number;
  currency: string;
  trackingNumber?: string | null;
  invoiceRequested: boolean;
  stripeRefundId?: string | null;
  dispatchDate?: string | null;
  paidAt?: string | null;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  refundedAt?: string | null;
  notes?: string | null;
  customer?: StoreCustomer;
  shippingAddress?: StoreShippingAddress;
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
    mutationFn: (data: Partial<StoreSettings>) =>
      api.put<StoreSettings>('/store/settings', data),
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
    mutationFn: ({
      id,
      trackingNumber,
    }: {
      id: string;
      trackingNumber?: string;
    }) =>
      api.post<StoreOrder>(`/store/orders/${id}/ship`, {
        ...(trackingNumber ? { trackingNumber } : {}),
      }),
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
      restockSealed,
      amountMxn,
      notes,
    }: {
      id: string;
      sealedReturn?: boolean;
      restockSealed?: boolean;
      amountMxn?: number;
      notes?: string;
    }) =>
      api.post<StoreOrder>(`/store/orders/${id}/refund`, {
        sealedReturn,
        restockSealed,
        amountMxn,
        notes,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['store-orders'] }),
  });
}
