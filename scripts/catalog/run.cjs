require('reflect-metadata');
require('ts-node').register({ project: require('node:path').resolve(__dirname, '../../apps/api/tsconfig.json'), transpileOnly: true });
require('./import-catalog').runCatalogImport().catch(() => { console.error('Importación detenida. Revisa destino explícito, reporte vigente y conflictos. No se muestran credenciales.'); process.exitCode = 1; });
