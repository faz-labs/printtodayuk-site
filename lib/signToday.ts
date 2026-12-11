import { HiddenPriceCta } from './types';

export const SIGN_TODAY_DEFAULT_URL = 'https://www.signtoday.co.uk/all-products';

/**
 * Validates that an optional Sign Today override URL is a properly formed https:// URL.
 * Empty or whitespace-only values are considered unset (valid optional input).
 */
export function isValidHttpsUrl(raw?: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

export function resolveHiddenPriceCta(mode?: string | null): HiddenPriceCta {
  if (mode === 'signtoday' || mode === 'both') return mode;
  return 'whatsapp';
}

/**
 * Builds the outbound Sign Today URL for hidden-price products.
 * Uses product.signTodayUrl when it is a valid https:// URL, otherwise falls back
 * to SIGN_TODAY_DEFAULT_URL, and safely appends Print Today referral UTM parameters
 * without clobbering existing query strings.
 */
export function buildSignTodayUrl(product: { slug?: string; signTodayUrl?: string }): string {
  const base =
    product.signTodayUrl && isValidHttpsUrl(product.signTodayUrl)
      ? product.signTodayUrl.trim()
      : SIGN_TODAY_DEFAULT_URL;

  const url = new URL(base);
  url.searchParams.set('utm_source', 'printtodayuk');
  url.searchParams.set('utm_medium', 'referral');
  url.searchParams.set('utm_campaign', 'hidden_price');

  const slug = typeof product.slug === 'string' ? product.slug.trim() : '';
  if (slug) {
    url.searchParams.set('utm_content', slug);
  }

  return url.toString();
}
