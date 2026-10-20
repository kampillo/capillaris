# Productos centrales y extensión Tienda

Product es la identidad central. CommercialProduct es una extensión obligatoriamente vinculada a un Product mediante product_id único y no nulo. Sus columnas comunes antiguas se conservan como proyección de compatibilidad, protegidas por SQL; no son otro editor. Las rutas comerciales de escritura responden 410. Catálogo de tienda es una vista con enlaces al producto central.

La creación y edición usan POST /products y PUT /products/:id, con datos comunes, componentes por Product.id y detalles opcionales en storefront. La versión del producto evita sobrescribir cambios concurrentes. Productos, detalle y alta usan el mismo ProductMasterForm con sección Tienda. Los roles de escritura siguen limitados a admin/inventory_manager, excluyendo cuentas clínicas restringidas mixtas.

## Migración y existencias

20261020180000_product_master crea una identidad Product por ficha actual, copiando su contenido vigente dentro de una transacción. No reimporta storefront-v1.json ni compara por nombres/SKU para reutilizar productos anteriores. Una colisión de identidad/SKU detiene la transacción. Referencia pública, galerías, descripciones, procedencia, autores, fechas, versiones y publicación de la ficha se conservan. El Product nuevo usa el UUID de la ficha existente y ésta queda vinculada explícitamente.

Los 16 kits son Product de tipo kit y sus componentes son ProductKitComponent. No tienen saldo ni movimientos propios. Los productos comerciales siguen sin inicialización de existencias. El alta ordinaria sin initialStock tampoco crea un saldo cero; la pantalla muestra Sin inicializar. Los controles SQL impiden asignar saldos/movimientos anteriores a una ficha comercial sin inicializar o a los componentes de un kit de esta etapa.

Se conserva commercial_kit_components_v1 como snapshot técnico de recuperación y una vista commercial_kit_components para lectura del despliegue anterior. La columna inventory_product_id queda nula e inutilizable, sólo para compatibilidad temporal. La aplicación nueva no las usa como identidades o fuentes de componentes. No eliminar estos artefactos hasta revisar expresamente una migración de limpieza y retirar los despliegues anteriores.

Precios públicos pending, disponibilidad uninitialized, compra/pagos desactivados. No se activan unidades de dispensación, conteos, reservas ni flujos clínicos.

## Verificación

- 144 pruebas de regresión/componentes: incluyen controles y payload del formulario central, procedencia privada excluida y catálogo sin una segunda escritura.
- 10 pruebas PostgreSQL con datos sintéticos nuevos: falla con rollback completo, conservación de una edición posterior, migración repetible, FK única, edición y concurrencia, altas sin saldo, rechazo de inventario anterior, kits/visibilidad y HTTP real con JWT/roles/DTOs.
- Prueba adicional con el Prisma/servicio público anterior: misma respuesta pública después de la migración y repetición sin alterar datos.
- Compilaciones API y web. No se usa AppModule clínico para las pruebas ni cuentas, pacientes o inventarios reales.
- El navegador conectado no está disponible. La prueba interactiva con una sesión administrativa real queda limitada por esa disponibilidad; no se fabrican sesiones productivas.

Las suites comerciales v1 de la etapa inicial documentan el contrato histórico de CommercialProduct como maestro. Para esta versión utilizar product-master.local.e2e.cjs; no reutilizar sus fixtures de importación con el cliente v2. La suite actual crea su base desde cero y verifica la conversión del esquema v1.

## Release selectivo y reversión

Base aprobada: main 3c0e766 del sistema; la tienda permanece en 15b3c81 porque el contrato público no cambia. Comparar las 15 migraciones aplicadas, revisar huella comercial actual, colisiones y cambios remotos. Crear y comprobar un respaldo Neon nuevo sin compute, registrar su LSN y conservarlo. Aplicar únicamente la migración nueva desde el candidato limpio. Comprobar que los 32 vínculos, 46 componentes y contenido original coinciden, con cero saldos/movimientos asociados. Publicar el commit selectivo y verificar deployments, alias y API.

Ante un fallo de migración se revierte su transacción. Ante un fallo de aplicación: desactivar COMMERCIAL_CATALOG_PUBLIC_ENABLED para dejar la tienda conectada honestamente indisponible, conservar las tablas nuevas y recuperar los artefactos previos API 2f77b9ee-5740-467b-a481-aac7f09efe03 y admin dpl_HmeNJ7YXBYWGh4ws9opeBTcAYVNx, ambos 3c0e766. La lectura pública anterior es compatible, pero mantener la bandera desactivada durante una reversión y evitar escrituras desde el editor antiguo hasta corregir hacia adelante. No volver a un catálogo estático desactualizado ni borrar Product nuevos para revertir la interfaz.

Una restauración completa de Neon podría perder escrituras clínicas posteriores: requiere otra aprobación y conciliación. Priorizar desactivación de la función y recuperación selectiva comercial. El respaldo se verifica por metadatos de rama/LSN; no se afirma un ensayo de restauración si no se realizó.
