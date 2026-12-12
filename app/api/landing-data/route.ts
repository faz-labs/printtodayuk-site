import { NextRequest, NextResponse } from 'next/server';
import { getLandingSections, getProducts, getCategories, invalidateLandingSectionsCache } from '@/lib/db';
import { toNavCategorySummary, toProductCardSummary } from '@/lib/serverCache';
import { verifyAdminAuth, checkRateLimit } from '@/lib/adminAuth';
import { DynamicSection, Product, CategoryConfig } from '@/lib/types';

export const dynamic = 'force-dynamic';

interface CachedPayload {
  sections: DynamicSection[];
  products: Product[];
  categories: CategoryConfig[];
  timestamp: number;
}

let memoryCache: CachedPayload | null = null;
const CACHE_TTL_MS = 60 * 1000; // 60 seconds in-memory cache; admin POST invalidates immediately

export async function POST(request: NextRequest) {
  const auth = await verifyAdminAuth(request);
  if (!auth.authenticated) {
    return NextResponse.json({ success: false, error: auth.error || 'Unauthorized' }, { status: 401 });
  }

  const rateLimit = await checkRateLimit(request, { bucket: 'admin' });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many requests. Please try again shortly.' },
      { status: 429 }
    );
  }

  memoryCache = null;
  invalidateLandingSectionsCache();
  return NextResponse.json({ success: true, message: 'Landing data cache invalidated' });
}

export async function GET(req: NextRequest) {
  const now = Date.now();
  const url = new URL(req.url);
  const isFreshRequested = url.searchParams.has('t') || url.searchParams.has('fresh');

  // 1. Serve from in-memory cache if fresh and not explicitly bypassed
  if (!isFreshRequested && memoryCache && now - memoryCache.timestamp < CACHE_TTL_MS) {
    return NextResponse.json(
      {
        sections: memoryCache.sections,
        products: memoryCache.products,
        categories: memoryCache.categories,
        cached: true,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=1800',
        },
      }
    );
  }

  // 2. Refresh from Firestore/Database with slimmed payloads to cut Fast Origin Transfers
  try {
    const [sections, rawProducts, rawCategories] = await Promise.all([
      getLandingSections().catch(() => []),
      getProducts().catch(() => []),
      getCategories().catch(() => []),
    ]);

    const products = rawProducts.map(toProductCardSummary);
    const categories = rawCategories.map(toNavCategorySummary);

    memoryCache = {
      sections,
      products,
      categories,
      timestamp: now,
    };

    return NextResponse.json(
      {
        sections,
        products,
        categories,
        cached: false,
      },
      {
        headers: {
          'Cache-Control': isFreshRequested
            ? 'no-store, no-cache, must-revalidate'
            : 'public, s-maxage=300, stale-while-revalidate=1800',
        },
      }
    );
  } catch (error) {
    console.error('Error fetching landing data:', error);
    if (memoryCache) {
      return NextResponse.json(
        {
          sections: memoryCache.sections,
          products: memoryCache.products,
          categories: memoryCache.categories,
          cached: true,
          fallback: true,
        },
        { status: 200 }
      );
    }
    return NextResponse.json({ sections: [], products: [], categories: [] }, { status: 500 });
  }
}
