/**
 * Idempotent loader: confirm MXN unit prices from the client Excel onto Product + CommercialProduct.
 *
 * Matching: normalized name (and presentation when needed). Never creates products.
 * Duplicate Excel rows that resolve to the same product are collapsed (same price) or logged.
 *
 * Usage (from repo root — no TS_NODE_COMPILER_OPTIONS needed):
 *
 *   npm run store:load-prices
 *   npm run store:load-prices -- --apply
 *
 * Or:
 *   npx ts-node --project scripts/tsconfig.json --transpile-only scripts/store/load-confirmed-prices.ts
 */
import { createHash } from 'crypto';
import { readFileSync, existsSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '@prisma/client';
import {
  ExcelRow,
  normalize,
  planPriceMatches,
  scoreMatch,
  stripPresentation,
  applyKnownTypos,
} from './price-match';

const EXCEL_PATH = resolve(__dirname, 'productos-precios.xlsx');
const FALLBACK_JSON = resolve(__dirname, 'productos-precios.json');

function loadExcelRows(): ExcelRow[] {
  if (existsSync(FALLBACK_JSON)) {
    return JSON.parse(readFileSync(FALLBACK_JSON, 'utf8')) as ExcelRow[];
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const XLSX = require('xlsx');
    const wb = XLSX.readFile(EXCEL_PATH);
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
    const rows: ExcelRow[] = [];
    for (let i = 1; i < raw.length; i++) {
      const r = raw[i];
      if (!r?.[0]) continue;
      rows.push({
        row: i + 1,
        name: String(r[0]).trim(),
        category: String(r[1] ?? '').trim(),
        presentation: String(r[6] ?? '').trim(),
        price: Number(r[7]),
      });
    }
    return rows;
  } catch {
    throw new Error(
      `Cannot read ${EXCEL_PATH}. Export JSON to ${FALLBACK_JSON} or install the xlsx package.`,
    );
  }
}

async function main() {
  const apply = process.argv.includes('--apply');
  const approveProd = process.argv.includes('--approve-production');
  const url = process.env.STORE_PRICE_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    console.error('Set DATABASE_URL or STORE_PRICE_DATABASE_URL');
    process.exit(1);
  }
  if (
    apply &&
    approveProd &&
    process.env.STORE_PRICE_IMPORT_APPROVAL !== 'approved-after-review'
  ) {
    console.error(
      'Production apply requires STORE_PRICE_IMPORT_APPROVAL=approved-after-review',
    );
    process.exit(1);
  }

  const excelRows = loadExcelRows().filter(
    (r) => Number.isFinite(r.price) && r.price >= 0 && r.name,
  );

  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const products = await prisma.product.findMany({
      where: { commercialListing: { isNot: null } },
      include: {
        commercialListing: {
          select: { publicId: true, priceState: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    const catalog = products.map((p) => ({
      id: p.id,
      publicId: p.commercialListing?.publicId ?? null,
      name: p.name,
      presentation: p.presentation,
      kind: p.kind,
    }));

    const plan = planPriceMatches(excelRows, catalog);

    const actions: Array<Record<string, unknown>> = [];
    for (const u of plan.updates) {
      const product = products.find((p) => p.id === u.productId)!;
      const fromPrice =
        product.unitPrice == null ? null : Number(product.unitPrice);
      if (
        fromPrice === u.price &&
        product.commercialListing?.priceState === 'confirmed'
      ) {
        actions.push({
          type: 'skip',
          productId: u.productId,
          publicId: u.publicId,
          name: u.name,
          reason: 'Already confirmed at the same MXN price',
          excelRows: u.excelRows,
        });
        continue;
      }
      actions.push({
        type: 'update',
        productId: u.productId,
        publicId: u.publicId,
        name: u.name,
        presentation: u.presentation,
        fromPrice,
        toPrice: u.price,
        excelRows: u.excelRows,
      });
    }
    for (const u of plan.unmatchedExcel) {
      actions.push({
        type: 'unmatched',
        excelRow: u.excelRow,
        reason: u.reason,
      });
    }

    const report = {
      generatedAt: new Date().toISOString(),
      excelRows: excelRows.length,
      catalogProducts: products.length,
      summary: {
        update: actions.filter((a) => a.type === 'update').length,
        skip: actions.filter((a) => a.type === 'skip').length,
        unmatchedExcel: plan.unmatchedExcel.length,
        unmatchedCatalog: plan.unmatchedCatalog.length,
        collapsedDuplicates: plan.collapsedDuplicates.length,
      },
      collapsedDuplicates: plan.collapsedDuplicates,
      actions,
      unmatchedCatalog: plan.unmatchedCatalog.map((p) => ({
        productId: p.id,
        publicId: p.publicId,
        name: p.name,
        presentation: p.presentation,
      })),
      digest: '',
    };
    report.digest = createHash('sha256')
      .update(JSON.stringify(report.actions))
      .digest('hex');

    console.log(JSON.stringify(report, null, 2));

    if (!apply) {
      console.error(
        `\nDry-run only. Re-run with --apply to write ${report.summary.update} price confirmation(s).`,
      );
      return;
    }

    const updates = plan.updates.filter((u) => {
      const product = products.find((p) => p.id === u.productId)!;
      const fromPrice =
        product.unitPrice == null ? null : Number(product.unitPrice);
      return !(
        fromPrice === u.price &&
        product.commercialListing?.priceState === 'confirmed'
      );
    });

    await prisma.$transaction(async (tx) => {
      for (const u of updates) {
        await tx.product.update({
          where: { id: u.productId },
          data: { unitPrice: u.price },
        });
        await tx.commercialProduct.updateMany({
          where: { productId: u.productId },
          data: { priceState: 'confirmed' },
        });
      }
    });
    console.error(`Applied ${updates.length} confirmed MXN price(s).`);
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectRun =
  typeof require !== 'undefined' &&
  require.main === module;

if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export {
  normalize,
  stripPresentation,
  scoreMatch,
  applyKnownTypos,
  planPriceMatches,
  loadExcelRows,
};

// Ensure fallback JSON exists beside the Excel for CI without xlsx.
if (!existsSync(FALLBACK_JSON) && existsSync(EXCEL_PATH)) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const XLSX = require('xlsx');
    const wb = XLSX.readFile(EXCEL_PATH);
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
    const rows: ExcelRow[] = [];
    for (let i = 1; i < raw.length; i++) {
      const r = raw[i];
      if (!r?.[0]) continue;
      rows.push({
        row: i + 1,
        name: String(r[0]).trim(),
        category: String(r[1] ?? '').trim(),
        presentation: String(r[6] ?? '').trim(),
        price: Number(r[7]),
      });
    }
    writeFileSync(FALLBACK_JSON, JSON.stringify(rows, null, 2));
  } catch {
    /* ignore */
  }
}
