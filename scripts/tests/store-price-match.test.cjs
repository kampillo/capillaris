const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

require('ts-node').register({
  project: path.resolve(__dirname, '../tsconfig.json'),
  transpileOnly: true,
});

const {
  normalize,
  applyKnownTypos,
  scoreMatch,
  planPriceMatches,
  stripPresentation,
} = require('../store/price-match');

const seed = require('../catalog/storefront-v1.json');
const excelRows = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, '../store/productos-precios.json'),
    'utf8',
  ),
);

const catalog = seed.products.map((p) => ({
  id: p.publicId,
  publicId: p.publicId,
  name: p.name,
  presentation: p.presentation,
  kind: p.kind,
}));

test('typo fixes: Denisté → Densité, Salicílilco → Salicílico', () => {
  assert.match(applyKnownTypos('Acondicionador Denisté'), /Densité/);
  assert.match(
    applyKnownTypos('Shampoo Ácido Salicílilco'),
    /Salicílico/,
  );
});

test('normalize maps oral minoxidil % to mg', () => {
  assert.equal(
    normalize('Minoxidil 1% Oral'),
    normalize('Minoxidil Oral 1 mg'),
  );
  assert.equal(
    normalize('Minoxidil Oral 2.5%'),
    normalize('Minoxidil Oral 2.5 mg'),
  );
  assert.equal(
    normalize('Minoxidil 5% Oral y Dutasteride Oral'),
    normalize('Minoxidil Oral 5 mg y Dutasteride Oral'),
  );
});

test('kit Excel rows never match Shampoo Climbazole product (ref-216)', () => {
  const climbazole = catalog.find((p) => p.publicId === 'ref-216');
  assert.ok(climbazole);
  for (const row of excelRows.filter((r) => /^Kit\b/i.test(r.name))) {
    assert.equal(
      scoreMatch(row, climbazole),
      0,
      `Kit row ${row.row} must not score against ref-216`,
    );
  }
});

test('planPriceMatches covers all 32 catalog products from Excel', () => {
  const plan = planPriceMatches(excelRows, catalog);

  assert.equal(
    plan.unmatchedCatalog.length,
    0,
    `Unmatched catalog: ${plan.unmatchedCatalog.map((p) => p.publicId).join(', ')}`,
  );
  assert.equal(plan.updates.length, 32);

  const byPublicId = new Map(plan.updates.map((u) => [u.publicId, u]));
  for (const p of catalog) {
    assert.ok(byPublicId.has(p.publicId), `Missing match for ${p.publicId}`);
  }

  // Duplicate kit rows collapse (Excel has 33 data rows for 32 products)
  assert.ok(plan.collapsedDuplicates.length >= 1);
  assert.equal(excelRows.length, 33);
});

test('specific discrepancy rows resolve to expected publicIds', () => {
  const plan = planPriceMatches(excelRows, catalog);
  const byRow = new Map();
  for (const u of plan.updates) {
    for (const r of u.excelRows) byRow.set(r, u.publicId);
  }

  assert.equal(byRow.get(10), 'ref-1222'); // Acondicionador Denisté
  assert.equal(byRow.get(31), 'ref-1344'); // Salicílilco kit
  assert.equal(byRow.get(25), 'ref-1338'); // Minoxidil Oral 1%
  assert.equal(byRow.get(20), 'ref-1338'); // duplicate 1% kit collapses here
  assert.equal(byRow.get(26), 'ref-1339');
  assert.equal(byRow.get(27), 'ref-1340');
  assert.equal(byRow.get(21), 'ref-1334'); // 2.5% + Dutasteride
  assert.equal(byRow.get(22), 'ref-1335'); // 5% + Dutasteride
});

test('stripPresentation removes trailing volume', () => {
  assert.equal(
    stripPresentation('Loción Capillaris Minoxidil 120 ml', '120 ml').includes(
      '120',
    ),
    false,
  );
});
