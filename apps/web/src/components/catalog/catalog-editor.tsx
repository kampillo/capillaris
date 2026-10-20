'use client';

import { cloneElement, useId, useState, type FormEvent, type ReactElement } from 'react';

export type GalleryImage = { src: string; label: string; width: number; height: number };
export type ComponentOption = { publicId: string; name: string; presentation: string; publication: string };
export type CatalogForm = { publicId: string; sku?: string | null; name: string; category: string; presentation: string; description: string; contents: string[]; usage: string; cautions: string[]; reviewNote?: string | null; image: string; width: number; height: number; gallery: GalleryImage[]; kind: string; publication: string; featured: boolean; sortOrder: number; version?: number; components: { publicId: string; quantity: number }[] };
export type AdminProduct = Omit<CatalogForm, 'components'> & { inventoryProductId?: string | null; inventoryState: string; priceState: string; components: { quantity: number; component: ComponentOption }[] };
const categories = [['shampoocapilar', 'Shampoo y acondicionador'], ['locioncapilar', 'Loción capilar'], ['capsulasorales', 'Cápsulas orales'], ['suplementoalimenticio', 'Suplemento alimenticio'], ['kits', 'Kit']];
const fieldClass = 'min-w-0 w-full rounded-md border bg-background p-2 text-sm';
const buttonClass = 'rounded-md border px-3 py-2 text-sm disabled:opacity-50';
function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) { const id = useId(); return <div className="grid min-w-0 gap-1 text-sm font-medium"><label htmlFor={id}>{label}</label>{cloneElement(children, { id })}</div>; }
const blank: CatalogForm = { publicId: '', name: '', category: 'shampoocapilar', presentation: '', description: '', contents: [], usage: '', cautions: [], image: '', width: 533, height: 800, gallery: [{ src: '', label: 'Frente', width: 1067, height: 1600 }], kind: 'product', publication: 'draft', featured: false, sortOrder: 0, components: [] };

export function CatalogEditor({ product, options, save, cancel }: { product?: AdminProduct; options: ComponentOption[]; save: (data: CatalogForm) => Promise<void>; cancel: () => void }) {
  const [form, setForm] = useState<CatalogForm>(() => product ? { ...product, components: product.components.map(c => ({ publicId: c.component.publicId, quantity: c.quantity })) } : blank);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  function change<K extends keyof CatalogForm>(key: K, value: CatalogForm[K]) { setForm(current => ({ ...current, [key]: value })); }
  function galleryChange(index: number, patch: Partial<GalleryImage>) { change('gallery', form.gallery.map((g, i) => i === index ? { ...g, ...patch } : g)); }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setSaving(true);
    try {
      // Never send internal source metadata, authors, price or inventory fields.
      const payload: CatalogForm = { publicId: form.publicId, sku: form.sku || undefined, name: form.name, category: form.category, presentation: form.presentation, description: form.description, contents: form.contents.filter(Boolean), usage: form.usage, cautions: form.cautions.filter(Boolean), reviewNote: form.reviewNote || undefined, image: form.image, width: form.width, height: form.height, gallery: form.gallery, kind: form.kind, publication: form.publication, featured: form.featured, sortOrder: form.sortOrder, components: form.components, ...(form.version ? { version: form.version } : {}) };
      await save(payload);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar'); }
    finally { setSaving(false); }
  }
  return <form onSubmit={submit} className="grid gap-5 rounded-lg border p-4 sm:p-6" aria-label={product ? 'Editar ficha comercial' : 'Crear ficha comercial'}>
    <h3 className="text-xl font-semibold">{product ? `Editar ${product.name}` : 'Nueva ficha comercial'}</h3>
    <p className="text-sm text-muted-foreground">Inventario sin inicializar. Precio, moneda y vigencia pendientes. Esta ficha no modifica existencias clínicas ni habilita compras.</p>
    {product?.inventoryProductId && <p className="text-sm">Esta presentación ya tiene identidad de inventario. Para otro SKU o presentación, crea otra ficha.</p>}
    {error && <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p>}
    <fieldset disabled={saving} className="grid gap-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Identificador público estable"><input className={fieldClass} required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={form.publicId} disabled={!!product} onChange={e => change('publicId', e.target.value)} /></Field>
        <Field label="SKU comercial (opcional)"><input className={fieldClass} maxLength={50} disabled={!!product?.inventoryProductId} value={form.sku || ''} onChange={e => change('sku', e.target.value)} /></Field>
        <Field label="Nombre"><input className={fieldClass} required maxLength={255} value={form.name} onChange={e => change('name', e.target.value)} /></Field>
        <Field label="Presentación"><input className={fieldClass} required maxLength={255} disabled={!!product?.inventoryProductId} value={form.presentation} onChange={e => change('presentation', e.target.value)} /></Field>
        <Field label="Categoría"><select className={fieldClass} value={form.category} onChange={e => { change('category', e.target.value); change('kind', e.target.value === 'kits' ? 'kit' : 'product'); if (e.target.value !== 'kits') change('components', []); }}>{categories.filter(([id]) => !product || (product.kind === 'kit' ? id === 'kits' : id !== 'kits')).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        <Field label="Publicación"><select className={fieldClass} value={form.publication} onChange={e => change('publication', e.target.value)}><option value="draft">Borrador</option><option value="published">Publicado</option><option value="archived">Archivado</option></select></Field>
      </div>
      <Field label="Descripción pública"><textarea className={fieldClass} required rows={3} maxLength={10000} value={form.description} onChange={e => change('description', e.target.value)} /></Field>
      {form.kind === 'product' && <Field label="Ingredientes destacados (uno por línea)"><textarea className={fieldClass} rows={4} value={form.contents.join('\n')} onChange={e => change('contents', e.target.value.split('\n'))} /></Field>}
      {form.kind === 'kit' && <section className="grid gap-3" aria-label="Composición del kit"><h4 className="font-semibold">Componentes confirmados</h4><p className="text-sm">Las cantidades corresponden a presentaciones completas. Solo se admiten productos individuales. Para publicar el kit, publica antes sus componentes.</p>{form.components.map((c, i) => <div key={i} className="grid gap-2 rounded border p-2 sm:grid-cols-[1fr_7rem_auto]">
        <Field label={`Componente ${i + 1}`}><select className={fieldClass} required value={c.publicId} onChange={e => change('components', form.components.map((x, n) => n === i ? { ...x, publicId: e.target.value } : x))}><option value="">Seleccionar producto</option>{options.filter(x => x.publicId !== form.publicId).map(x => <option key={x.publicId} value={x.publicId}>{x.name} · {x.presentation}{x.publication !== 'published' ? ' (sin publicar)' : ''}</option>)}</select></Field>
        <Field label={`Cantidad ${i + 1}`}><input className={fieldClass} type="number" min={1} max={1000} required value={c.quantity} onChange={e => change('components', form.components.map((x, n) => n === i ? { ...x, quantity: Number(e.target.value) } : x))} /></Field>
        <button className={buttonClass} type="button" onClick={() => change('components', form.components.filter((_, n) => n !== i))}>Quitar componente {i + 1}</button>
      </div>)}<button className={`${buttonClass} justify-self-start`} type="button" onClick={() => change('components', [...form.components, { publicId: '', quantity: 1 }])}>Añadir componente</button></section>}
      <Field label="Modo de uso público"><textarea className={fieldClass} required rows={3} value={form.usage} onChange={e => change('usage', e.target.value)} /></Field>
      <Field label="Cuidados (uno por línea)"><textarea className={fieldClass} required rows={4} value={form.cautions.join('\n')} onChange={e => change('cautions', e.target.value.split('\n'))} /></Field>
      <Field label="Aviso público de validación pendiente"><textarea className={fieldClass} rows={2} maxLength={2000} value={form.reviewNote || ''} onChange={e => change('reviewNote', e.target.value)} /></Field>
      <section className="grid gap-3" aria-label="Imágenes del producto"><h4 className="font-semibold">Imagen principal y galería</h4><p className="text-sm">Usa rutas /products/ existentes o URL HTTPS de medios públicos autorizados. No uses imágenes clínicas, enlaces firmados ni archivos privados.</p>
        <Field label="Imagen principal"><input className={fieldClass} required maxLength={500} value={form.image} onChange={e => change('image', e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Ancho de imagen principal"><input className={fieldClass} required type="number" min={1} max={8000} value={form.width} onChange={e => change('width', Number(e.target.value))} /></Field><Field label="Alto de imagen principal"><input className={fieldClass} required type="number" min={1} max={8000} value={form.height} onChange={e => change('height', Number(e.target.value))} /></Field></div>
        {form.gallery.map((g, i) => <fieldset key={i} className="grid gap-2 rounded border p-3"><legend>Vista {i + 1}</legend><Field label={`URL de vista ${i + 1}`}><input className={fieldClass} required value={g.src} onChange={e => galleryChange(i, { src: e.target.value })} /></Field><div className="grid gap-2 sm:grid-cols-3"><Field label={`Etiqueta de vista ${i + 1}`}><input className={fieldClass} required value={g.label} onChange={e => galleryChange(i, { label: e.target.value })} /></Field><Field label={`Ancho de vista ${i + 1}`}><input className={fieldClass} type="number" required min={1} max={8000} value={g.width} onChange={e => galleryChange(i, { width: Number(e.target.value) })} /></Field><Field label={`Alto de vista ${i + 1}`}><input className={fieldClass} type="number" required min={1} max={8000} value={g.height} onChange={e => galleryChange(i, { height: Number(e.target.value) })} /></Field></div><div className="flex flex-wrap gap-2"><button className={buttonClass} type="button" disabled={i === 0} onClick={() => { const gallery = [...form.gallery]; [gallery[i - 1], gallery[i]] = [gallery[i], gallery[i - 1]]; change('gallery', gallery); }}>Subir vista {i + 1}</button><button className={buttonClass} type="button" disabled={form.gallery.length === 1} onClick={() => change('gallery', form.gallery.filter((_, n) => n !== i))}>Quitar vista {i + 1}</button></div></fieldset>)}
        <button className={`${buttonClass} justify-self-start`} type="button" disabled={form.gallery.length >= 20} onClick={() => change('gallery', [...form.gallery, { src: '', label: '', width: 1067, height: 1600 }])}>Añadir vista</button>
      </section>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Orden en tienda"><input className={fieldClass} type="number" required min={0} max={100000} value={form.sortOrder} onChange={e => change('sortOrder', Number(e.target.value))} /></Field><label className="flex items-center gap-2"><input type="checkbox" checked={form.featured} onChange={e => change('featured', e.target.checked)} />Destacar en portada</label></div>
      <div className="flex flex-wrap gap-3"><button className="rounded-md bg-primary px-4 py-2 text-primary-foreground" type="submit">{saving ? 'Guardando…' : 'Guardar ficha'}</button><button className={buttonClass} type="button" onClick={cancel}>Cancelar</button></div>
    </fieldset>
  </form>;
}
