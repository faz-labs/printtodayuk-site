import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { verifyAdminAuth, checkRateLimit, logAdminAudit } from '@/lib/adminAuth';
import { hasAdminSdkCredentials } from '@/lib/firebaseAdmin';
import {
  getSiteBranding as getServerSiteBranding,
  saveSiteBranding,
} from '@/lib/db.server';
import { getSiteBranding as getPublicSiteBranding } from '@/lib/db';
import { isSafeAssetUrl } from '@/lib/utils';
import { SiteBranding } from '@/lib/types';

export const dynamic = 'force-dynamic';

const DEFAULT_BRANDING: SiteBranding = {
  logoUrl: '',
  footerLogoUrl: '',
  logoAlt: 'Print Today UK',
};

let brandingMemoryCache: { data: SiteBranding; timestamp: number } | null = null;
const BRANDING_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

function safeRevalidateLayout() {
  try {
    revalidatePath('/', 'layout');
  } catch {
    // No Next incremental cache active inside direct unit test runner
  }
}

export async function GET(request: NextRequest) {
  try {
    const url = request?.url ? new URL(request.url) : null;
    const isFresh = Boolean(url && (url.searchParams.has('fresh') || url.searchParams.has('t')));
    const now = Date.now();

    if (!isFresh && brandingMemoryCache && now - brandingMemoryCache.timestamp < BRANDING_CACHE_TTL_MS) {
      return NextResponse.json(
        {
          success: true,
          branding: brandingMemoryCache.data,
        },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=3600',
          },
        }
      );
    }

    let branding: SiteBranding | null = null;
    if (hasAdminSdkCredentials()) {
      try {
        branding = await getServerSiteBranding();
      } catch (adminErr) {
        console.warn('Admin SDK branding fetch failed, falling back cleanly:', adminErr);
      }
    }
    if (!branding) {
      branding = await getPublicSiteBranding().catch(() => null);
    }

    const resolvedBranding: SiteBranding = {
      ...DEFAULT_BRANDING,
      ...(branding || {}),
    };
    brandingMemoryCache = { data: resolvedBranding, timestamp: now };

    return NextResponse.json(
      {
        success: true,
        branding: resolvedBranding,
      },
      {
        headers: {
          'Cache-Control': isFresh
            ? 'no-store, no-cache, must-revalidate'
            : 'public, s-maxage=300, stale-while-revalidate=3600',
        },
      }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load site branding.' },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  const auth = await verifyAdminAuth(request);
  if (!auth.authenticated) {
    return NextResponse.json(
      { success: false, error: auth.error || 'Unauthorized' },
      { status: 401 }
    );
  }

  const rateLimit = await checkRateLimit(request, { bucket: 'admin' });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many requests. Please try again shortly.' },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const logoUrl = typeof body.logoUrl === 'string' ? body.logoUrl.trim() : '';
    const footerLogoUrl =
      typeof body.footerLogoUrl === 'string' ? body.footerLogoUrl.trim() : '';
    const logoAlt =
      (typeof body.logoAlt === 'string' ? body.logoAlt.trim().slice(0, 160) : '') ||
      'Print Today UK';

    if (!isSafeAssetUrl(logoUrl)) {
      return NextResponse.json(
        { success: false, error: 'Please provide a valid HTTP(S) or relative path for the main logo URL.' },
        { status: 400 }
      );
    }

    if (!isSafeAssetUrl(footerLogoUrl)) {
      return NextResponse.json(
        { success: false, error: 'Please provide a valid HTTP(S) or relative path for the footer logo URL.' },
        { status: 400 }
      );
    }

    const saved = await saveSiteBranding({
      logoUrl,
      footerLogoUrl,
      logoAlt,
      updatedBy: auth.identity,
    });

    brandingMemoryCache = null;
    safeRevalidateLayout();

    await logAdminAudit({
      action: 'update_site_branding',
      identity: auth.identity,
      summary: logoUrl
        ? `Updated website logo URL (${logoUrl.slice(0, 120)}).`
        : 'Cleared custom website logo (using default).',
    });

    return NextResponse.json({
      success: true,
      branding: saved,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to save branding settings.' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await verifyAdminAuth(request);
  if (!auth.authenticated) {
    return NextResponse.json(
      { success: false, error: auth.error || 'Unauthorized' },
      { status: 401 }
    );
  }

  const rateLimit = await checkRateLimit(request, { bucket: 'admin' });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many requests. Please try again shortly.' },
      { status: 429 }
    );
  }

  try {
    const resetBranding = await saveSiteBranding({
      logoUrl: '',
      footerLogoUrl: '',
      logoAlt: 'Print Today UK',
      updatedBy: auth.identity,
    });

    brandingMemoryCache = null;
    safeRevalidateLayout();

    await logAdminAudit({
      action: 'reset_site_branding',
      identity: auth.identity,
      summary: 'Reset website logo to default brand logo.',
    });

    return NextResponse.json({
      success: true,
      branding: resetBranding,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to reset website logo.' },
      { status: 500 }
    );
  }
}
