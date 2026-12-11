import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  SIGN_TODAY_DEFAULT_URL,
  buildSignTodayUrl,
  isValidHttpsUrl,
  resolveHiddenPriceCta,
} from '@/lib/signToday';
import { validateProductImport } from '@/lib/productImportEngine';
import { getProductSchema } from '@/lib/geo-aeo-schemas';

describe('Hidden Price CTA & Sign Today Integration', () => {
  test('1. resolveHiddenPriceCta defaults unset/unknown modes to whatsapp and preserves signtoday/both', () => {
    assert.equal(resolveHiddenPriceCta(undefined), 'whatsapp');
    assert.equal(resolveHiddenPriceCta(null), 'whatsapp');
    assert.equal(resolveHiddenPriceCta(''), 'whatsapp');
    assert.equal(resolveHiddenPriceCta('unknown'), 'whatsapp');
    assert.equal(resolveHiddenPriceCta('whatsapp'), 'whatsapp');
    assert.equal(resolveHiddenPriceCta('signtoday'), 'signtoday');
    assert.equal(resolveHiddenPriceCta('both'), 'both');
  });

  test('2. buildSignTodayUrl falls back to default URL and appends UTM params when link is empty', () => {
    const result = buildSignTodayUrl({ slug: 'pvc-banners', signTodayUrl: '' });
    const parsed = new URL(result);

    assert.equal(`${parsed.origin}${parsed.pathname}`, SIGN_TODAY_DEFAULT_URL);
    assert.equal(parsed.searchParams.get('utm_source'), 'printtodayuk');
    assert.equal(parsed.searchParams.get('utm_medium'), 'referral');
    assert.equal(parsed.searchParams.get('utm_campaign'), 'hidden_price');
    assert.equal(parsed.searchParams.get('utm_content'), 'pvc-banners');
  });

  test('3. buildSignTodayUrl uses custom https:// product URL and preserves existing query strings', () => {
    const direct = buildSignTodayUrl({
      slug: 'foamex-boards',
      signTodayUrl: 'https://www.signtoday.co.uk/product/foamex-boards',
    });
    const directUrl = new URL(direct);
    assert.equal(`${directUrl.origin}${directUrl.pathname}`, 'https://www.signtoday.co.uk/product/foamex-boards');
    assert.equal(directUrl.searchParams.get('utm_source'), 'printtodayuk');
    assert.equal(directUrl.searchParams.get('utm_content'), 'foamex-boards');

    const withQuery = buildSignTodayUrl({
      slug: 'roller-banners',
      signTodayUrl: 'https://www.signtoday.co.uk/banners?size=850mm&finish=matt',
    });
    const queryUrl = new URL(withQuery);
    assert.equal(queryUrl.searchParams.get('size'), '850mm');
    assert.equal(queryUrl.searchParams.get('finish'), 'matt');
    assert.equal(queryUrl.searchParams.get('utm_source'), 'printtodayuk');
    assert.equal(queryUrl.searchParams.get('utm_medium'), 'referral');
    assert.equal(queryUrl.searchParams.get('utm_campaign'), 'hidden_price');
    assert.equal(queryUrl.searchParams.get('utm_content'), 'roller-banners');
  });

  test('4. isValidHttpsUrl and buildSignTodayUrl reject invalid or non-https links safely', () => {
    assert.equal(isValidHttpsUrl('https://www.signtoday.co.uk/all-products'), true);
    assert.equal(isValidHttpsUrl('signtoday.co.uk/x'), false);
    assert.equal(isValidHttpsUrl('http://www.signtoday.co.uk/x'), false);
    assert.equal(isValidHttpsUrl('javascript:alert(1)'), false);
    assert.equal(isValidHttpsUrl(''), false);

    const fallback = buildSignTodayUrl({
      slug: 'correx-signs',
      signTodayUrl: 'signtoday.co.uk/x',
    });
    const parsed = new URL(fallback);
    assert.equal(`${parsed.origin}${parsed.pathname}`, SIGN_TODAY_DEFAULT_URL);
    assert.equal(parsed.searchParams.get('utm_content'), 'correx-signs');
  });

  test('5. validateProductImport accepts valid hiddenPriceCta/signTodayUrl and blocks invalid values', () => {
    const validReport = validateProductImport([
      {
        title: 'PVC Banners',
        slug: 'pvc-banners',
        category: 'Large Format',
        price: 25,
        hidePriceTable: true,
        hiddenPriceCta: 'signtoday',
        signTodayUrl: 'https://www.signtoday.co.uk/pvc-banners',
      },
    ]);
    assert.equal(validReport.valid, true);

    const invalidReport = validateProductImport([
      {
        title: 'Bad Sign Link',
        slug: 'bad-sign-link',
        category: 'Large Format',
        price: 25,
        hidePriceTable: true,
        hiddenPriceCta: 'invalid-mode',
        signTodayUrl: 'signtoday.co.uk/x',
      },
    ]);
    assert.equal(invalidReport.valid, false);
    assert.equal(invalidReport.errors[0]?.errors.length, 2);
  });

  test('6. getProductSchema omits Offer.price when hidePriceTable is true and includes it when false', () => {
    const hiddenSchema = getProductSchema(
      {
        id: 'prod-1',
        slug: 'pvc-banners',
        title: 'PVC Banners',
        category: 'Signage',
        price: 49.99,
        hidePriceTable: true,
      },
      {
        baseUrl: 'https://www.printtodayuk.com',
        canonicalUrl: 'https://www.printtodayuk.com/product/pvc-banners',
        productImages: ['https://www.printtodayuk.com/banner.jpg'],
      }
    );

    assert.equal('price' in hiddenSchema.offers, false);
    assert.equal('priceValidUntil' in hiddenSchema.offers, false);
    assert.equal(hiddenSchema.offers['@type'], 'Offer');
    assert.equal(hiddenSchema.offers.priceCurrency, 'GBP');

    const visibleSchema = getProductSchema(
      {
        id: 'prod-2',
        slug: 'business-cards',
        title: 'Business Cards',
        category: 'Printing',
        price: 18.84,
        hidePriceTable: false,
      },
      {
        baseUrl: 'https://www.printtodayuk.com',
        canonicalUrl: 'https://www.printtodayuk.com/product/business-cards',
        productImages: ['https://www.printtodayuk.com/cards.jpg'],
      }
    );

    assert.equal(visibleSchema.offers.price, '18.84');
    assert.equal(typeof visibleSchema.offers.priceValidUntil, 'string');
  });
});
