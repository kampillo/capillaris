> Registro de la etapa inicial. Para la identidad y edición central vigentes, consultar [Productos unificados](productos-unificados.md).

# Catálogo comercial — etapa 1 preparada, sin activación productiva

La administración `/dashboard/catalog` crea y edita fichas por presentación, SKU opcional, categoría, descripción, ingredientes, uso, cuidados, aviso público, imagen principal, galería ordenada, destacados y componentes de kits. Se accede desde Inventario. Borrador, publicado y archivado son estados explícitos. No hay checkout, pagos, pedidos ni movimientos de stock.

## Datos y límites

- `CommercialProduct` y `CommercialKitComponent` son tablas nuevas. Un enlace opcional único con `Product` permite su futura proyección técnica; no hay enlaces a recetas ni pacientes. La importación deja ese enlace nulo y no toca `StockBalance`. Se ignora el inventario anterior; no se borra ni se migra.
- Cada ficha es una presentación comercial con `publicId` estable. Los 32 identificadores `ref-*` conservan la identidad visual de la tienda; no se convierten en UUID clínicos ni se emparejan por nombres.
- Inventario: `uninitialized`. Precio/moneda/vigencia: `pending`. La API y las restricciones SQL impiden confirmar precios o inicializar stock en esta etapa. Sin inventario no significa agotado.
- Vitamina D `ref-1330` conserva presentación por confirmar y aviso; minerales `ref-1325` conserva aviso de composición. No se permite eliminar silenciosamente estos pendientes desde este editor.
- Medios: se administran rutas públicas `/products/` y URLs HTTPS autorizadas bajo /products/ o /catalog/, sin parámetros ni credenciales. Las 73 vistas actuales siguen servidas por la tienda con las mismas rutas. No se usa el controlador de imágenes clínicas. No se implementa subida a Drive ni a almacenamiento privado: para nuevas fotografías se necesita una URL pública del repositorio de medios aprobado.
- `COMMERCIAL_MEDIA_ORIGINS` permite ampliar explícitamente los orígenes públicos de imágenes cuando se revise su hosting. No incluir buckets clínicos ni URLs firmadas. No se modificó esta configuración en producción.

## Seguridad y contrato

- `/api/v1/commercial-catalog`: GET listado/detalle, POST crear, PUT reemplazar contenido con versión. Solo `admin` e `inventory_manager`, con guard adicional que excluye roles clínicos restringidos incluso en cuentas mixtas. No se asignan roles nuevos ni se cambian cuentas.
- `/api/v1/commercial-catalog/components/options`: opciones comerciales individuales para el editor.
- Solo `GET /api/v1/storefront/catalog` es público. Devuelve 404 por defecto; requiere `COMMERCIAL_CATALOG_PUBLIC_ENABLED=true`. CORS se abre únicamente para este GET exacto; el resto conserva la política existente. No hay escritura pública.
- Contrato `schemaVersion: 1`: categorías y fichas con `id` público, nombre, presentación, categoría, descripción, ingredientes/componentes públicos, uso, cuidados, aviso, imagen/galería, destacados/orden y estados pendientes. Se construye con lista explícita de campos; nunca serializa un registro Prisma mediante spread.
- Se excluyen UUID internos, SKU interno de administración, autores, procedencia de importación, notas, movimientos, cantidades de stock y relaciones clínicas. El consumidor también rechaza campos ajenos al contrato de ficha.
- Los kits solo admiten componentes individuales existentes, cantidades enteras positivas y sin repeticiones ni autorreferencias. Para publicar un kit deben estar publicados sus componentes. Si se retira uno, el kit desaparece de la proyección pública.
- Las ediciones usan `version` para impedir sobrescrituras concurrentes. No hay cálculo de existencias ni descuento de componentes en esta fase.

## Fuente e importación

`scripts/catalog/storefront-v1.json` congela las 32 fichas/16 kits y 73 vistas del commit `897a386` de la tienda. Conserva los 33 índices de procedencia de la reconciliación original, sin convertirlos en identificadores de producto. La composición usa referencias explícitas y una unidad de cada presentación descrita. En los kits cuyo listado genérico dice “Minoxidil Cápsulas”, la concentración se respalda en el nombre completo de la misma ficha: 1334/1339/1342 → ref-226 (2.5 mg), 1335/1340/1343 → ref-227 (5 mg), 1338 → ref-224 (1 mg). No se infiere disponibilidad.

El importador no carga `.env`. Por defecto solo imprime un reporte sin conexión:

```sh
node scripts/catalog/run.cjs > reporte-offline.json
```

Ese reporte offline **no autoriza aplicar**, porque no comprobó coincidencias existentes. Para un destino aislado, inyectar `CATALOG_DATABASE_URL` por un canal seguro; el guard exige loopback y un nombre `capillaris_catalog_test_*`:

```sh
node scripts/catalog/run.cjs --fingerprint
node scripts/catalog/run.cjs --database > reporte-destino.json
# Revisar huella, 32 identidades, borradores, 73 vistas de la fuente y ausencia de conflictos.
node scripts/catalog/run.cjs --database --apply --plan reporte-destino.json
```

La aplicación vuelve a calcular el reporte dentro de una transacción serializable. Si cambió el destino, la fuente o una ficha, exige otro reporte. Una coincidencia por identidad, SKU o nombre+presentación ajena a la importación se marca como conflicto y aborta toda la operación. `sourceKey`+`sourceHash` hacen que repetirla omita las fichas ya importadas, preservando ediciones posteriores. No sobrescribe ni fusiona el inventario clínico anterior. La importación crea **borradores**.

## Conexión de la tienda

La tienda conserva exportación estática, `/tienda`, filtros, tarjetas, diálogos y rutas de imágenes. `NEXT_PUBLIC_CATALOG_API_URL` ausente mantiene el catálogo visual existente durante la preparación. Esta URL es pública, nunca un token.

Una vez configurada, la API central es la única fuente visible: lectura sin credenciales y sin caché, recarga al recuperar foco y actualización mientras la página está visible. Los cambios de contenido no requieren editar código ni desplegar de nuevo la tienda. Una caída, respuesta inválida o timeout vacía la vista y muestra “No podemos consultar el catálogo…” con reintento; no vuelve silenciosamente al catálogo antiguo ni inventa agotados, precios o cantidades.

## Verificación aislada

No iniciar el AppModule clínico para estas pruebas. La fixture mínima solo contiene el módulo comercial, dos tablas comerciales y actores sintéticos. No lee pacientes ni cuentas reales.

```sh
node --test scripts/tests/commercial-catalog.test.cjs
# Con PostgreSQL sintético y migración comercial ya aplicada, URL loopback explícita:
node --test scripts/tests/commercial-catalog.local.e2e.cjs
# Preview opcional, también limitada por CATALOG_TEST_DATABASE_URL:
node scripts/tests/commercial-catalog.preview.local.cjs
```

La preview sintética usa puerto 6032; las copias locales de administración y tienda usan 6033/6034. El navegador se prueba con `capillaris-landing/scripts/catalog-integration.local.mjs`. El script solo admite loopback y genera capturas/reporte en `evidence/catalog-integration/`, ignorado por Git. La clave literal de la fixture es exclusivamente de prueba y no se usa en el producto.

## Activación futura: requiere revisión antes de producción

1. Revisar el diff y seleccionar únicamente los archivos de esta etapa. El checkout clínico ya tenía cambios ajenos, incluida otra migración sin confirmar. **No ejecutar `prisma migrate deploy` sobre ese árbol sin revisar todas las migraciones pendientes.** Preparar un release limpio con la base aprobada y este cambio; no incorporar automáticamente enfermería, tratamientos, seeds ni importadores clínicos.
2. Verificar respaldo recuperable, rama Neon exacta y revisión desplegada mediante el procedimiento autorizado. No usar una URL tomada de `.env` por suposición. Comparar el historial de migraciones con el release y revisar que la nueva SQL solo crea `commercial_products`, `commercial_kit_components`, índices y restricciones. Aplicar únicamente el conjunto de migraciones expresamente aprobado. Esta tarea no lo ejecutó en producción.
3. Desplegar el backend y administración con `COMMERCIAL_CATALOG_PUBLIC_ENABLED` ausente/false. Verificar que la ruta pública devuelve 404 y escrituras anónimas 401, sin abrir rutas clínicas.
4. Tras aprobación específica para importar, inyectar la conexión productiva al proceso de importación sin imprimirla. Obtener primero la huella sin conexión con `--fingerprint`. Para un destino no aislado el script además exige `CATALOG_IMPORT_APPROVAL=approved-after-review`, `--approve-production` y `--expect-target HUELLA_REVISADA`, tanto al generar el reporte `--database` como al aplicar `--database --apply --plan reporte-productivo.json`. Revisar y conservar el reporte previo; no usar el offline.
5. Revisar las 32 fichas en administración. Publicar primero individuales y luego kits aprobados. Mantener los dos pendientes de producto y todos los precios pendientes. Comprobar galerías, composición y ausencia de campos internos.
6. Aprobar y activar únicamente la lectura pública mediante `COMMERCIAL_CATALOG_PUBLIC_ENABLED=true`. Verificar JSON y CORS desde el origen público, sin sesiones clínicas, y rechazo de POST/PUT anónimos.
7. Probar una preview de tienda con `NEXT_PUBLIC_CATALOG_API_URL=https://API_APROBADA/api/v1/storefront/catalog`; validar móvil/escritorio, edición reflejada, retirada de publicación, caída de API y galerías. Solo después aprobar el despliegue de la tienda. No requiere DNS ni checkout.
8. Reversión: retirar la conexión de la tienda y desplegar su modo visual previo; desactivar la lectura pública. Conservar las tablas y borradores comerciales; no borrar datos ni revertir otras migraciones automáticamente.

Quedan fuera de esta etapa: precios confirmados, inventario activo, reservas, pedidos/pagos, devoluciones y descuento de stock. No se ejecutó ningún paso productivo de este plan.

## Resultados de esta preparación (20 de octubre de 2026)

- 7 pruebas de política/importación y 9 pruebas PostgreSQL/HTTP: todas pasan. Incluyen anonimato, roles mixtos, campos internos, borradores, publicación de kits, importación repetida, conflicto sin escritura parcial, cantidades y bloqueo optimista.
- 4 pruebas del consumidor público: todas pasan; rechaza campos clínicos/internos, medios privados, versiones incompatibles y estados de precio/stock no habilitados.
- 5 comprobaciones de navegador con Chrome y perfil aislado: 32 fichas, edición de descripción/galería reflejada en la tienda, borradores y kits dependientes ocultos, creación desde el editor y caída de API sin fallback. 390/1440 px, sin errores de página ni desbordamiento horizontal.
- Tipos API/web y lint de tienda pasan. Compilan API Nest y administración Next 14. La tienda se exporta estáticamente tanto sin conexión configurada como con conexión central habilitada en la copia local.
- El build local de Turbopack encontró EPERM al abrir el puerto auxiliar de CSS. Se verificaron ambas exportaciones con `next build --webpack`; no se cambió el bundler/configuración del repositorio.
- PostgreSQL 16.14 se creó en loopback, base `capillaris_catalog_test_stage1`; solo contenía las dos tablas comerciales. Ninguna conexión con Neon ni migración productiva.
- Se preservaron por comparación 35 archivos de código/documentación que ya tenían cambios ajenos. HEAD se mantuvo en `db7c747` (sistema) y `7b2a1ee` (tienda). No hubo commits, push ni despliegues.

Las capturas e informes completos se conservaron en la carpeta local de verificación de la tarea; los scripts reproducibles sí forman parte de los repositorios.

## Revisión de release posterior

La verificación directa de Railway y Vercel encontró que producción ya está en `8aa7dbc`, cinco commits por delante del checkout local `main@db7c747`. El candidato de release se reconstruyó desde `8aa7dbc` y preserva entregas, unidades de stock, auditoría, sesiones revocables, CORS estricto y Swagger restringido. No desplegar este checkout antiguo completo. El plan vigente, la lista exacta de archivos propios/35 ajenos, los destinos y las aprobaciones están en [catalogo-comercial-release.md](catalogo-comercial-release.md).

Se añadió `inventoryProductId` privado, único y opcional; no se importa ni se admite en DTOs. Una ficha individual podrá vincular una proyección `Product` nueva en una fase posterior aprobada. El catálogo será su único editor: PostgreSQL sincroniza nombre/SKU/descripción/imagen y rechaza divergencias. Las presentaciones/SKU/tipo y el enlace quedan estables una vez vinculado; un kit virtual no puede tener stock propio. Los saldos previos no son elegibles para vinculación en esta fase. La migración ahora es transaccional y protege también el grafo de kits mediante triggers.

Las pruebas adicionales usan bases PostgreSQL nuevas e independientes. El informe de release distingue pruebas reales de base de datos, identidades sintéticas y mocks. No se verificó ni se modificó el historial de migraciones productivo.
