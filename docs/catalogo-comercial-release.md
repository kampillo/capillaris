> Registro de la etapa inicial. Para la identidad y edición central vigentes, consultar [Productos unificados](productos-unificados.md).

# Revisión y plan selectivo de release del catálogo

Estado: preparado localmente para revisión. No hay commits, push, cambios de rama del usuario, despliegues ni operaciones sobre datos productivos. No se leyeron secretos ni registros de pacientes.

## Versiones y destinos verificados por metadatos

| Componente | Destino exacto | Versión observada |
|---|---|---|
| API | Railway proyecto `590b4949-613e-415f-bafb-9af7f43a4d13`, entorno `6cb034dc-cb1a-4ffb-9519-8e91111e11da` (production), servicio `17fe512c-7c52-4988-9efd-74ed4ec667ed` | Deployment `4b8a0e3b-7596-4bd0-baa6-d536b72d4ec4`, SUCCESS, rama main, SHA `8aa7dbcbfd3b5fcffb5889ca3022400e43e05029` |
| Administración | Vercel equipo `team_KGp1pf3Fq2jEAGrK7EU00nPy`, proyecto `prj_znBAzXzbvHILcF3Sxcdt0Ld5GY97` / capillaris-web, raíz apps/web | `dpl_GRvQS9p2mTmJBtGA9Y7Qn8hFUvj6`, READY, mismo SHA `8aa7dbc`, main |
| Tienda | Vercel mismo equipo, proyecto `prj_uA1Lz284vUTWoV7ieAaboUkfZt5x` / capillaris-landing, raíz del repositorio | `dpl_7k8fTFjjB4X3p42o3dteXaQi7qab`, READY, main, SHA `7b2a1ee75a442091db2dbfb296a13c8cff8ec2c9` |
| Base | Neon proyecto `holy-sea-52982481`, rama production `br-restless-glitter-anoikpmx` | Ready, primary/default. No se consultaron tablas productivas ni el historial de migraciones |

Railway confirmó activos los dominios `capillaris-production.up.railway.app` y `api.controlcapillaris.com`. La URL prevista para el consumidor es `https://capillaris-production.up.railway.app/api/v1/storefront/catalog`. La tienda conserva `https://www.capillaris.com.mx/tienda` y sus alias; no se requieren cambios DNS.

GitHub conservaba un deployment fallido anterior del mismo SHA. La lectura directa de Railway distinguió el intento FAILED `31daf554-66d8-490b-bf28-d1f6bb0ab033` del deployment SUCCESS posterior `4b8a0e3b-...`; no se asumió el estado del backend a partir del evento de GitHub.

El checkout local clínico sigue en main `db7c747`, cinco commits por detrás de producción. `origin/main`, develop y `release/2026-10-05-8aa7dbc` ya apuntaban localmente a `8aa7dbc`; no se hizo fetch ni checkout. La tienda local coincide con su SHA productivo. **No publicar el checkout clínico antiguo completo.**

## Base limpia y diferencias relevantes

Se exportaron 295 archivos de código/contratos/configuración explícitamente permitidos desde `8aa7dbc`, verificando sus hashes de blob Git. Se excluyeron entornos, dumps, credenciales, datos y evidencias privadas. Sobre esa base se construyó un candidato sin Git y sin variables productivas.

Se resolvieron tres conflictos de integración: esquema Prisma, listado responsive de inventario y ProductService. El candidato conserva los modelos Delivery/DeliveryLine y stockUnit, objetivos autorizados de dispensación, auditoría, authVersion/revocación de sesiones, controles de salidas, CORS explícito, Swagger privado en producción, validación de presentaciones ya entregadas y correcciones responsive. La protección comercial se incorpora dentro de la consulta de Product ya bloqueada en el servicio productivo.

Los cambios locales ajenos no se copiaron por conveniencia al release. Algunos ya tienen versiones publicadas en `8aa7dbc`; prevalece esa base productiva para el candidato. Los 35 archivos de código/documentación que estaban modificados o sin seguimiento antes del trabajo se compararon con su baseline y permanecen idénticos. La lista exacta propia/ajena se incluye al final de este documento.

## Una identidad y una administración para productos vendibles

`CommercialProduct.id` es la identidad maestra interna; `publicId` conserva las referencias públicas estables. SKU es un atributo opcional, no una clave de reconciliación por nombres. `inventoryProductId` es una FK privada, opcional y única hacia Product; un Product tampoco puede estar vinculado a dos fichas. El DTO no admite este campo y el contrato público no lo expone.

Las 32 fichas importadas mantienen el vínculo nulo. El importador no lee ni escribe Product/StockBalance ni infiere coincidencias con inventario anterior. No existe un endpoint para vincularlos o activar stock en esta fase.

En una fase de inventario aprobada: validar unidad física/presentación; crear directamente una proyección Product nueva para cada presentación individual, sin saldo implícito; establecer el enlace único; después inicializar existencias mediante conteo y movimientos aprobados. Las referencias previas no se reutilizan por similitud. Los productos antiguos se concilian/archivan explícitamente entonces; los insumos clínicos pueden permanecer fuera del catálogo público.

Una vez vinculado, Product es una proyección técnica para el ledger, no otro editor comercial. Los cambios de nombre/SKU/descripción/imagen del maestro se reflejan mediante trigger transaccional. ProductService y una protección SQL rechazan ediciones divergentes por el flujo anterior. SKU, presentación, tipo y vínculo no se cambian silenciosamente después de vincular: otra presentación requiere otra identidad. Las líneas históricas de entregas conservan sus snapshots.

El enlace no inicializa StockBalance. Un kit virtual usa sus componentes y no puede tener un Product de stock propio en este modelo; kits prearmados requerirían un flujo de armado expresamente aprobado. Ubicaciones, separación de venta/uso interno, reservas y pedidos son extensiones del mismo ledger por identidad, no catálogos o saldos paralelos de la tienda.

## Garantías revisadas

- Solo GET storefront/catalog es público y permanece desactivado por defecto. Anónimos no escriben; roles clínicos/mistos restringidos no administran. No se crearon usuarios, credenciales o permisos reales.
- Los DTOs rechazan stock, precio, procedencia, autores, enlaces de inventario y relaciones clínicas. Crear/importar no publica por omisión; la importación fuerza borradores. Publicar un kit requiere componentes publicados.
- Imágenes: rutas públicas acotadas, HTTPS en orígenes autorizados, sin credenciales, query, fragmentos, escapes codificados o rutas clínicas. La lectura pública revalida los medios almacenados; un registro corrupto devuelve indisponibilidad en lugar de filtrar una URL privada.
- Kits: componentes individuales, cantidades positivas, sin repeticiones ni autorreferencia. Triggers y serialización protegen el grafo incluso ante escrituras SQL concurrentes. El tipo de ficha es estable.
- El reporte de importación incluye destino, identidad de filas, versión/actualización, vínculo y hash de la fuente. Se recalcula bajo bloqueo transaccional; un reporte obsoleto o conflicto aborta. Repetir un reporte nuevo omite fichas importadas y conserva ediciones. Repetir el reporte antiguo se rechaza sin escribir.
- La SQL aditiva completa está entre BEGIN/COMMIT: dos tablas comerciales, índices/FK/checks y cuatro funciones/triggers de identidad/grafo/proyección. No hay borrado, backfill de existencias ni cambios de expedientes. No se modifica el inventario previo al aplicar la DDL.

## Evidencia y límites de las pruebas

| Grupo | Ejecución real | Sustituciones/límite |
|---|---|---|
| 140 regresiones y políticas | Código real, validadores, metadata de rutas, serializers Prisma y componentes | Repositorios/servicios externos simulados cuando corresponde; no son 140 pruebas PostgreSQL |
| 9 HTTP PostgreSQL | Nest/JWT/guards/DTOs/servicio reales y PostgreSQL 16.14 aislado | Identidades y consulta de usuarios sintéticas; no se usaron cuentas reales |
| 10 release PostgreSQL | Migración SQL completa, rollback por fallo, fallo a mitad de importación, ediciones, FK única, sincronización con Product, saldos anteriores sintéticos, ciclos SQL y lectura pública segura | PrismaClient real; stock sentinel de 7 unidades completamente sintético. No se probó la auditoría comercial con el middleware PrismaService completo |
| 4 consumidor público | Parser de contrato real: versión, campos privados, medios y estados | Payloads sintéticos |
| Navegador | Creación/edición/publicación/galerías, respuesta ante fallo y tamaños 390/1440 | API mínima comercial y sesión sintética; no se arrancó el AppModule clínico ni se ejercieron integraciones externas |

Todas las pruebas de base utilizaron bases nuevas `capillaris_catalog_test_release_*` en 127.0.0.1:55439, con el esquema versionado y sin pacientes. No se abrió la base de pruebas anterior para modificarlos ni se conectó a Neon. Las pruebas locales de rollback conservaron el saldo sentinel; los enlaces de prueba no se trasladan a la importación.

Compilar el candidato conserva las rutas productivas, incluida Entregas, y añade Catálogo. La tienda sigue exportándose estáticamente. La limitación local de Turbopack/CSS se verificó con Webpack sin cambiar configuración del repositorio.

No se afirma haber verificado el historial de migraciones productivo, un respaldo actual restaurable, sesiones reales, la auditoría comercial real sobre PostgreSQL ni todo el flujo clínico contra una base con datos. Ninguno de esos datos fue necesario para las comprobaciones locales.

## Pasos selectivos y nueva aprobación necesaria

1. **Preflight de metadatos:** volver a confirmar deployments/SHA/ramas y que el paquete revisado no cambió. Leer únicamente migration_name, checksum, finished_at y rolled_back_at de _prisma_migrations, y existencia de las dos tablas nuevas, mediante un canal SQL ya autorizado que no imprima la conexión. Comparar con las 14 migraciones de la base `8aa7dbc` y sus checksums. No obtener ni mostrar DATABASE_URL para esta revisión. Si hay diferencias, tablas comerciales preexistentes o migraciones pendientes ajenas, detener la activación.
2. **Aprobación de respaldo:** crear en Neon `holy-sea-52982481` una rama de respaldo nueva `pre-catalog-stage1-20261020` desde `br-restless-glitter-anoikpmx`, sin endpoint/compute adicional ni exportar datos; registrar ID, timestamp/LSN y confirmar recuperabilidad. El backup `br-old-hill-anuq01t2` de septiembre está archivado y no sustituye esta comprobación. No se creó un respaldo en esta tarea.
3. **Aprobación de migración:** únicamente `20261020070000_commercial_catalog`, con el hash del archivo revisado y destino Neon anterior. Con un release limpio y todas las 14 migraciones previas confirmadas como aplicadas, ejecutar el proceso de migración autorizado; no usar migrate deploy desde el checkout sucio. Si cualquier otra migración quedara pendiente, parar. Verificar tablas/constraints/triggers y que los enlaces comerciales estén vacíos. No inicializar saldos ni ejecutar seeds/importadores clínicos.
4. **Aprobación de código/despliegue:** formar un commit/release nuevo desde `8aa7dbc` más el patch selectivo revisado, repetir CI y aprobar expresamente commit/push y publicación en Railway/Vercel clínico. Push a main puede activar ambos despliegues. Mantener COMMERCIAL_CATALOG_PUBLIC_ENABLED ausente/false; registrar los SHA/deployments nuevos. No cambiar credenciales, roles ni CORS de las rutas clínicas.
5. **Aprobación de importación:** inyectar la conexión existente únicamente al proceso de importación por canal seguro, sin imprimirla. Ejecutar primero --fingerprint y --database para obtener el reporte del destino. El importador exige además --approve-production, --expect-target HUELLA y CATALOG_IMPORT_APPROVAL=approved-after-review para destinos no aislados. Revisar 32 creates o skips legítimos y cero conflictos; aplicar solo ese reporte con --apply --plan. Dejar las fichas en borrador, inventario uninitialized y precios pending; no enlazar Product anteriores.
6. **Aprobación editorial/publicación de fichas:** revisar las 32 fichas y 73 vistas; publicar individuales y luego kits aprobados. Mantener los pendientes de vitamina D/minerales y de precio/moneda/vigencia. No habilitar compra de medicamentos ni recopilar recetas/datos clínicos desde la tienda.
7. **Aprobación de API pública/configuración:** en el servicio Railway exacto, establecer únicamente COMMERCIAL_CATALOG_PUBLIC_ENABLED=true (puede provocar redeploy). Verificar GET público, proyección, medios, CORS y rechazo de escrituras anónimas. No abrir products/inventory clínicos ni crear claves para el navegador.
8. **Aprobación de tienda:** probar un preview de capillaris-landing con NEXT_PUBLIC_CATALOG_API_URL=https://capillaris-production.up.railway.app/api/v1/storefront/catalog. Ese cambio requiere build/deployment; no es configuración dinámica del HTML ya publicado. Tras validar edición, retirada, caída y móvil/escritorio, aprobar promoción/publicación en el proyecto exacto y alias actual. Sin DNS, checkout ni pagos.

Ningún paso productivo anterior se ejecutó. El historial SQL y respaldo son comprobaciones pendientes antes de una aprobación de DDL, no resultados asumidos.

## Reversión y recuperación

- Fallo de migración: su transacción revierte funciones/triggers/tablas nuevas; no aplicar un down destructivo sobre la base clínica. Se probó una falla antes de COMMIT con stock anterior sintético intacto.
- Fallo de importación: transacción única; incluso una falla después de crear fichas revierte filas/componentes. Conservar el reporte, corregir la causa y regenerarlo. No forzar coincidencias ni sobrescribir ediciones con la fuente congelada.
- Fallo público: retirar la conexión/promover el deployment anterior de tienda `dpl_7k8fTFjjB4X3p42o3dteXaQi7qab` y desactivar COMMERCIAL_CATALOG_PUBLIC_ENABLED. Conservar datos comerciales y el esquema aditivo.
- Si también falla el código clínico nuevo: recuperar los artefactos aprobados `dpl_GRvQS9p2mTmJBtGA9Y7Qn8hFUvj6` y Railway `4b8a0e3b-7596-4bd0-baa6-d536b72d4ec4` / SHA 8aa7dbc mediante el procedimiento de hosting autorizado. Registrar el estado; no reconstruir desde db7c747.
- Una restauración completa de Neon a un punto anterior puede perder escrituras clínicas posteriores. Requiere otra aprobación y conciliación; priorizar desactivación de la función y recuperación selectiva comercial. No restaurar ni copiar bases completas automáticamente.

## Archivos propios y ajenos

La tabla exacta se genera a continuación con estados respecto al baseline local; el patch de release se calcula por separado respecto a 8aa7dbc. Los hashes, manifests y resultados quedan en la carpeta release-review de la tarea. Los 35 ajenos no forman una lista de cambios para publicar.

### Archivos propios locales

| Repo | Estado | Ruta |
|---|---|---|
| system | new | `apps/api/prisma/migrations/20261020070000_commercial_catalog/migration.sql` |
| system | modified | `apps/api/prisma/schema.prisma` |
| system | modified | `apps/api/src/app.module.ts` |
| system | modified | `apps/api/src/main.ts` |
| system | new | `apps/api/src/modules/commercial-catalog/commercial-catalog.controller.ts` |
| system | new | `apps/api/src/modules/commercial-catalog/commercial-catalog.module.ts` |
| system | new | `apps/api/src/modules/commercial-catalog/commercial-catalog.policy.ts` |
| system | new | `apps/api/src/modules/commercial-catalog/commercial-catalog.service.ts` |
| system | new | `apps/api/src/modules/commercial-catalog/dto/save-commercial-product.dto.ts` |
| system | modified | `apps/api/src/modules/products/products.service.ts` |
| system | new | `apps/web/src/app/dashboard/catalog/page.tsx` |
| system | modified | `apps/web/src/app/dashboard/inventory/page.tsx` |
| system | new | `apps/web/src/components/catalog/catalog-editor.tsx` |
| system | new | `docs/catalogo-comercial-etapa1.md` |
| system | new | `docs/catalogo-comercial-release.md` |
| system | new | `scripts/catalog/import-catalog.ts` |
| system | new | `scripts/catalog/run.cjs` |
| system | new | `scripts/catalog/storefront-v1.json` |
| system | new | `scripts/tests/commercial-catalog.local.e2e.cjs` |
| system | new | `scripts/tests/commercial-catalog.preview.local.cjs` |
| system | new | `scripts/tests/commercial-catalog.release.local.e2e.cjs` |
| system | new | `scripts/tests/commercial-catalog.test.cjs` |
| store | new | `CATALOG-INTEGRATION.md` |
| store | new | `scripts/catalog-integration.local.mjs` |
| store | new | `scripts/storefront-contract.test.mjs` |
| store | modified | `src/app/layout.tsx` |
| store | modified | `src/app/tienda/page.tsx` |
| store | new | `src/components/catalog-provider.tsx` |
| store | modified | `src/components/featured-products.tsx` |
| store | modified | `src/components/product-catalog.tsx` |
| store | modified | `src/components/product-details.tsx` |
| store | modified | `src/content/catalog.ts` |
| store | new | `src/lib/storefront-contract.ts` |

### 35 archivos ajenos de código/documentación, preservados

| Estado inicial | Ruta |
|---|---|
| ?? | `apps/api/src/common/clinical-workspace.ts` |
| M | `apps/api/src/common/guards/roles.guard.ts` |
| M | `apps/api/src/modules/auth/auth.controller.ts` |
| M | `apps/api/src/modules/nursing/nursing.controller.ts` |
| M | `apps/api/src/modules/nursing/nursing.service.ts` |
| ?? | `apps/api/src/modules/treatments/treatment-care.controller.ts` |
| ?? | `apps/api/src/modules/treatments/treatment-care.service.ts` |
| M | `apps/api/src/modules/treatments/treatments.module.ts` |
| M | `apps/web/src/app/dashboard/layout.tsx` |
| M | `apps/web/src/app/dashboard/nursing/[id]/page.tsx` |
| M | `apps/web/src/app/dashboard/nursing/page.tsx` |
| ?? | `apps/web/src/app/dashboard/treatment-care/[id]/page.tsx` |
| ?? | `apps/web/src/app/dashboard/treatment-care/page.tsx` |
| M | `apps/web/src/components/clinic/nursing-assignments.tsx` |
| ?? | `apps/web/src/components/clinic/workspace-patients.tsx` |
| M | `apps/web/src/lib/roles.ts` |
| ?? | `docs/auditoria-2026-09-21/cobertura.md` |
| ?? | `docs/auditoria-2026-09-21/evidencias.md` |
| ?? | `docs/auditoria-2026-09-21/inventario.md` |
| ?? | `docs/auditoria-integral-2026-09-21.md` |
| M | `docs/checklist-cierre-revisado-2026-09-11.md` |
| ?? | `docs/comparacion-formatos-enfermeria-2026-09-21.md` |
| ?? | `docs/diagnostico-mapa-sistema-2026-09-21.md` |
| ?? | `docs/direccion-de-trabajo.md` |
| M | `docs/enfermeria-acceso-y-qa.md` |
| ?? | `docs/qa-develop-enfermeria-2026-09-21.md` |
| ?? | `docs/qa-manual-enfermeria-2026-09-21.md` |
| M | `packages/shared/src/enums.ts` |
| ?? | `scripts/audit/defensive-checks.cjs` |
| ?? | `scripts/audit/develop-audit.cjs` |
| ?? | `scripts/audit/legacy-audit.cjs` |
| ?? | `scripts/tests/clinical-workspaces.local.e2e.cjs` |
| M | `scripts/tests/nursing-develop.e2e.cjs` |
| M | `scripts/tests/nursing.test.cjs` |
| ?? | `scripts/tests/treatment-care.test.cjs` |

También se conservaron sin leer ni editar los artefactos preexistentes fuera de esas 35 rutas y la migración local de treatment_staff. Esa migración ya pertenece al commit productivo 8aa7dbc; que aparezca sin seguimiento en main local no demuestra que esté pendiente en Neon. El historial real se debe verificar.

## Paquete revisable y sumas

Este candidato es **solo fuente para revisión**. No publicar sus directorios .next, out, node_modules ni artefactos locales: las comprobaciones usan endpoints loopback y no contienen configuración productiva. El build productivo debe hacerse desde el release selectivo aprobado con el contexto y configuración de hosting verificados. No usar vercel deploy --prebuilt sobre estas salidas de prueba.

Única migración comercial prevista: `20261020070000_commercial_catalog`, SHA-256 `bb809a9a4a9b8fdd4fff0fdf4e13e0a4869d2f4188ce2943ebf3abfa14762403`. Su nombre no autoriza otras migraciones.

Las 14 sumas de la base productiva versionada están en `release-review/expected-base-migrations.json` de la tarea. El paquete selectivo se valida contra una copia limpia de 8aa7dbc; un cambio posterior de SHA o de sumas exige regenerarlo y revisarlo. Las diferencias del checkout local antiguo no deben convertirse en un rollback implícito de producción.
