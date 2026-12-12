import { NextRequest, NextResponse } from 'next/server';
import {
  getReviews as getServerReviews,
  createReview,
  updateReview,
  deleteReview,
} from '@/lib/db.server';
import { getReviews as getPublicReviews } from '@/lib/db';
import { hasAdminSdkCredentials } from '@/lib/firebaseAdmin';
import { checkRateLimit, logAdminAudit, verifyAdminAuth } from '@/lib/adminAuth';
import { ReviewInput, ReviewItem } from '@/lib/types';

let reviewsMemoryCache: { data: ReviewItem[]; timestamp: number } | null = null;
const REVIEWS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function GET(req: NextRequest) {
  try {
    const url = req?.url ? new URL(req.url) : null;
    const isFresh = Boolean(url && (url.searchParams.has('fresh') || url.searchParams.has('t')));
    const now = Date.now();
    const cacheHeader = isFresh
      ? 'no-store, no-cache, must-revalidate'
      : 'public, s-maxage=1800, stale-while-revalidate=86400';

    if (!isFresh && reviewsMemoryCache && now - reviewsMemoryCache.timestamp < REVIEWS_CACHE_TTL_MS) {
      return NextResponse.json(
        { success: true, reviews: reviewsMemoryCache.data },
        { headers: { 'Cache-Control': cacheHeader } }
      );
    }

    let reviews: ReviewItem[] | null = null;
    if (hasAdminSdkCredentials()) {
      try {
        reviews = await getServerReviews();
      } catch (adminErr) {
        console.warn('Admin SDK review fetch failed, falling back to public Firestore read:', adminErr);
      }
    }
    if (!reviews) {
      reviews = await getPublicReviews();
    }

    reviewsMemoryCache = { data: reviews, timestamp: now };
    return NextResponse.json(
      { success: true, reviews },
      { headers: { 'Cache-Control': cacheHeader } }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch reviews' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await verifyAdminAuth(req);
  if (!auth.authenticated) {
    return NextResponse.json(
      { success: false, error: auth.error || 'Unauthorized' },
      { status: 401 }
    );
  }

  const rateLimit = await checkRateLimit(req, { bucket: 'admin' });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many requests. Please try again shortly.' },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();

    // Support both single review and bulk review import (array or { items: ReviewInput[] })
    const items: ReviewInput[] = Array.isArray(body)
      ? body
      : Array.isArray(body.items)
      ? body.items
      : [body];

    if (items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No review items provided' },
        { status: 400 }
      );
    }

    const createdList = [];
    for (const item of items) {
      if (item && item.author && item.review) {
        const created = await createReview({
          ...item,
          rating: typeof item.rating === 'number' ? Math.min(5, Math.max(1, Math.round(item.rating))) : 5,
          platform: item.platform || 'google',
          isVerified: item.isVerified ?? true,
          isFeatured: item.isFeatured ?? true,
        });
        createdList.push(created);
      }
    }

    if (createdList.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Author and review content are required for each item' },
        { status: 400 }
      );
    }

    reviewsMemoryCache = null;
    await logAdminAudit({
      action: 'create_reviews',
      identity: auth.identity,
      summary: `Created ${createdList.length} review(s).`,
    });

    // If single item, return original shape for backward compatibility
    if (!Array.isArray(body) && !body.items && createdList.length === 1) {
      return NextResponse.json({ success: true, review: createdList[0] });
    }

    return NextResponse.json({
      success: true,
      count: createdList.length,
      reviews: createdList,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to create review' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const auth = await verifyAdminAuth(req);
  if (!auth.authenticated) {
    return NextResponse.json(
      { success: false, error: auth.error || 'Unauthorized' },
      { status: 401 }
    );
  }

  const rateLimit = await checkRateLimit(req, { bucket: 'admin' });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many requests. Please try again shortly.' },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const { id, ...updates } = body;
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Review ID is required' },
        { status: 400 }
      );
    }

    const updated = await updateReview(id, updates);
    reviewsMemoryCache = null;
    await logAdminAudit({
      action: 'update_review',
      identity: auth.identity,
      summary: `Updated review "${id}".`,
    });

    return NextResponse.json({ success: true, review: updated });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to update review' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await verifyAdminAuth(req);
  if (!auth.authenticated) {
    return NextResponse.json(
      { success: false, error: auth.error || 'Unauthorized' },
      { status: 401 }
    );
  }

  const rateLimit = await checkRateLimit(req, { bucket: 'admin' });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many requests. Please try again shortly.' },
      { status: 429 }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Review ID is required' },
        { status: 400 }
      );
    }

    await deleteReview(id);
    reviewsMemoryCache = null;
    await logAdminAudit({
      action: 'delete_review',
      identity: auth.identity,
      summary: `Deleted review "${id}".`,
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to delete review' },
      { status: 500 }
    );
  }
}
