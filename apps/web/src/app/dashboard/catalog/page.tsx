'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useHasRole } from '@/hooks/use-has-role';
import { CatalogEditor, type AdminProduct, type CatalogForm, type ComponentOption } from '@/components/catalog/catalog-editor';

type List = { data: AdminProduct[]; meta: { total: number; page: number; pageSize: number } };
export default function CommercialCatalogPage() {
  const allowed = useHasRole('admin', 'inventory_manager');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminProduct | 'new' | null>(null);
  const queryClient = useQueryClient();
  const list = useQuery<List>({ queryKey: ['commercial-catalog', page], queryFn: () => api.get('/commercial-catalog', { params: { page: String(page), pageSize: '100' } }), enabled: allowed });
  const options = useQuery<ComponentOption[]>({ queryKey: ['commercial-components'], queryFn: () => api.get('/commercial-catalog/components/options'), enabled: allowed });
  async function save(data: CatalogForm) {
    if (editing === 'new') await api.post('/commercial-catalog', data);
    else await api.put(`/commercial-catalog/${data.publicId}`, data);
    setEditing(null);
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['commercial-catalog'] }), queryClient.invalidateQueries({ queryKey: ['commercial-components'] })]);
  }
  if (!allowed) return <p role="alert">Tu cuenta no tiene acceso a la administración del catálogo comercial.</p>;
  return <div className="grid gap-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-bold">Catálogo de tienda</h2><p className="text-sm text-muted-foreground">Fichas comerciales independientes del inventario clínico anterior.</p></div><Link className="underline" href="/dashboard/inventory">Volver a inventario</Link></div>
    <p className="rounded-lg border p-3 text-sm">Inventario sin inicializar · Precios pendientes · Compras desactivadas. Los borradores y archivados no se muestran en la tienda conectada. Un kit se oculta si alguno de sus componentes deja de estar publicado.</p>
    {list.isLoading && <p role="status">Cargando fichas…</p>}
    {(list.isError || options.isError) && <div role="alert"><p>No se pudo cargar el catálogo. Comprueba la activación del módulo comercial.</p><button type="button" className="underline" onClick={() => { void list.refetch(); void options.refetch(); }}>Reintentar</button></div>}
    {editing !== null ? <CatalogEditor key={editing === 'new' ? 'new' : `${editing.publicId}-${editing.version}`} product={editing === 'new' ? undefined : editing} options={options.data || []} save={save} cancel={() => setEditing(null)} /> : <>
      <button type="button" className="justify-self-start rounded-md bg-primary px-4 py-2 text-primary-foreground" onClick={() => setEditing('new')} disabled={!options.data}>Nueva ficha</button>
      {list.data?.data.length === 0 && <p>No hay fichas comerciales. La importación inicial crea borradores y no modifica saldos previos.</p>}
      <ul className="grid gap-3">{list.data?.data.map(p => <li key={p.publicId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"><div><h3 className="font-semibold">{p.name}</h3><p className="text-sm">{p.presentation} · {p.publicId} · {p.publication === 'published' ? 'Publicado' : p.publication === 'archived' ? 'Archivado' : 'Borrador'}</p>{p.reviewNote && <p className="text-sm text-amber-700">Validación pendiente: {p.reviewNote}</p>}</div><button type="button" className="rounded-md border px-3 py-2" aria-label={`Editar ${p.name}`} onClick={() => setEditing(p)}>Editar</button></li>)}</ul>
      {list.data && <nav aria-label="Páginas de fichas" className="flex gap-3"><button type="button" disabled={page === 1} onClick={() => setPage(p => p - 1)}>Anterior</button><span>Página {page}</span><button type="button" disabled={page * 100 >= list.data.meta.total} onClick={() => setPage(p => p + 1)}>Siguiente</button></nav>}
    </>}
  </div>;
}
