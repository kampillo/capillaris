/**
 * Idempotent loader: confirm MXN unit prices from the client Excel onto Product + CommercialProduct.
 *
 * Matching: normalized name (and presentation when needed). Never creates products.
 * Duplicate Excel rows that resolve to the same product are collapsed (same price) or logged.
 *
 * Usage (review first, then apply):
 *
 *   # Dry-run against DATABASE_URL (or STORE_PRICE_DATABASE_URL)
 *   npx ts-node --transpile-only scripts/store/load-confirmed-prices.ts
 *
 *   # Apply after reviewing the report
 *   npx ts-node --transpile-only scripts/store/load-confirmed-prices.ts --apply
 *
 * Production (after PR review):
 *   STORE_PRICE_DATABASE_URL="$PROD_URL" \
 *   STORE_PRICE_IMPORT_APPROVAL=approved-after-review \
 *   npx ts-node --transpile-only scripts/store/load-confirmed-prices.ts --apply --approve-production
 *
 * Requires `xlsx` (openpyxl alternative in Node). Falls back to the checked-in JSON map if Excel
 * cannot be parsed.
 */
import { createHash } from 'crypto';
import { readFileSync, existsSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient } from '@prisma/client';

type ExcelRow = {
  row: number;
  name: string;
  category: string;
  presentation: string;
  price: number;
};

type MatchAction =
  | {
      type: 'update';
      productId: string;
      publicId: string | null;
      name: string;
      presentation: string | null;
      fromPrice: number | null;
      toPrice: number;
      excelRows: number[];
    }
  | {
      type: 'skip';
      productId: string;
      publicId: string | null;
      name: string;
      reason: string;
      excelRows: number[];
    }
  | { type: 'unmatched'; excelRow: ExcelRow; reason: string };

const EXCEL_PATH = resolve(__dirname, 'productos-precios.xlsx');
const FALLBACK_JSON = resolve(__dirname, 'productos-precios.json');

function normalize(text: string) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[%]/g, ' percent ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPresentation(name: string, presentation?: string | null) {
  let n = name.trim();
  if (presentation) {
    const p = presentation.trim();
    if (n.toLowerCase().endsWith(p.toLowerCase())) {
      n = n.slice(0, n.length - p.length).trim().replace(/[·\-–|,]+$/,'').trim();
    }
  }
  // Common catalog suffixes already in the product name
  n = n.replace(/\s+\d+(\.\d+)?\s*(ml|mg|capsulas|cápsulas|productos)\s*$/i, '').trim();
  return n;
}

function loadExcelRows(): ExcelRow[] {
  // Prefer a pre-exported JSON sibling for environments without xlsx parsers.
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

function scoreMatch(
  excel: ExcelRow,
  product: { name: string; presentation: string | null },
): number {
  const eName = normalize(excel.name);
  const eNameNoPres = normalize(stripPresentation(excel.name, excel.presentation));
  const pName = normalize(product.name);
  const pNameNoPres = normalize(stripPresentation(product.name, product.presentation));
  const ePres = normalize(excel.presentation || '');
  const pPres = normalize(product.presentation || '');

  if (eName === pName) return 100;
  if (eNameNoPres === pNameNoPres && (!ePres || !pPres || ePres === pPres)) return 95;
  if (eNameNoPres === pNameNoPres) return 85;
  if (pName.includes(eNameNoPres) || eNameNoPres.includes(pNameNoPres)) return 70;
  // Token overlap
  const eTokens = new Set(eNameNoPres.split(' '));
  const pTokens = new Set(pNameNoPres.split(' '));
  let overlap = 0;
  for (const t of eTokens) if (pTokens.has(t)) overlap++;
  const ratio = overlap / Math.max(eTokens.size, pTokens.size);
  return Math.round(ratio * 60);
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
      include: { commercialListing: { select: { publicId: true, priceState: true } } },
      orderBy: { name: 'asc' },
    });

    const usedProductIds = new Set<string>();
    const actions: MatchAction[] = [];
    const byProduct = new Map<
      string,
      { product: (typeof products)[number]; rows: ExcelRow[]; score: number }
    >();

    for (const row of excelRows) {
      const ranked = products
        .map((p) => ({ p, score: scoreMatch(row, p) }))
        .filter((x) => x.score >= 70)
        .sort((a, b) => b.score - a.score);

      if (!ranked.length) {
        actions.push({
          type: 'unmatched',
          excelRow: row,
          reason: 'No product matched by normalized name/presentation',
        });
        continue;
      }
      if (ranked.length > 1 && ranked[0].score === ranked[1].score) {
        actions.push({
          type: 'unmatched',
          excelRow: row,
          reason: `Ambiguous match between ${ranked[0].p.name} and ${ranked[1].p.name}`,
        });
        continue;
      }

      const best = ranked[0];
      const existing = byProduct.get(best.p.id);
      if (existing) {
        existing.rows.push(row);
        existing.score = Math.max(existing.score, best.score);
      } else {
        byProduct.set(best.p.id, {
          product: best.p,
          rows: [row],
          score: best.score,
        });
      }
      usedProductIds.add(best.p.id);
    }

    for (const { product, rows } of byProduct.values()) {
      const prices = [...new Set(rows.map((r) => r.price))];
      if (prices.length !== 1) {
        actions.push({
          type: 'skip',
          productId: product.id,
          publicId: product.commercialListing?.publicId ?? null,
          name: product.name,
          reason: `Conflicting Excel prices for same product: ${prices.join(', ')}`,
          excelRows: rows.map((r) => r.row),
        });
        continue;
      }
      const toPrice = prices[0];
      const fromPrice =
        product.unitPrice == null ? null : Number(product.unitPrice);
      if (
        fromPrice === toPrice &&
        product.commercialListing?.priceState === 'confirmed'
      ) {
        actions.push({
          type: 'skip',
          productId: product.id,
          publicId: product.commercialListing?.publicId ?? null,
          name: product.name,
          reason: 'Already confirmed at the same MXN price',
          excelRows: rows.map((r) => r.row),
        });
        continue;
      }
      actions.push({
        type: 'update',
        productId: product.id,
        publicId: product.commercialListing?.publicId ?? null,
        name: product.name,
        presentation: product.presentation,
        fromPrice,
        toPrice,
        excelRows: rows.map((r) => r.row),
      });
    }

    const unmatchedProducts = products.filter((p) => !usedProductIds.has(p.id));
    const report = {
      generatedAt: new Date().toISOString(),
      excelRows: excelRows.length,
      catalogProducts: products.length,
      summary: {
        update: actions.filter((a) => a.type === 'update').length,
        skip: actions.filter((a) => a.type === 'skip').length,
        unmatchedExcel: actions.filter((a) => a.type === 'unmatched').length,
        unmatchedCatalog: unmatchedProducts.length,
      },
      actions,
      unmatchedCatalog: unmatchedProducts.map((p) => ({
        productId: p.id,
        publicId: p.commercialListing?.publicId ?? null,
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

    const updates = actions.filter((a) => a.type === 'update') as Extract<
      MatchAction,
      { type: 'update' }
    >[];
    await prisma.$transaction(async (tx) => {
      for (const u of updates) {
        await tx.product.update({
          where: { id: u.productId },
          data: { unitPrice: u.toPrice },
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

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export { normalize, stripPresentation, scoreMatch, computeDispatchDateHint };

function computeDispatchDateHint() {
  return 'See StoreService.computeDispatchDate / America/Hermosillo cutoff';
}

// Ensure fallback JSON exists beside the Excel for CI without xlsx.
if (!existsSync(FALLBACK_JSON) && existsSync(EXCEL_PATH)) {
  try {
    // Best-effort offline export when this file is executed in a Node with xlsx.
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
