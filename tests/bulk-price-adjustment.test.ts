import assert from 'node:assert/strict';
import { describe, test, beforeEach, afterEach } from 'node:test';
import { NextRequest } from 'next/server';
import { Product } from '@/lib/types';
import {
  adjustProductPricingData,
  computeTurnaroundSummaryPrices,
  filterProductsByAdjustmentScope,
  resolveBulkAdjustmentFactors,
  scaleOptionCurrencyAddons,
} from '@/lib/productImportEngine';
import { generateDynamicPriceMatrix } from '@/lib/pricingEngine';
import { clearRateLimitStoreForTests } from '@/lib/adminAuth';

const TEST_ADMIN_TOKEN = 'bulk-price-test-admin-token-987654';

describe('Bulk Product Price Increase/Decrease & Variation Synchronization', () => {
  const originalToken = process.env.ADMIN_API_TOKEN;

  beforeEach(() => {
    clearRateLimitStoreForTests();
    delete process.env.ADMIN_API_TOKEN;
  });

  afterEach(() => {
    clearRateLimitStoreForTests();
    if (originalToken === undefined) {
      delete process.env.ADMIN_API_TOKEN;
    } else {
      process.env.ADMIN_API_TOKEN = originalToken;
    }
  });

  test('1. Increasing price (+20%) updates starting price, discounted price, base tiers, variant tables, matrix cells, and storefront variation totals', () => {
    const brochureProduct: Product = {
      id: 'prod-wiro-1',
      title: 'A4 Wiro Bound Brochures',
      slug: 'a4-wiro-bound-brochures',
      description: 'Brochures with matrix + cover surcharges',
      imageUrl: 'https://example.com/brochure.jpg',
      price: 50.0,
      discountedPrice: 40.0,
      category: 'Books & Booklets',
      isSameDayAvailable: true,
      minQuantity: 25,
      quantityTiers: [
        { quantity: 25, price: 50.0 },
        { quantity: 50, price: 80.0 },
        { quantity: 100, percentIncrease: 100 },
      ],
      customFields: [
        {
          id: 'fld-pages',
          name: 'Number of Pages',
          required: true,
          options: ['8pp', '12pp'],
        },
        {
          id: 'fld-paper',
          name: 'Inside Paper Stock',
          required: true,
          options: ['130gsm Silk', '170gsm Gloss'],
        },
        {
          id: 'fld-cover',
          name: 'Cover Paper Stock',
          required: true,
          options: [
            'Self-Cover (130gsm Silk)',
            '130gsm Gloss +£0.05/ea',
            'Special Foil +£10',
            'Matt Lamination (+20%)',
          ],
          defaultValue: '130gsm Gloss +£0.05/ea',
        },
      ],
      priceMatrix: {
        primaryFieldId: 'fld-pages',
        secondaryFieldId: 'fld-paper',
        columns: ['8pp - 130gsm Silk', '12pp - 170gsm Gloss'],
        quantities: [25, 50],
        cells: {
          '25__8pp - 130gsm Silk': 100.0,
          '50__8pp - 130gsm Silk': 150.0,
          '25__12pp - 170gsm Gloss': 120.0,
          '50__12pp - 170gsm Gloss': 180.0,
        },
      },
      createdAt: 1000,
      updatedAt: 1000,
    };

    const updated = adjustProductPricingData(brochureProduct, {
      factor: 1.2,
      rounding: 'nearest',
      minPrice: 0.5,
      scaleOptionAddons: true,
    });

    // Base & Starting-from price
    assert.equal(updated.price, 60.0);
    assert.equal(updated.discountedPrice, 48.0);

    // Quantity tiers (explicit & % preserved)
    assert.equal(updated.quantityTiers?.[0]?.price, 60.0);
    assert.equal(updated.quantityTiers?.[1]?.price, 96.0);
    assert.equal(updated.quantityTiers?.[2]?.percentIncrease, 100);

    // Price matrix cells
    assert.equal(updated.priceMatrix?.cells['25__8pp - 130gsm Silk'], 120.0);
    assert.equal(updated.priceMatrix?.cells['50__8pp - 130gsm Silk'], 180.0);
    assert.equal(updated.priceMatrix?.cells['25__12pp - 170gsm Gloss'], 144.0);
    assert.equal(updated.priceMatrix?.cells['50__12pp - 170gsm Gloss'], 216.0);

    // Option surcharges (+£X/ea, +£X) scaled while GSM, pages, and +% stayed intact
    const coverField = updated.customFields?.[2];
    assert.equal(coverField?.options?.[0], 'Self-Cover (130gsm Silk)');
    assert.equal(coverField?.options?.[1], '130gsm Gloss +£0.06/ea');
    assert.equal(coverField?.options?.[2], 'Special Foil +£12.00');
    assert.equal(coverField?.options?.[3], 'Matt Lamination (+20%)');
    assert.equal(coverField?.defaultValue, '130gsm Gloss +£0.06/ea');

    // End-to-end storefront pricing calculation when customer selects a variation
    const beforeRows = generateDynamicPriceMatrix(
      brochureProduct.price,
      {
        'Number of Pages': '12pp',
        'Inside Paper Stock': '170gsm Gloss',
        'Cover Paper Stock': brochureProduct.customFields![2].options[1],
      },
      1,
      undefined,
      25,
      undefined,
      true,
      undefined,
      undefined,
      35.4,
      10,
      brochureProduct.quantityTiers,
      brochureProduct.variantQuantityTiers,
      brochureProduct.customFields,
      brochureProduct.priceMatrix
    );
    // Before: qty 25 matrix cell £120 + (25 * £0.05) = £121.25
    assert.equal(beforeRows[0].standard.price, 121.25);

    const afterRows = generateDynamicPriceMatrix(
      updated.price,
      {
        'Number of Pages': '12pp',
        'Inside Paper Stock': '170gsm Gloss',
        'Cover Paper Stock': updated.customFields![2].options[1],
      },
      1,
      undefined,
      25,
      undefined,
      true,
      undefined,
      undefined,
      35.4,
      10,
      updated.quantityTiers,
      updated.variantQuantityTiers,
      updated.customFields,
      updated.priceMatrix
    );
    // After (+20%): qty 25 matrix cell £144 + (25 * £0.06) = £145.50 (exact +20% on £121.25)
    assert.equal(afterRows[0].standard.price, 145.5);
  });

  test('2. Decreasing price (-20%) updates variantQuantityTiers tables cleanly and respects small per-unit add-on precision', () => {
    const flyerProduct: Product = {
      id: 'prod-flyer-1',
      title: 'Square Flyers 148x148mm',
      slug: 'square-flyers-148x148mm',
      description: 'Variant tier flyers',
      imageUrl: 'https://example.com/flyer.jpg',
      price: 30.0,
      category: 'Flyers & Leaflets',
      isSameDayAvailable: true,
      minQuantity: 25,
      customFields: [
        { id: 'sz', name: 'Size', required: true, options: ['148x148mm', '210x210mm'] },
        { id: 'stk', name: 'Paper Stock', required: true, options: ['170gsm Silk', '300gsm Silk'] },
      ],
      variantQuantityTiers: {
        '148x148mm - 170gsm Silk': [
          { quantity: 25, price: 30.0 },
          { quantity: 50, percentIncrease: 50 },
        ],
        '210x210mm - 300gsm Silk': [
          { quantity: 25, price: 60.0 },
          { quantity: 50, price: 90.0 },
        ],
      },
      createdAt: 1000,
      updatedAt: 1000,
    };

    const decreased = adjustProductPricingData(flyerProduct, {
      factor: 0.8,
      rounding: 'nearest',
      minPrice: 0.5,
      scaleOptionAddons: true,
    });

    assert.equal(decreased.price, 24.0);
    assert.equal(decreased.variantQuantityTiers?.['148x148mm - 170gsm Silk']?.[0]?.price, 24.0);
    assert.equal(decreased.variantQuantityTiers?.['148x148mm - 170gsm Silk']?.[1]?.percentIncrease, 50);
    assert.equal(decreased.variantQuantityTiers?.['210x210mm - 300gsm Silk']?.[0]?.price, 48.0);
    assert.equal(decreased.variantQuantityTiers?.['210x210mm - 300gsm Silk']?.[1]?.price, 72.0);

    // Small currency add-ons never get forced up to £0.50 base floor
    assert.equal(scaleOptionCurrencyAddons('130gsm Gloss +£0.05/ea', 0.8), '130gsm Gloss +£0.04/ea');
    assert.equal(scaleOptionCurrencyAddons('Minimum fee +£0.01/ea', 0.5), 'Minimum fee +£0.01/ea');

    // Optional toggle scaleOptionAddons: false leaves currency surcharges intact while scaling base/variants
    const productWithAddon: Product = {
      ...flyerProduct,
      customFields: [
        { id: 'cover', name: 'Cover', required: true, options: ['Standard', 'Foil +£10'] },
      ],
    };
    const withoutAddonScaling = adjustProductPricingData(productWithAddon, {
      factor: 1.2,
      rounding: 'nearest',
      minPrice: 0.5,
      scaleOptionAddons: false,
    });
    assert.equal(withoutAddonScaling.price, 36.0);
    assert.equal(withoutAddonScaling.customFields?.[0]?.options?.[1], 'Foil +£10');

    // Variant selection on storefront renders exact 20% decreased totals
    const beforeVarRows = generateDynamicPriceMatrix(
      flyerProduct.price,
      { Size: '210x210mm', 'Paper Stock': '300gsm Silk' },
      1,
      undefined,
      25,
      undefined,
      true,
      undefined,
      undefined,
      35.4,
      10,
      flyerProduct.quantityTiers,
      flyerProduct.variantQuantityTiers,
      flyerProduct.customFields
    );
    const afterVarRows = generateDynamicPriceMatrix(
      decreased.price,
      { Size: '210x210mm', 'Paper Stock': '300gsm Silk' },
      1,
      undefined,
      25,
      undefined,
      true,
      undefined,
      undefined,
      35.4,
      10,
      decreased.quantityTiers,
      decreased.variantQuantityTiers,
      decreased.customFields
    );
    assert.equal(beforeVarRows[0].standard.price, 60.0);
    assert.equal(afterVarRows[0].standard.price, 48.0);
    assert.equal(afterVarRows[1].standard.price, 72.0);
  });

  test('3. filterProductsByAdjustmentScope matches all, normalized category, and single product cleanly', () => {
    const catalog = [
      { id: '1', slug: 'p1', title: 'P1', category: 'Books & Booklets', price: 10 },
      { id: '2', slug: 'p2', title: 'P2', category: 'books-booklets', price: 20 },
      { id: '3', slug: 'p3', title: 'P3', category: 'Business Cards', price: 30 },
    ] as Product[];

    assert.equal(filterProductsByAdjustmentScope(catalog, 'all').length, 3);
    assert.equal(
      filterProductsByAdjustmentScope(catalog, 'category', {
        categoryName: 'Books & Booklets',
        categories: [{ name: 'Books & Booklets', slug: 'books-booklets' }],
      }).length,
      2
    );
    assert.equal(
      filterProductsByAdjustmentScope(catalog, 'product', { productId: 'p3' })[0]?.id,
      '3'
    );
  });

  test('4. POST /api/admin/products/bulk-price enforces 401 auth and rejects invalid adjustment inputs with 400', async () => {
    const { POST } = await import('@/app/api/admin/products/bulk-price/route');

    const unauthReq = new NextRequest('http://localhost:3000/api/admin/products/bulk-price', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'cms_session=spoofed-cookie',
      },
      body: JSON.stringify({ scope: 'all', direction: 'increase', percent: 10 }),
    });
    const unauthRes = await POST(unauthReq);
    assert.equal(unauthRes.status, 401);

    process.env.ADMIN_API_TOKEN = TEST_ADMIN_TOKEN;
    const badPctReq = new NextRequest('http://localhost:3000/api/admin/products/bulk-price', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
      },
      body: JSON.stringify({ scope: 'all', direction: 'decrease', percent: 99 }),
    });
    const badPctRes = await POST(badPctReq);
    assert.equal(badPctRes.status, 400);

    const badScopeReq = new NextRequest('http://localhost:3000/api/admin/products/bulk-price', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
      },
      body: JSON.stringify({ scope: 'unknown', direction: 'increase', percent: 15 }),
    });
    const badScopeRes = await POST(badScopeReq);
    assert.equal(badScopeRes.status, 400);

    const emptyTurnaroundReq = new NextRequest('http://localhost:3000/api/admin/products/bulk-price', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
      },
      body: JSON.stringify({
        scope: 'all',
        adjustmentMode: 'turnaround',
        turnaroundAdjustments: {
          sameDay: { direction: 'increase', percent: 0 },
          nextDay: { direction: 'increase', percent: 0 },
          standard: { direction: 'increase', percent: 0 },
        },
      }),
    });
    const emptyTurnaroundRes = await POST(emptyTurnaroundReq);
    assert.equal(emptyTurnaroundRes.status, 400);
  });

  test('5. Per-turnaround mode adjusts Same Day, 1-2 Working Days, and 3-5 Working Days independently and together', () => {
    const baseProd: Product = {
      id: 'prod-turnaround-1',
      title: 'Standard Business Cards',
      slug: 'standard-business-cards',
      description: 'Turnaround pricing test',
      imageUrl: 'https://example.com/cards.jpg',
      price: 100.0,
      category: 'Business Cards',
      isSameDayAvailable: true,
      minQuantity: 100,
      sameDayIncreasePercent: 35.4,
      nextDayIncreasePercent: 10,
      quantityTiers: [{ quantity: 100, price: 100.0 }],
      createdAt: 1000,
      updatedAt: 1000,
    };

    // 1) Increase ONLY Same Day by +20% (135.40 -> 162.48)
    const fSameOnly = resolveBulkAdjustmentFactors({
      adjustmentMode: 'turnaround',
      turnaroundAdjustments: { sameDay: { direction: 'increase', percent: 20 } },
    });
    const sameOnly = adjustProductPricingData(baseProd, {
      factor: fSameOnly.standardFactor,
      nextDayFactor: fSameOnly.nextDayFactor,
      sameDayFactor: fSameOnly.sameDayFactor,
    });
    assert.equal(sameOnly.price, 100.0);
    assert.equal(sameOnly.nextDayIncreasePercent, 10);
    assert.equal(sameOnly.sameDayIncreasePercent, 62.48);

    const sameOnlyMatrix = generateDynamicPriceMatrix(
      sameOnly.price,
      {},
      1,
      [100],
      100,
      undefined,
      true,
      undefined,
      undefined,
      sameOnly.sameDayIncreasePercent,
      sameOnly.nextDayIncreasePercent,
      sameOnly.quantityTiers
    );
    assert.equal(sameOnlyMatrix[0].standard.price, 100.0);
    assert.equal(sameOnlyMatrix[0].nextDay.price, 110.0);
    assert.equal(sameOnlyMatrix[0].sameDay.price, 162.48);

    // 2) Increase ONLY 1-2 Working Days by +10% (110.00 -> 121.00)
    const fNextOnly = resolveBulkAdjustmentFactors({
      adjustmentMode: 'turnaround',
      turnaroundAdjustments: { nextDay: { direction: 'increase', percent: 10 } },
    });
    const nextOnly = adjustProductPricingData(baseProd, {
      factor: fNextOnly.standardFactor,
      nextDayFactor: fNextOnly.nextDayFactor,
      sameDayFactor: fNextOnly.sameDayFactor,
    });
    const nextOnlySummary = computeTurnaroundSummaryPrices(nextOnly);
    assert.equal(nextOnlySummary.standard, 100.0);
    assert.equal(nextOnlySummary.nextDay, 121.0);
    assert.equal(nextOnlySummary.sameDay, 135.4);

    // 3) Adjust all three with distinct percentages (+15% Same Day, +10% 1-2d, +5% 3-5d)
    const fAllThree = resolveBulkAdjustmentFactors({
      adjustmentMode: 'turnaround',
      turnaroundAdjustments: {
        sameDay: { direction: 'increase', percent: 15 },
        nextDay: { direction: 'increase', percent: 10 },
        standard: { direction: 'increase', percent: 5 },
      },
    });
    const allThree = adjustProductPricingData(baseProd, {
      factor: fAllThree.standardFactor,
      nextDayFactor: fAllThree.nextDayFactor,
      sameDayFactor: fAllThree.sameDayFactor,
    });
    const allThreeMatrix = generateDynamicPriceMatrix(
      allThree.price,
      {},
      1,
      [100],
      100,
      undefined,
      true,
      undefined,
      undefined,
      allThree.sameDayIncreasePercent,
      allThree.nextDayIncreasePercent,
      allThree.quantityTiers
    );
    assert.equal(allThreeMatrix[0].standard.price, 105.0);
    assert.equal(allThreeMatrix[0].nextDay.price, 121.0);
    assert.equal(allThreeMatrix[0].sameDay.price, 155.71);
  });
});
