import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, beforeEach, afterEach } from 'node:test';
import { NextRequest } from 'next/server';
import { clearRateLimitStoreForTests } from '@/lib/adminAuth';
import { isSafeAssetUrl } from '@/lib/utils';

const TEST_API_TOKEN = 'branding-test-admin-token-987654321';

describe('CMS Website Logo & Branding Settings', () => {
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

  test('isSafeAssetUrl allows reset empty string, relative paths, and HTTPS URLs while blocking unsafe protocols', () => {
    assert.equal(isSafeAssetUrl(''), true);
    assert.equal(isSafeAssetUrl('   '), true);
    assert.equal(isSafeAssetUrl('/images/logo.png?v=2'), true);
    assert.equal(
      isSafeAssetUrl('https://d123456.cloudfront.net/Print%20Today/1700000000-logo.webp'),
      true
    );
    assert.equal(
      isSafeAssetUrl('https://bucket.s3.eu-west-2.amazonaws.com/Print%20Today/logo.svg'),
      true
    );

    assert.equal(isSafeAssetUrl('javascript:alert(1)'), false);
    assert.equal(isSafeAssetUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeAssetUrl('vbscript:msgbox(1)'), false);
  });

  test('GET /api/branding returns public branding JSON with defaults', async () => {
    const { GET } = await import('@/app/api/branding/route');
    const res = await GET(new NextRequest('http://localhost:3000/api/branding'));
    assert.equal(res.status, 200);

    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(data.branding);
    assert.equal(typeof data.branding.logoUrl, 'string');
    assert.equal(typeof data.branding.logoAlt, 'string');
  });

  test('PUT and DELETE /api/branding reject unauthenticated and spoofed requests with 401', async () => {
    const { PUT, DELETE } = await import('@/app/api/branding/route');

    const putReq = new NextRequest('http://localhost:3000/api/branding', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'cms_session=fake-admin-cookie-payload',
      },
      body: JSON.stringify({ logoUrl: 'https://example.com/logo.png' }),
    });
    const putRes = await PUT(putReq);
    assert.equal(putRes.status, 401);

    const delReq = new NextRequest('http://localhost:3000/api/branding', {
      method: 'DELETE',
    });
    const delRes = await DELETE(delReq);
    assert.equal(delRes.status, 401);
  });

  test('PUT /api/branding rejects unsafe javascript: logo URLs with 400 when authenticated', async () => {
    process.env.ADMIN_API_TOKEN = TEST_API_TOKEN;
    const { PUT } = await import('@/app/api/branding/route');

    const badMainReq = new NextRequest('http://localhost:3000/api/branding', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_API_TOKEN}`,
      },
      body: JSON.stringify({ logoUrl: 'javascript:alert(1)' }),
    });
    const badMainRes = await PUT(badMainReq);
    assert.equal(badMainRes.status, 400);

    const badFooterReq = new NextRequest('http://localhost:3000/api/branding', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_API_TOKEN}`,
      },
      body: JSON.stringify({
        logoUrl: 'https://cdn.example.com/Print%20Today/logo.png',
        footerLogoUrl: 'javascript:alert(2)',
      }),
    });
    const badFooterRes = await PUT(badFooterReq);
    assert.equal(badFooterRes.status, 400);
  });

  test('firestore.rules secures site_settings with public read and admin-only write', () => {
    const rulesPath = path.join(process.cwd(), 'firestore.rules');
    const rules = fs.readFileSync(rulesPath, 'utf8');
    assert.match(rules, /match\s+\/site_settings\/\{settingId\}/);
    assert.match(rules, /allow\s+read:\s+if\s+true;/);
    assert.match(rules, /allow\s+write:\s+if\s+isAdmin\(\);/);
  });

  test('convertAndOptimizeImage preserves .svg logos even when MIME type is omitted', async () => {
    const { convertAndOptimizeImage } = await import('@/lib/image-optimizer');
    const svgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'brand-logo.SVG', {
      type: '',
    });
    const result = await convertAndOptimizeImage(svgFile);
    assert.equal(result, svgFile);
    assert.equal(result.name, 'brand-logo.SVG');
  });
});
