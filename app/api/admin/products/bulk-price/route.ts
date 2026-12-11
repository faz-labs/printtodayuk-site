import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { verifyAdminAuth, checkRateLimit, logAdminAudit } from '@/lib/adminAuth';
import { hasAdminSdkCredentials } from '@/lib/firebaseAdmin';
import { bulkAdjustProductPricesServer } from '@/lib/db.server';
import { CategoryConfig } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function safeRevalidateStorefront(slugs: string[]) {
  try {
    revalidatePath('/', 'layout');
    revalidatePath('/all-products');
    revalidatePath('/clothing');
    revalidatePath('/category/[category]', 'page');
    revalidatePath('/product/[id]', 'page');
    for (const slug of slugs.slice(0, 60)) {
      revalidatePath(`/product/${slug}`);
    }
  } catch {
    // Incremental cache isn't active during isolated node unit tests
  }
}

import { BulkTurnaroundRules, TurnaroundAdjustmentRule } from '@/lib/productImportEngine';

function validateRule(raw: any, label: string): { rule?: TurnaroundAdjustmentRule; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const direction =
    raw.direction === 'decrease' ? 'decrease' : raw.direction === 'increase' ? 'increase' : null;
  const pct = typeof raw.percent === 'number' ? raw.percent : parseFloat(String(raw.percent ?? '0'));

  if (!Number.isFinite(pct) || pct < 0 || pct > 500) {
    return { error: `${label} percentage must be between 0 and 500.` };
  }
  if (pct === 0) {
    return {};
  }
  if (!direction) {
    return { error: `${label} direction must be "increase" or "decrease".` };
  }
  if (direction === 'decrease' && pct > 95) {
    return { error: `${label} decrease percentage cannot exceed 95%.` };
  }
  return { rule: { direction, percent: pct } };
}

export async function POST(request: NextRequest) {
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
      { success: false, error: 'Too many requests. Admin API is rate-limited.' },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const adjustmentMode =
      body.adjustmentMode === 'turnaround' ? 'turnaround' : 'overall';
    const scope =
      body.scope === 'all' || body.scope === 'category' || body.scope === 'product'
        ? body.scope
        : null;

    if (!scope) {
      return NextResponse.json(
        { success: false, error: 'scope must be "all", "category", or "product".' },
        { status: 400 }
      );
    }

    let direction: 'increase' | 'decrease' | undefined;
    let rawPercent: number | undefined;
    let turnaroundAdjustments: BulkTurnaroundRules | undefined;
    let auditDescriptor = '';

    if (adjustmentMode === 'turnaround') {
      const rawRules = body.turnaroundAdjustments;
      if (!rawRules || typeof rawRules !== 'object') {
        return NextResponse.json(
          { success: false, error: 'turnaroundAdjustments is required in turnaround mode.' },
          { status: 400 }
        );
      }

      const std = validateRule(rawRules.standard, '3-5 Working Days');
      const nxt = validateRule(rawRules.nextDay, '1-2 Working Days');
      const sd = validateRule(rawRules.sameDay, 'Same Day');
      const firstError = std.error || nxt.error || sd.error;
      if (firstError) {
        return NextResponse.json({ success: false, error: firstError }, { status: 400 });
      }

      if (!std.rule && !nxt.rule && !sd.rule) {
        return NextResponse.json(
          {
            success: false,
            error: 'Please enter a percentage greater than 0 for at least one turnaround tier.',
          },
          { status: 400 }
        );
      }

      turnaroundAdjustments = {
        ...(std.rule ? { standard: std.rule } : {}),
        ...(nxt.rule ? { nextDay: nxt.rule } : {}),
        ...(sd.rule ? { sameDay: sd.rule } : {}),
      };

      const parts: string[] = [];
      if (sd.rule) parts.push(`Same Day ${sd.rule.direction === 'increase' ? '+' : '-'}${sd.rule.percent}%`);
      if (nxt.rule) parts.push(`1-2 Days ${nxt.rule.direction === 'increase' ? '+' : '-'}${nxt.rule.percent}%`);
      if (std.rule) parts.push(`3-5 Days ${std.rule.direction === 'increase' ? '+' : '-'}${std.rule.percent}%`);
      auditDescriptor = parts.join(', ');
    } else {
      direction =
        body.direction === 'decrease' ? 'decrease' : body.direction === 'increase' ? 'increase' : undefined;
      const parsedPct =
        typeof body.percent === 'number' ? body.percent : parseFloat(String(body.percent || ''));

      if (!direction) {
        return NextResponse.json(
          { success: false, error: 'direction must be "increase" or "decrease".' },
          { status: 400 }
        );
      }

      if (!Number.isFinite(parsedPct) || parsedPct <= 0 || parsedPct > 500) {
        return NextResponse.json(
          { success: false, error: 'percent must be greater than 0 and at most 500.' },
          { status: 400 }
        );
      }

      if (direction === 'decrease' && parsedPct > 95) {
        return NextResponse.json(
          { success: false, error: 'Decrease percentage cannot exceed 95%.' },
          { status: 400 }
        );
      }

      rawPercent = parsedPct;
      auditDescriptor = `${direction === 'increase' ? '+' : '-'}${parsedPct}% (all tiers)`;
    }

    if (!hasAdminSdkCredentials()) {
      return NextResponse.json(
        {
          success: false,
          error: 'Firebase Admin SDK credentials are not configured on this server.',
        },
        { status: 503 }
      );
    }

    const categoryName = typeof body.categoryName === 'string' ? body.categoryName.trim() : undefined;
    const productId = typeof body.productId === 'string' ? body.productId.trim() : undefined;
    const productIds = Array.isArray(body.productIds)
      ? body.productIds
          .filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id: string) => id.trim())
      : undefined;
    const skipRevalidate = Boolean(body.skipRevalidate);
    const priorUpdatedCount =
      typeof body.priorUpdatedCount === 'number' && Number.isFinite(body.priorUpdatedCount)
        ? body.priorUpdatedCount
        : 0;
    const categories = Array.isArray(body.categories) ? (body.categories as CategoryConfig[]) : undefined;
    const scaleOptionAddons = body.scaleOptionAddons !== false;
    const dryRun = Boolean(body.dryRun);

    const result = await bulkAdjustProductPricesServer({
      scope,
      adjustmentMode,
      direction,
      percent: rawPercent,
      turnaroundAdjustments,
      categoryName,
      productId,
      productIds,
      categories,
      scaleOptionAddons,
      dryRun,
    });

    if (!dryRun && !skipRevalidate && result.updatedCount > 0) {
      safeRevalidateStorefront(result.items.map((i) => i.slug).filter(Boolean));
    }

    if (!skipRevalidate || result.failedCount > 0) {
      const totalLogged = priorUpdatedCount + result.updatedCount;
      await logAdminAudit({
        action: dryRun ? 'bulk_price_adjustment_dry_run' : 'bulk_price_adjustment',
        identity: auth.identity,
        productCount: totalLogged,
        dryRun,
        summary: `${dryRun ? '[Dry Run] ' : ''}${auditDescriptor} across scope "${scope}" (${totalLogged} updated, ${result.failedCount} failed).`,
      });
    }

    return NextResponse.json({
      success: result.failedCount === 0,
      dryRun,
      ...result,
    });
  } catch (err: any) {
    console.error('Bulk price adjustment API error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Bulk price adjustment failed.' },
      { status: 500 }
    );
  }
}
