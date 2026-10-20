import { BadRequestException } from '@nestjs/common';
import { SaveCommercialProductDto } from './dto/save-commercial-product.dto';

/** Product media only; never use the clinical image controller or signed/private URLs. */
export function assertCommercialImage(src: string, mediaOrigins: string[]) {
  if (/^\/products\/[a-zA-Z0-9._-]+\.(webp|png|jpe?g|avif)$/.test(src)) return;
  let url: URL;
  try { url = new URL(src); } catch { throw new BadRequestException('Imagen: usa /products/archivo o una URL pública autorizada'); }
  if (url.protocol !== 'https:' || src.includes('\\') || !/^\/(products|catalog)\/[a-zA-Z0-9._/-]+$/.test(url.pathname) || !mediaOrigins.includes(url.origin) || url.username || url.password || url.search || url.hash || !/\.(webp|png|jpe?g|avif)$/i.test(url.pathname)) {
    throw new BadRequestException('Imagen fuera de los orígenes públicos autorizados o con parámetros privados');
  }
}

export function validateCommercialContent(dto: SaveCommercialProductDto, mediaOrigins: string[]) {
  for (const field of ['name', 'presentation', 'description', 'usage'] as const) {
    if (!dto[field]?.trim()) throw new BadRequestException(`Falta ${field}`);
  }
  if ((dto.kind === 'kit') !== (dto.category === 'kits')) throw new BadRequestException('La categoría Kit debe corresponder al tipo kit');
  if (dto.kind === 'product' && dto.components.length) throw new BadRequestException('Un producto individual no tiene componentes');
  if (dto.kind === 'kit' && !dto.components.length) throw new BadRequestException('El kit requiere una composición confirmada');
  if (['ref-1325', 'ref-1330'].includes(dto.publicId) && !dto.reviewNote?.trim()) throw new BadRequestException('Esta presentación conserva una validación pendiente');
  if (dto.publicId === 'ref-1330' && dto.presentation !== 'Presentación por confirmar') throw new BadRequestException('La presentación de vitamina D sigue pendiente de confirmación');
  const ids = dto.components.map(c => c.publicId);
  if (new Set(ids).size !== ids.length || ids.includes(dto.publicId)) throw new BadRequestException('Componentes repetidos o autorreferencia');
  if (dto.cautions.some(c => !c.trim()) || dto.gallery.some(g => !g.label.trim())) throw new BadRequestException('Completa cuidados y etiquetas de imágenes');
  assertCommercialImage(dto.image, mediaOrigins);
  dto.gallery.forEach(g => assertCommercialImage(g.src, mediaOrigins));
  if (new Set(dto.gallery.map(g => g.src)).size !== dto.gallery.length) throw new BadRequestException('Hay imágenes repetidas en la galería');
}

export const PUBLIC_CATEGORIES = [
  { id: 'shampoocapilar', label: 'Shampoo y acondicionador' }, { id: 'locioncapilar', label: 'Loción capilar' },
  { id: 'capsulasorales', label: 'Cápsulas orales' }, { id: 'suplementoalimenticio', label: 'Suplemento alimenticio' }, { id: 'kits', label: 'Kit' },
] as const;
