/**
 * Pure Excel↔catalog matching helpers for confirmed MXN price import.
 * Kept free of Prisma / fs so unit tests can cover all 32 catalog products.
 */

export type ExcelRow = {
  row: number;
  name: string;
  category: string;
  presentation: string;
  price: number;
};

export type CatalogProduct = {
  id: string;
  publicId: string | null;
  name: string;
  presentation: string | null;
  kind?: string | null;
};

/** Known Excel typos → catalog spelling (avoid \\b — accented letters break JS word boundaries). */
const TYPO_FIXES: Array<[RegExp, string]> = [
  [/Denisté/gi, 'Densité'],
  [/Deniste/gi, 'Densité'],
  [/Salicílilco/gi, 'Salicílico'],
  [/Salicililco/gi, 'Salicílico'],
];

export function applyKnownTypos(text: string): string {
  let out = text;
  for (const [re, replacement] of TYPO_FIXES) {
    out = out.replace(re, replacement);
  }
  return out;
}

/**
 * Normalize for matching:
 * - strip diacritics
 * - fix known typos
 * - convert oral minoxidil "N%" / "N %" → "N mg"
 * - collapse punctuation
 */
export function normalize(text: string): string {
  let t = applyKnownTypos(text);
  t = t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  // Oral minoxidil kits/products: Excel uses % where catalog uses mg
  t = t.replace(
    /\bminoxidil(?:\s+oral)?\s+(\d+(?:\.\d+)?)\s*%(?:\s+oral)?/g,
    'minoxidil oral $1 mg',
  );
  t = t.replace(
    /\bminoxidil\s+(\d+(?:\.\d+)?)\s*%\s+oral\b/g,
    'minoxidil oral $1 mg',
  );
  t = t.replace(/\b(\d+(?:\.\d+)?)\s*%\b/g, '$1 mg');

  return t
    .replace(/[%]/g, ' percent ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripPresentation(name: string, presentation?: string | null) {
  let n = applyKnownTypos(name).trim();
  if (presentation) {
    const p = presentation.trim();
    if (n.toLowerCase().endsWith(p.toLowerCase())) {
      n = n
        .slice(0, n.length - p.length)
        .trim()
        .replace(/[·\-–|,]+$/, '')
        .trim();
    }
  }
  n = n
    .replace(
      /\s+\d+(\.\d+)?\s*(ml|mg|capsulas|cápsulas|productos)\s*$/i,
      '',
    )
    .trim();
  return n;
}

function isKitName(name: string) {
  return /^\s*kit\b/i.test(name.trim());
}

export function scoreMatch(
  excel: ExcelRow,
  product: { name: string; presentation: string | null; kind?: string | null },
): number {
  // Never pair a Kit Excel row with a non-kit product (protects ref-216 Climbazole).
  // Detect kits from the product name / kind — not Excel category alone (some rows mislabel).
  const excelIsKit = isKitName(excel.name);
  const productIsKit =
    product.kind === 'kit' || isKitName(product.name);
  if (excelIsKit !== productIsKit) return 0;

  const eName = normalize(excel.name);
  const eNameNoPres = normalize(
    stripPresentation(excel.name, excel.presentation),
  );
  const pName = normalize(product.name);
  const pNameNoPres = normalize(
    stripPresentation(product.name, product.presentation),
  );
  const ePres = normalize(excel.presentation || '');
  const pPres = normalize(product.presentation || '');

  if (eName === pName) return 100;
  if (eNameNoPres === pNameNoPres && (!ePres || !pPres || ePres === pPres))
    return 95;
  if (eNameNoPres === pNameNoPres) return 90;
  if (pName === eNameNoPres || eName === pNameNoPres) return 88;

  // Strong containment only when the shorter side is substantial
  if (
    (pName.includes(eNameNoPres) || eNameNoPres.includes(pNameNoPres)) &&
    Math.min(eNameNoPres.length, pNameNoPres.length) >= 12
  ) {
    return 75;
  }

  const eTokens = new Set(eNameNoPres.split(' ').filter(Boolean));
  const pTokens = new Set(pNameNoPres.split(' ').filter(Boolean));
  let overlap = 0;
  for (const t of eTokens) if (pTokens.has(t)) overlap++;
  const ratio = overlap / Math.max(eTokens.size, pTokens.size, 1);
  // Require high overlap for kits to avoid Climbazole product collisions
  if (excelIsKit && ratio < 0.85) return Math.round(ratio * 50);
  return Math.round(ratio * 70);
}

export type MatchPlan = {
  updates: Array<{
    productId: string;
    publicId: string | null;
    name: string;
    presentation: string | null;
    price: number;
    excelRows: number[];
  }>;
  unmatchedExcel: Array<{ excelRow: ExcelRow; reason: string }>;
  unmatchedCatalog: CatalogProduct[];
  collapsedDuplicates: Array<{
    productId: string;
    name: string;
    excelRows: number[];
    price: number;
  }>;
};

/**
 * Match every Excel row to at most one catalog product.
 * Duplicate Excel rows that resolve to the same product+price collapse cleanly.
 */
export function planPriceMatches(
  excelRows: ExcelRow[],
  catalog: CatalogProduct[],
): MatchPlan {
  const usedProductIds = new Set<string>();
  const byProduct = new Map<
    string,
    { product: CatalogProduct; rows: ExcelRow[]; score: number }
  >();
  const unmatchedExcel: MatchPlan['unmatchedExcel'] = [];

  for (const row of excelRows) {
    if (!row.name || !Number.isFinite(row.price) || row.price < 0) {
      unmatchedExcel.push({
        excelRow: row,
        reason: 'Invalid name or price',
      });
      continue;
    }

    const ranked = catalog
      .map((p) => ({ p, score: scoreMatch(row, p) }))
      .filter((x) => x.score >= 70)
      .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name));

    if (!ranked.length) {
      unmatchedExcel.push({
        excelRow: row,
        reason: 'No product matched by normalized name/presentation',
      });
      continue;
    }
    if (ranked.length > 1 && ranked[0].score === ranked[1].score) {
      unmatchedExcel.push({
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

  const updates: MatchPlan['updates'] = [];
  const collapsedDuplicates: MatchPlan['collapsedDuplicates'] = [];

  for (const { product, rows } of byProduct.values()) {
    const prices = [...new Set(rows.map((r) => r.price))];
    if (prices.length !== 1) {
      unmatchedExcel.push({
        excelRow: rows[0],
        reason: `Conflicting Excel prices for ${product.name}: ${prices.join(', ')}`,
      });
      continue;
    }
    if (rows.length > 1) {
      collapsedDuplicates.push({
        productId: product.id,
        name: product.name,
        excelRows: rows.map((r) => r.row),
        price: prices[0],
      });
    }
    updates.push({
      productId: product.id,
      publicId: product.publicId,
      name: product.name,
      presentation: product.presentation,
      price: prices[0],
      excelRows: rows.map((r) => r.row),
    });
  }

  return {
    updates,
    unmatchedExcel,
    unmatchedCatalog: catalog.filter((p) => !usedProductIds.has(p.id)),
    collapsedDuplicates,
  };
}
