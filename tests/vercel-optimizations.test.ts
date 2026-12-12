import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { NextRequest } from 'next/server';
import {
  toNavProductSummary,
  toProductCardSummary,
  toNavCategorySummary,
} from '@/lib/serverCache';
import { config as proxyConfig } from '@/proxy';
import { CategoryConfig, Product } from '@/lib/types';

describe('Vercel Cost & Performance Optimizations', () => {
  test('1. toNavProductSummary and toProductCardSummary strip heavy pricing/spec fields while preserving card & nav fields', () => {
    const heavyProduct: Product = {
      id: 'prod-heavy-1',
      title: 'A4 Wiro Bound Booklets',
      slug: 'a4-wiro-bound-booklets',
      description: 'A'.repeat(600),
      imageUrl: 'https://cdn.example.com/booklets.webp',
      images: ['https://cdn.example.com/1.webp', 'https://cdn.example.com/2.webp'],
      price: 45.5,
      discountedPrice: 39.99,
      category: 'Books & Booklets',
      subcategory: 'Wiro Bound',
      isSameDayAvailable: true,
      minQuantity: 25,
      maxQuantity: 10000,
      sameDayIncreasePercent: 35.4,
      nextDayIncreasePercent: 10,
      quantityTiers: [{ quantity: 25, price: 45.5 }, { quantity: 100, percentIncrease: 80 }],
      variantQuantityTiers: { '8pp - 130gsm': [{ quantity: 25, price: 45.5 }] },
      priceMatrix: {
        primaryFieldId: 'pages',
        columns: ['8pp'],
        quantities: [25],
        cells: { '25__8pp': 45.5 },
      },
      features: ['Feature 1', 'Feature 2'],
      customFields: [{ id: 'pages', name: 'Pages', options: ['8pp', '12pp'] }],
      isActive: true,
      hidePriceTable: true,
      hiddenPriceCta: 'both',
      signTodayUrl: 'https://www.signtoday.co.uk/booklets',
      showInMoreProducts: true,
      createdAt: 1000,
      updatedAt: 2000,
    };

    const navSummary = toNavProductSummary(heavyProduct);
    assert.equal(navSummary.title, heavyProduct.title);
    assert.equal(navSummary.slug, heavyProduct.slug);
    assert.equal(navSummary.hidePriceTable, true);
    assert.equal(navSummary.hiddenPriceCta, 'both');
    assert.equal(navSummary.showInMoreProducts, true);
    assert.equal(navSummary.description, '');
    assert.equal('customFields' in navSummary, false);
    assert.equal('quantityTiers' in navSummary, false);
    assert.equal('variantQuantityTiers' in navSummary, false);
    assert.equal('priceMatrix' in navSummary, false);
    assert.equal('images' in navSummary, false);
    assert.equal('features' in navSummary, false);

    const cardSummary = toProductCardSummary(heavyProduct);
    assert.equal(cardSummary.minQuantity, 25);
    assert.equal(cardSummary.discountedPrice, 39.99);
    assert.equal(cardSummary.description.length, 160);
    assert.equal('customFields' in cardSummary, false);
    assert.equal('quantityTiers' in cardSummary, false);
    assert.equal('priceMatrix' in cardSummary, false);
  });

  test('2. toNavCategorySummary strips SEO metadata and subcategoryImages', () => {
    const heavyCategory: CategoryConfig = {
      id: 'cat-1',
      name: 'Roller Banners',
      slug: 'roller-banners',
      icon: 'flag',
      imageUrl: 'https://cdn.example.com/banner.webp',
      description: 'Long SEO paragraph...',
      metaTitle: 'Roller Banners London',
      metaDescription: 'Long meta description...',
      isBestSeller: true,
      subcategoryImages: { Standard: 'https://cdn.example.com/std.webp' },
    };

    const slim = toNavCategorySummary(heavyCategory);
    assert.equal(slim.name, 'Roller Banners');
    assert.equal(slim.isBestSeller, true);
    assert.equal('description' in slim, false);
    assert.equal('metaTitle' in slim, false);
    assert.equal('subcategoryImages' in slim, false);
  });

  test('3. proxy.ts matcher is scoped exclusively to cms/admin hosts so storefront requests bypass Proxy', () => {
    assert.ok(Array.isArray(proxyConfig.matcher));
    const entry = proxyConfig.matcher[0] as { source: string; has?: Array<{ type: string; value: string }> };
    assert.ok(entry.has && entry.has.length > 0);
    assert.equal(entry.has[0].type, 'host');
    const hostRegex = new RegExp(`^${entry.has[0].value}$`);
    assert.equal(hostRegex.test('cms.printtodayuk.com'), true);
    assert.equal(hostRegex.test('admin.printtodayuk.com'), true);
    assert.equal(hostRegex.test('www.printtodayuk.com'), false);
    assert.equal(hostRegex.test('printtodayuk.com'), false);
  });

  test('4. Public GET API routes emit CDN Cache-Control s-maxage headers by default and no-store when ?fresh=1', async () => {
    const { GET: getBranding } = await import('@/app/api/branding/route');
    const brandingRes = await getBranding(new NextRequest('http://localhost:3000/api/branding'));
    assert.equal(brandingRes.status, 200);
    assert.match(brandingRes.headers.get('cache-control') || '', /s-maxage=300/);

    const freshBrandingRes = await getBranding(
      new NextRequest('http://localhost:3000/api/branding?fresh=1')
    );
    assert.match(freshBrandingRes.headers.get('cache-control') || '', /no-store/);
  });
});
