import { NextRequest, NextResponse } from 'next/server';
import { submitInquiry } from '@/lib/db.server';
import { sendInquiryEmail } from '@/lib/email';
import { checkRateLimit } from '@/lib/adminAuth';
import { InquiryType } from '@/lib/types';

const ALLOWED_TYPES = new Set<InquiryType>(['call_me', 'quote', 'general']);

function sanitizeSelectedOptions(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 30);
  for (const [k, v] of entries) {
    const cleanKey = String(k).trim().slice(0, 100);
    const cleanVal = String(v ?? '').trim().slice(0, 300);
    if (cleanKey) {
      result[cleanKey] = cleanVal;
    }
  }
  return result;
}

export async function POST(request: NextRequest) {
  const rateLimit = await checkRateLimit(request, { bucket: 'public_form' });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many requests. Please wait a minute and try again.' },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const {
      type,
      name,
      phone,
      email,
      productId,
      productTitle,
      productContext,
      selectedOptions,
      details,
    } = body;

    if (!phone || typeof phone !== 'string' || !phone.trim() || phone.trim().length > 40) {
      return NextResponse.json(
        { success: false, error: 'Please provide a valid phone number (max 40 characters).' },
        { status: 400 }
      );
    }

    if (
      !email ||
      typeof email !== 'string' ||
      !email.trim() ||
      !email.includes('@') ||
      email.trim().length > 200
    ) {
      return NextResponse.json(
        { success: false, error: 'Please provide a valid email address.' },
        { status: 400 }
      );
    }

    if (typeof details === 'string' && details.trim().length > 5000) {
      return NextResponse.json(
        { success: false, error: 'Project details must be under 5000 characters.' },
        { status: 400 }
      );
    }

    const cleanType: InquiryType =
      typeof type === 'string' && ALLOWED_TYPES.has(type as InquiryType)
        ? (type as InquiryType)
        : 'call_me';
    const cleanName =
      (name && typeof name === 'string' ? name.trim().slice(0, 120) : '') || 'Website Customer';
    const cleanPhone = phone.trim();
    const cleanEmail = email.trim();
    const cleanProductId =
      typeof productId === 'string' && productId.trim() ? productId.trim().slice(0, 120) : undefined;
    const cleanProductTitle =
      typeof productTitle === 'string' && productTitle.trim()
        ? productTitle.trim().slice(0, 200)
        : undefined;
    const cleanProductContext =
      (productContext && typeof productContext === 'string'
        ? productContext.trim().slice(0, 300)
        : '') || 'General Product Inquiry';
    const cleanDetails = details && typeof details === 'string' ? details.trim() : '';
    const cleanOptions = sanitizeSelectedOptions(selectedOptions);

    // 1. Record inquiry in Firestore via Admin SDK
    let inquiryId: string | undefined;
    try {
      const res = await submitInquiry({
        type: cleanType,
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        productId: cleanProductId,
        productTitle: cleanProductTitle,
        productContext: cleanProductContext,
        selectedOptions: cleanOptions,
        details: cleanDetails,
        status: 'pending',
      });
      inquiryId = res.id;
    } catch (dbErr) {
      console.warn('Inquiry DB record note:', dbErr);
    }

    // 2. Dispatch email to sales@printtodayuk.com with full product specifications
    let emailSent = false;
    try {
      const emailRes = await sendInquiryEmail({
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        productContext: cleanProductContext,
        selectedOptions: cleanOptions,
        details: cleanDetails,
      });
      emailSent = emailRes.sent;
    } catch (emailErr) {
      console.warn('Inquiry email dispatch note:', emailErr);
    }

    return NextResponse.json({
      success: true,
      inquiryId,
      emailSent,
      message: 'Call back request received successfully.',
    });
  } catch (error: any) {
    console.error('Inquiries API error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to process inquiry' },
      { status: 500 }
    );
  }
}
