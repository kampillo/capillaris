/**
 * Idempotent sync of published CommercialProduct rows (confirmed MXN prices)
 * to Stripe Products & Prices. Saves stripeProductId / stripePriceId.
 *
 * Usage (from repo root):
 *   npm run store:sync-stripe -- --dry-run
 *   npm run store:sync-stripe -- --apply
 *
 * Requires STRIPE_SECRET_KEY. Prints clearly whether operating in TEST or LIVE mode.
 */
import { PrismaClient } from '@prisma/client';
import Stripe = require('stripe');

function modeFromKey(key: string): 'TEST' | 'LIVE' | 'UNKNOWN' {
  if (key.startsWith('sk_test_')) return 'TEST';
  if (key.startsWith('sk_live_')) return 'LIVE';
  return 'UNKNOWN';
}

async function main() {
  const apply = process.argv.includes('--apply');
  const dryRun = process.argv.includes('--dry-run') || !apply;

  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) {
    console.error('Refusing to run: STRIPE_SECRET_KEY is not set.');
    process.exit(1);
  }

  const mode = modeFromKey(key);
  console.error(`Stripe catalog sync — mode=${mode} (${key.slice(0, 8)}…)`);
  console.error(dryRun ? 'Dry-run only (pass --apply to write).' : 'APPLY mode');

  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('Set DATABASE_URL');
    process.exit(1);
  }

  const stripe = new Stripe(key, { apiVersion: '2026-12-16.endive' });
  const prisma = new PrismaClient({ datasources: { db: { url } } });

  try {
    const rows = await prisma.commercialProduct.findMany({
      where: {
        publication: 'published',
        priceState: 'confirmed',
        product: { isActive: true, unitPrice: { gt: 0 } },
      },
      include: { product: { select: { unitPrice: true, name: true } } },
      orderBy: { publicId: 'asc' },
    });

    console.error(`Candidates: ${rows.length} published confirmed products`);

    let createdProducts = 0;
    let createdPrices = 0;
    let skipped = 0;

    for (const row of rows) {
      const unitPrice = Number(row.product.unitPrice);
      const amountCents = Math.round(unitPrice * 100);
      if (!(amountCents > 0)) {
        console.error(`Skip ${row.publicId}: invalid price`);
        skipped++;
        continue;
      }

      let productId = row.stripeProductId;
      if (!productId) {
        console.error(
          `[product] create ${row.publicId} "${row.name}" → MXN ${unitPrice}`,
        );
        if (!dryRun) {
          const product = await stripe.products.create({
            name: row.name,
            metadata: {
              publicId: row.publicId,
              productId: row.productId,
            },
            ...(row.presentation
              ? { description: row.presentation }
              : {}),
          });
          productId = product.id;
          createdProducts++;
        }
      } else {
        console.error(`[product] reuse ${row.publicId} → ${productId}`);
      }

      let priceId = row.stripePriceId;
      let needsNewPrice = !priceId;
      if (priceId && !dryRun) {
        try {
          const existing = await stripe.prices.retrieve(priceId);
          if (
            existing.unit_amount !== amountCents ||
            existing.currency !== 'mxn' ||
            existing.product !== productId
          ) {
            needsNewPrice = true;
          }
        } catch {
          needsNewPrice = true;
        }
      }

      if (needsNewPrice) {
        console.error(
          `[price] ${dryRun ? 'would create' : 'create'} ${row.publicId} ${amountCents} cents MXN`,
        );
        if (!dryRun && productId) {
          const price = await stripe.prices.create({
            product: productId,
            currency: 'mxn',
            unit_amount: amountCents,
            metadata: { publicId: row.publicId },
          });
          priceId = price.id;
          createdPrices++;
        }
      } else {
        console.error(`[price] reuse ${row.publicId} → ${priceId}`);
        skipped++;
      }

      if (!dryRun && productId && priceId) {
        await prisma.commercialProduct.update({
          where: { id: row.id },
          data: {
            stripeProductId: productId,
            stripePriceId: priceId,
          },
        });
      }
    }

    console.error(
      JSON.stringify(
        {
          mode,
          dryRun,
          candidates: rows.length,
          createdProducts,
          createdPrices,
          skipped,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
