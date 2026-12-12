import { cache } from 'react';
import {
  getProducts,
  getProductById,
  getCategories,
  getLandingSections,
  getHeroSlides,
  getReviews,
  getArtworkGuides,
  getArtworkGuideBySlug,
  getSiteBranding as getClientSiteBranding,
} from './db';
import { getSiteBranding as getServerSiteBranding } from './db.server';
import { hasAdminSdkCredentials } from './firebaseAdmin';
import { CategoryConfig, Product } from './types';

/**
 * Strips heavy product fields (customFields, quantityTiers, variantQuantityTiers,
 * priceMatrix, features, gallery images, full description) before passing products
 * through Server -> Client boundaries (Navbar, Mega Menu, Search).
 * Dramatically reduces HTML/RSC payload sizes, ISR Read/Write 8KB units, and Fast Origin Transfers.
 */
export function toNavProductSummary(p: Product): Product {
  return {
    id: p.id,
    title: p.title,
    slug: p.slug,
    description: '',
    imageUrl: p.imageUrl,
    price: p.price,
    ...(p.discountedPrice !== undefined ? { discountedPrice: p.discountedPrice } : {}),
    category: p.category,
    ...(p.subcategory ? { subcategory: p.subcategory } : {}),
    isSameDayAvailable: Boolean(p.isSameDayAvailable),
    ...(p.isActive !== undefined ? { isActive: p.isActive } : {}),
    ...(p.hidePriceTable ? { hidePriceTable: true } : {}),
    ...(p.hiddenPriceCta ? { hiddenPriceCta: p.hiddenPriceCta } : {}),
    ...(p.showInMoreProducts ? { showInMoreProducts: true } : {}),
    createdAt: 0,
    updatedAt: 0,
  };
}

/**
 * Compact product projection for storefront cards, grids, category listings,
 * landing sections, and related products.
 */
export function toProductCardSummary(p: Product): Product {
  return {
    id: p.id,
    title: p.title,
    slug: p.slug,
    description: p.description ? p.description.slice(0, 160) : '',
    imageUrl: p.imageUrl,
    price: p.price,
    ...(p.discountedPrice !== undefined ? { discountedPrice: p.discountedPrice } : {}),
    category: p.category,
    ...(p.subcategory ? { subcategory: p.subcategory } : {}),
    isSameDayAvailable: Boolean(p.isSameDayAvailable),
    ...(p.minQuantity !== undefined ? { minQuantity: p.minQuantity } : {}),
    ...(p.isActive !== undefined ? { isActive: p.isActive } : {}),
    ...(p.hidePriceTable ? { hidePriceTable: true } : {}),
    ...(p.hiddenPriceCta ? { hiddenPriceCta: p.hiddenPriceCta } : {}),
    ...(p.showInMoreProducts ? { showInMoreProducts: true } : {}),
    createdAt: p.createdAt || 0,
    updatedAt: p.updatedAt || 0,
  };
}

/**
 * Compact category projection for Navbar and Mega Menu navigation.
 */
export function toNavCategorySummary(c: CategoryConfig): CategoryConfig {
  return {
    ...(c.id ? { id: c.id } : {}),
    name: c.name,
    ...(c.slug ? { slug: c.slug } : {}),
    ...(c.icon ? { icon: c.icon } : {}),
    ...(c.imageUrl ? { imageUrl: c.imageUrl } : {}),
    ...(c.isBestSeller ? { isBestSeller: true } : {}),
  };
}

/**
 * Per-request deduplicated data loaders using React cache().
 * Prevents StorefrontLayout, generateMetadata(), and Page components from
 * firing duplicate Firestore reads within the same SSR/ISR render pass.
 */
export const getCachedProducts = cache(async () => {
  return getProducts().catch(() => []);
});

export const getCachedCategories = cache(async () => {
  return getCategories().catch(() => []);
});

export const getCachedProductById = cache(async (idOrSlug: string) => {
  return getProductById(idOrSlug).catch(() => null);
});

export const getCachedLandingSections = cache(async () => {
  return getLandingSections().catch(() => []);
});

export const getCachedHeroSlides = cache(async () => {
  return getHeroSlides().catch(() => []);
});

export const getCachedReviews = cache(async () => {
  return getReviews().catch(() => []);
});

export const getCachedArtworkGuides = cache(async (includeUnpublished: boolean = false) => {
  return getArtworkGuides(includeUnpublished).catch(() => []);
});

export const getCachedArtworkGuideBySlug = cache(async (slug: string) => {
  return getArtworkGuideBySlug(slug).catch(() => null);
});

export const getCachedSiteBranding = cache(async () => {
  if (hasAdminSdkCredentials()) {
    const serverBranding = await getServerSiteBranding().catch(() => null);
    if (serverBranding) return serverBranding;
  }
  return getClientSiteBranding().catch(() => null);
});
