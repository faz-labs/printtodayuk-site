import { getAdminDb, getAdminFieldValue, hasAdminSdkCredentials } from './firebaseAdmin';
import {
  CategoryConfig,
  Inquiry,
  PriceMatrixConfig,
  Product,
  ProductInput,
  QuantityTier,
  ReviewInput,
  ReviewItem,
  SiteBranding,
} from './types';
import { cleanFirestoreData, slugify } from './utils';
import {
  BulkTurnaroundRules,
  adjustProductPricingData,
  filterProductsByAdjustmentScope,
  resolveBulkAdjustmentFactors,
} from './productImportEngine';

if (typeof window !== 'undefined') {
  throw new Error('lib/db.server must only be imported on the server.');
}

async function resolveProductDocId(idOrSlug: string): Promise<string | null> {
  const db = await getAdminDb();
  const decoded = decodeURIComponent(idOrSlug).trim();

  const directSnap = await db.collection('products').doc(decoded).get();
  if (directSnap.exists) {
    return directSnap.id;
  }

  const slugSnap = await db.collection('products').where('slug', '==', decoded).limit(1).get();
  if (!slugSnap.empty) {
    return slugSnap.docs[0].id;
  }

  if (idOrSlug !== decoded) {
    const rawSlugSnap = await db.collection('products').where('slug', '==', idOrSlug).limit(1).get();
    if (!rawSlugSnap.empty) {
      return rawSlugSnap.docs[0].id;
    }
  }

  const allSnap = await db.collection('products').get();
  const targetLower = decoded.toLowerCase();
  const found = allSnap.docs.find((d) => {
    const data = d.data() as any;
    const prodSlug = (data.slug || '').toLowerCase().trim();
    return prodSlug === targetLower || d.id === decoded || d.id === idOrSlug || data.id === idOrSlug;
  });
  return found ? found.id : null;
}

export async function saveProductPricingData(
  productId: string,
  pricingData: {
    variantQuantityTiers?: Record<string, QuantityTier[]>;
    priceMatrix?: PriceMatrixConfig;
  }
): Promise<void> {
  if (!productId) return;
  const db = await getAdminDb();
  const targetDocId = (await resolveProductDocId(productId)) || productId;
  const cleanData = cleanFirestoreData(pricingData);
  await db
    .collection('products')
    .doc(targetDocId)
    .collection('pricingData')
    .doc('default')
    .set(cleanData, { merge: true });
}

export async function getProductPricingData(
  productId: string
): Promise<{ variantQuantityTiers?: Record<string, QuantityTier[]>; priceMatrix?: PriceMatrixConfig } | null> {
  if (!productId) return null;
  const db = await getAdminDb();
  const targetDocId = (await resolveProductDocId(productId)) || productId;
  const subSnap = await db
    .collection('products')
    .doc(targetDocId)
    .collection('pricingData')
    .doc('default')
    .get();

  if (!subSnap.exists) {
    return null;
  }

  const data = subSnap.data() as any;
  return {
    variantQuantityTiers: data.variantQuantityTiers,
    priceMatrix: data.priceMatrix,
  };
}

export async function getProducts(
  category?: string,
  includeInactive: boolean = false
): Promise<Product[]> {
  const db = await getAdminDb();
  const snap = category
    ? await db.collection('products').where('category', '==', category).get()
    : await db.collection('products').get();

  const products = snap.docs.map((d) => {
    const data = d.data() as any;
    const { variantQuantityTiers, priceMatrix, ...summary } = data;
    return {
      id: d.id,
      ...summary,
      title: data.title || '',
      category: data.category || '',
      subcategory: data.subcategory || '',
      price: typeof data.price === 'number' ? data.price : Number(data.price) || 0,
    };
  }) as Product[];

  return includeInactive ? products : products.filter((p) => p.isActive !== false);
}

export async function getProductById(idOrSlug: string): Promise<Product | null> {
  if (!idOrSlug) return null;
  const db = await getAdminDb();
  const decoded = decodeURIComponent(idOrSlug).trim();
  let resolvedProduct: Product | null = null;

  const slugSnap = await db.collection('products').where('slug', '==', decoded).limit(1).get();
  if (!slugSnap.empty) {
    const firstDoc = slugSnap.docs[0];
    resolvedProduct = { id: firstDoc.id, ...firstDoc.data() } as Product;
  }

  if (!resolvedProduct && idOrSlug !== decoded) {
    const rawSlugSnap = await db.collection('products').where('slug', '==', idOrSlug).limit(1).get();
    if (!rawSlugSnap.empty) {
      const firstDoc = rawSlugSnap.docs[0];
      resolvedProduct = { id: firstDoc.id, ...firstDoc.data() } as Product;
    }
  }

  if (!resolvedProduct) {
    const directSnap = await db.collection('products').doc(decoded).get();
    if (directSnap.exists) {
      resolvedProduct = { id: directSnap.id, ...directSnap.data() } as Product;
    }
  }

  if (!resolvedProduct) {
    const allSnap = await db.collection('products').get();
    const targetLower = decoded.toLowerCase();
    for (const d of allSnap.docs) {
      const data = d.data() as any;
      const prodSlug = (data.slug || '').toLowerCase().trim();
      if (prodSlug === targetLower || d.id === decoded || d.id === idOrSlug) {
        resolvedProduct = { id: d.id, ...data } as Product;
        break;
      }
    }
  }

  if (resolvedProduct) {
    const productId = resolvedProduct.id || resolvedProduct.slug;
    if (
      resolvedProduct.pricingDataExternal ||
      (!resolvedProduct.variantQuantityTiers && !resolvedProduct.priceMatrix)
    ) {
      const externalPricing = await getProductPricingData(productId);
      if (externalPricing) {
        if (externalPricing.variantQuantityTiers) {
          resolvedProduct.variantQuantityTiers = externalPricing.variantQuantityTiers;
        }
        if (externalPricing.priceMatrix) {
          resolvedProduct.priceMatrix = externalPricing.priceMatrix;
        }
      }
    }
  }

  return resolvedProduct;
}

export async function createProduct(productInput: ProductInput): Promise<Product> {
  const db = await getAdminDb();
  const slug = productInput.slug || slugify(productInput.title);

  let safeQuantityTiers = productInput.quantityTiers;
  if (typeof safeQuantityTiers === 'string') {
    try {
      safeQuantityTiers = JSON.parse(safeQuantityTiers);
    } catch {}
  }

  const variantKeysCount = productInput.variantQuantityTiers
    ? Object.keys(productInput.variantQuantityTiers).length
    : 0;
  const isLargePricingData =
    variantKeysCount > 5 ||
    Boolean(productInput.priceMatrix) ||
    Boolean(productInput.pricingDataExternal);

  const newProduct: Product = {
    ...productInput,
    quantityTiers: Array.isArray(safeQuantityTiers) ? safeQuantityTiers : productInput.quantityTiers,
    slug,
    pricingDataExternal: isLargePricingData ? true : productInput.pricingDataExternal,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  const pricingPayload = {
    variantQuantityTiers: productInput.variantQuantityTiers,
    priceMatrix: productInput.priceMatrix,
  };

  if (isLargePricingData) {
    delete (newProduct as any).variantQuantityTiers;
    delete (newProduct as any).priceMatrix;
  }

  const cleanData = cleanFirestoreData(newProduct);
  const docRef = await db.collection('products').add(cleanData);
  newProduct.id = docRef.id;

  if (isLargePricingData) {
    await db
      .collection('products')
      .doc(docRef.id)
      .collection('pricingData')
      .doc('default')
      .set(cleanFirestoreData(pricingPayload), { merge: true });
    newProduct.variantQuantityTiers = pricingPayload.variantQuantityTiers;
    newProduct.priceMatrix = pricingPayload.priceMatrix;
  }

  return newProduct;
}

export async function updateProduct(
  id: string,
  updates: Partial<Product>
): Promise<Product | null> {
  const db = await getAdminDb();

  let safeQuantityTiers = updates.quantityTiers;
  if (typeof safeQuantityTiers === 'string') {
    try {
      safeQuantityTiers = JSON.parse(safeQuantityTiers);
    } catch {}
  }

  const payload: any = {
    ...updates,
    ...(safeQuantityTiers !== undefined
      ? { quantityTiers: Array.isArray(safeQuantityTiers) ? safeQuantityTiers : updates.quantityTiers }
      : {}),
    updatedAt: Date.now(),
  };

  const isDiscountCleared = updates.discountedPrice === null;
  const isVariantTiersCleared =
    updates.variantQuantityTiers === null ||
    (updates.variantQuantityTiers !== undefined &&
      typeof updates.variantQuantityTiers === 'object' &&
      Object.keys(updates.variantQuantityTiers).length === 0);

  const hasVariantsInUpdate = updates.variantQuantityTiers !== undefined;
  const hasMatrixInUpdate = updates.priceMatrix !== undefined;
  const variantKeysCount = updates.variantQuantityTiers
    ? Object.keys(updates.variantQuantityTiers).length
    : 0;
  const isLargePricing =
    variantKeysCount > 5 || Boolean(updates.priceMatrix) || updates.pricingDataExternal === true;

  const targetDocId = await resolveProductDocId(id);
  if (!targetDocId) {
    return null;
  }

  const existingSnap = await db.collection('products').doc(targetDocId).get();
  const existingData = existingSnap.exists ? (existingSnap.data() as any) : {};
  const isAlreadyExternal = Boolean(existingData?.pricingDataExternal);

  const shouldUseExternal =
    (hasVariantsInUpdate || hasMatrixInUpdate) &&
    (isLargePricing || isAlreadyExternal);

  if (shouldUseExternal) {
    payload.pricingDataExternal = true;
    const pricingPayload: any = {};
    if (hasVariantsInUpdate) pricingPayload.variantQuantityTiers = updates.variantQuantityTiers;
    if (hasMatrixInUpdate) pricingPayload.priceMatrix = updates.priceMatrix;

    await db
      .collection('products')
      .doc(targetDocId)
      .collection('pricingData')
      .doc('default')
      .set(cleanFirestoreData(pricingPayload), { merge: true });

    delete payload.variantQuantityTiers;
    delete payload.priceMatrix;
  }

  const cleanData: any = cleanFirestoreData(payload);
  if (isDiscountCleared || isVariantTiersCleared || shouldUseExternal) {
    const FieldValue = await getAdminFieldValue();
    if (isDiscountCleared) {
      cleanData.discountedPrice = FieldValue.delete();
    }
    if (isVariantTiersCleared || (shouldUseExternal && existingData?.variantQuantityTiers !== undefined)) {
      cleanData.variantQuantityTiers = FieldValue.delete();
    }
    if (shouldUseExternal && existingData?.priceMatrix !== undefined) {
      cleanData.priceMatrix = FieldValue.delete();
    }
  }

  await db.collection('products').doc(targetDocId).update(cleanData);
  const updatedSnap = await db.collection('products').doc(targetDocId).get();
  if (!updatedSnap.exists) {
    return { id: targetDocId, ...payload } as Product;
  }
  const updatedDoc: Product = { id: updatedSnap.id, ...(updatedSnap.data() as any) };
  if (hasVariantsInUpdate) updatedDoc.variantQuantityTiers = updates.variantQuantityTiers;
  if (hasMatrixInUpdate) updatedDoc.priceMatrix = updates.priceMatrix;
  return updatedDoc;
}

export interface BulkPriceAdjustmentServerParams {
  scope: 'all' | 'category' | 'product';
  adjustmentMode?: 'overall' | 'turnaround';
  direction?: 'increase' | 'decrease';
  percent?: number;
  turnaroundAdjustments?: BulkTurnaroundRules;
  categoryName?: string;
  productId?: string;
  productIds?: string[];
  categories?: CategoryConfig[];
  scaleOptionAddons?: boolean;
  dryRun?: boolean;
}

export interface BulkPriceAdjustmentItemResult {
  id: string;
  slug: string;
  title: string;
  category: string;
  oldPrice: number;
  newPrice: number;
  oldDiscountedPrice?: number;
  newDiscountedPrice?: number;
  oldSameDayIncreasePercent?: number;
  newSameDayIncreasePercent?: number;
  oldNextDayIncreasePercent?: number;
  newNextDayIncreasePercent?: number;
  variantTablesUpdated: number;
  matrixCellsUpdated: number;
  optionAddonsUpdated: number;
}

export async function bulkAdjustProductPricesServer(
  params: BulkPriceAdjustmentServerParams
): Promise<{
  updatedCount: number;
  failedCount: number;
  factor: number;
  nextDayFactor: number;
  sameDayFactor: number;
  items: BulkPriceAdjustmentItemResult[];
  updatedSummaries: Product[];
}> {
  const db = await getAdminDb();
  const FieldValue = await getAdminFieldValue();

  const requestedIds = Array.isArray(params.productIds)
    ? Array.from(new Set(params.productIds.map((id) => String(id).trim()).filter(Boolean)))
    : [];

  const mapDocSnap = (docId: string, rawDoc: Record<string, any>) => {
    const product: Product = {
      id: docId,
      ...(rawDoc as any),
      title: rawDoc.title || '',
      category: rawDoc.category || '',
      subcategory: rawDoc.subcategory || '',
      price: typeof rawDoc.price === 'number' ? rawDoc.price : Number(rawDoc.price) || 0,
    };
    return { docId, rawDoc, product };
  };

  let rawProducts: Array<{
    docId: string;
    rawDoc: Record<string, any>;
    product: Product;
  }>;

  if (requestedIds.length > 0 && requestedIds.length <= 50 && typeof (db as any).getAll === 'function') {
    const refs = requestedIds.map((pid) => db.collection('products').doc(pid));
    const directSnaps = await (db as any).getAll(...refs);
    const existingSnaps = directSnaps.filter((s: any) => s?.exists);
    if (existingSnaps.length === requestedIds.length) {
      rawProducts = existingSnaps.map((d: any) =>
        mapDocSnap(d.id, (d.data() || {}) as Record<string, any>)
      );
    } else {
      const fullSnap = await db.collection('products').get();
      rawProducts = fullSnap.docs.map((d) => mapDocSnap(d.id, d.data() as Record<string, any>));
    }
  } else {
    const snap = await db.collection('products').get();
    rawProducts = snap.docs.map((d) => mapDocSnap(d.id, d.data() as Record<string, any>));
  }

  const matchingProducts = filterProductsByAdjustmentScope(
    rawProducts.map((r) => r.product),
    params.scope,
    {
      categoryName: params.categoryName,
      productId: params.productId,
      categories: params.categories,
    }
  );
  const requestedIdSet = requestedIds.length > 0 ? new Set(requestedIds) : null;
  const targetDocIds = new Set(matchingProducts.map((p) => p.id || p.slug));
  const targets = rawProducts.filter((r) => {
    const inScope = targetDocIds.has(r.docId) || targetDocIds.has(r.product.slug);
    if (!inScope) return false;
    if (!requestedIdSet) return true;
    return requestedIdSet.has(r.docId) || requestedIdSet.has(r.product.slug);
  });

  const { standardFactor, nextDayFactor, sameDayFactor } = resolveBulkAdjustmentFactors({
    adjustmentMode: params.adjustmentMode,
    direction: params.direction,
    percent: params.percent,
    turnaroundAdjustments: params.turnaroundAdjustments,
  });
  const isStandardChanging = Math.abs(standardFactor - 1) > 1e-6;

  const items: BulkPriceAdjustmentItemResult[] = [];
  const updatedSummaries: Product[] = [];
  let updatedCount = 0;
  let failedCount = 0;

  const batchSize = 15;
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async ({ docId, rawDoc, product }) => {
        try {
          const fullProduct: Product = { ...product };
          let hasSubDoc = false;

          if (isStandardChanging) {
            // Hydrate subcollection pricingData/default only when standard/variant/matrix prices change
            const subSnap = await db
              .collection('products')
              .doc(docId)
              .collection('pricingData')
              .doc('default')
              .get();

            hasSubDoc = subSnap.exists;
            if (hasSubDoc) {
              const subData = subSnap.data() as any;
              if (subData?.variantQuantityTiers) {
                fullProduct.variantQuantityTiers = subData.variantQuantityTiers;
              }
              if (subData?.priceMatrix) {
                fullProduct.priceMatrix = subData.priceMatrix;
              }
            }
          }

          const adjusted = adjustProductPricingData(fullProduct, {
            factor: standardFactor,
            nextDayFactor,
            sameDayFactor,
            rounding: 'nearest',
            minPrice: 0.5,
            scaleOptionAddons: params.scaleOptionAddons !== false,
            trackMultiplier: false,
          });

          const variantTablesCount =
            isStandardChanging && adjusted.variantQuantityTiers
              ? Object.keys(adjusted.variantQuantityTiers).length
              : 0;
          const matrixCellsCount =
            isStandardChanging && adjusted.priceMatrix?.cells
              ? Object.keys(adjusted.priceMatrix.cells).length
              : 0;

          let optionAddonsUpdated = 0;
          if (
            isStandardChanging &&
            Array.isArray(fullProduct.customFields) &&
            Array.isArray(adjusted.customFields)
          ) {
            for (let fi = 0; fi < fullProduct.customFields.length; fi++) {
              const oldOpts = fullProduct.customFields[fi]?.options || [];
              const newOpts = adjusted.customFields[fi]?.options || [];
              for (let oi = 0; oi < oldOpts.length; oi++) {
                if (oldOpts[oi] !== newOpts[oi]) optionAddonsUpdated++;
              }
            }
          }

          const isLargeOrExternal =
            Boolean(rawDoc.pricingDataExternal) ||
            hasSubDoc ||
            variantTablesCount > 5 ||
            matrixCellsCount > 0;

          if (!params.dryRun) {
            const docUpdates: Record<string, any> = {
              updatedAt: adjusted.updatedAt,
            };

            if (isStandardChanging) {
              docUpdates.price = adjusted.price;
              if (adjusted.discountedPrice !== undefined) {
                docUpdates.discountedPrice = adjusted.discountedPrice;
              }
              if (adjusted.quantityTiers !== undefined) {
                docUpdates.quantityTiers = adjusted.quantityTiers;
              }
              if (adjusted.customFields !== undefined) {
                docUpdates.customFields = adjusted.customFields;
              }

              if (isLargeOrExternal && (adjusted.variantQuantityTiers || adjusted.priceMatrix)) {
                docUpdates.pricingDataExternal = true;
                const pricingPayload: Record<string, any> = {};
                if (adjusted.variantQuantityTiers) {
                  pricingPayload.variantQuantityTiers = adjusted.variantQuantityTiers;
                }
                if (adjusted.priceMatrix) {
                  pricingPayload.priceMatrix = adjusted.priceMatrix;
                }
                await db
                  .collection('products')
                  .doc(docId)
                  .collection('pricingData')
                  .doc('default')
                  .set(cleanFirestoreData(pricingPayload), { merge: true });

                // Remove stale inline duplicates so parent doc stays lightweight and authoritative
                if (rawDoc.variantQuantityTiers !== undefined) {
                  docUpdates.variantQuantityTiers = FieldValue.delete();
                }
                if (rawDoc.priceMatrix !== undefined) {
                  docUpdates.priceMatrix = FieldValue.delete();
                }
              } else {
                if (adjusted.variantQuantityTiers !== undefined) {
                  docUpdates.variantQuantityTiers = adjusted.variantQuantityTiers;
                }
                if (adjusted.priceMatrix !== undefined) {
                  docUpdates.priceMatrix = adjusted.priceMatrix;
                }
              }
            }

            if (adjusted.sameDayIncreasePercent !== undefined) {
              docUpdates.sameDayIncreasePercent = adjusted.sameDayIncreasePercent;
            }
            if (adjusted.nextDayIncreasePercent !== undefined) {
              docUpdates.nextDayIncreasePercent = adjusted.nextDayIncreasePercent;
            }

            await db.collection('products').doc(docId).update(cleanFirestoreData(docUpdates));
          }

          updatedCount++;
          items.push({
            id: docId,
            slug: product.slug,
            title: product.title,
            category: product.category,
            oldPrice: product.price,
            newPrice: adjusted.price,
            oldDiscountedPrice: product.discountedPrice,
            newDiscountedPrice: adjusted.discountedPrice,
            oldSameDayIncreasePercent: product.sameDayIncreasePercent,
            newSameDayIncreasePercent: adjusted.sameDayIncreasePercent,
            oldNextDayIncreasePercent: product.nextDayIncreasePercent,
            newNextDayIncreasePercent: adjusted.nextDayIncreasePercent,
            variantTablesUpdated: variantTablesCount,
            matrixCellsUpdated: matrixCellsCount,
            optionAddonsUpdated,
          });

          const { variantQuantityTiers: _vt, priceMatrix: _pm, ...summaryRest } = adjusted;
          updatedSummaries.push({
            ...summaryRest,
            id: docId,
            pricingDataExternal: isLargeOrExternal || adjusted.pricingDataExternal,
          });
        } catch (err) {
          console.error(`Bulk price adjustment failed for product ${docId} (${product.slug}):`, err);
          failedCount++;
        }
      })
    );
  }

  return {
    updatedCount,
    failedCount,
    factor: standardFactor,
    nextDayFactor,
    sameDayFactor,
    items,
    updatedSummaries,
  };
}

export async function submitInquiry(
  inquiry: Omit<Inquiry, 'id' | 'createdAt'>
): Promise<{ success: boolean; id?: string }> {
  const db = await getAdminDb();
  const payload = cleanFirestoreData({
    ...inquiry,
    status: inquiry.status || 'pending',
    createdAt: Date.now(),
  });
  const docRef = await db.collection('inquiries').add(payload);
  return { success: true, id: docRef.id };
}

export async function getReviews(): Promise<ReviewItem[]> {
  const db = await getAdminDb();
  const snap = await db.collection('reviews').get();
  const reviews: ReviewItem[] = snap.docs.map((d) => ({
    ...(d.data() as any),
    id: d.id,
  }));
  reviews.sort(
    (a, b) => (a.order ?? 999) - (b.order ?? 999) || (b.createdAt || 0) - (a.createdAt || 0)
  );
  return reviews;
}

export async function createReview(input: ReviewInput): Promise<ReviewItem> {
  const db = await getAdminDb();
  const payload: any = {
    ...input,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  delete payload.id;
  const cleanData = cleanFirestoreData(payload);
  const docRef = await db.collection('reviews').add(cleanData);
  return {
    id: docRef.id,
    ...cleanData,
  } as ReviewItem;
}

export async function updateReview(
  id: string,
  updates: Partial<ReviewItem>
): Promise<ReviewItem | null> {
  const db = await getAdminDb();
  const payload: any = {
    ...updates,
    updatedAt: Date.now(),
  };
  delete payload.id;
  const cleanData = cleanFirestoreData(payload);

  const directRef = db.collection('reviews').doc(id);
  const directSnap = await directRef.get();

  if (directSnap.exists) {
    await directRef.update(cleanData);
    return { id: directSnap.id, ...directSnap.data(), ...cleanData } as ReviewItem;
  }

  const legacySnap = await db.collection('reviews').where('id', '==', id).get();
  if (legacySnap.empty) {
    return null;
  }

  let updatedDoc: ReviewItem | null = null;
  for (const d of legacySnap.docs) {
    await db.collection('reviews').doc(d.id).update(cleanData);
    updatedDoc = { id: d.id, ...d.data(), ...cleanData } as ReviewItem;
  }
  return updatedDoc;
}

export async function deleteReview(id: string): Promise<boolean> {
  const db = await getAdminDb();
  const directRef = db.collection('reviews').doc(id);
  const directSnap = await directRef.get();
  if (directSnap.exists) {
    await directRef.delete();
  }

  const legacySnap = await db.collection('reviews').where('id', '==', id).get();
  for (const d of legacySnap.docs) {
    await db.collection('reviews').doc(d.id).delete();
  }

  return true;
}

export async function logAdminAudit(entry: {
  action: string;
  identity: string;
  slug?: string;
  productCount?: number;
  dryRun?: boolean;
  summary: string;
  clientIp?: string;
}): Promise<void> {
  try {
    if (!hasAdminSdkCredentials()) {
      console.warn('[AdminAudit]', entry.action, entry.identity, entry.summary);
      return;
    }
    const db = await getAdminDb();
    await db.collection('admin_audit_logs').add(
      cleanFirestoreData({
        ...entry,
        timestamp: Date.now(),
        dateIso: new Date().toISOString(),
        createdAt: Date.now(),
      })
    );
  } catch (err) {
    console.warn('Could not write admin audit log via Admin SDK:', err);
  }
}

const DEFAULT_SITE_BRANDING: SiteBranding = {
  logoUrl: '',
  footerLogoUrl: '',
  logoAlt: 'Print Today UK',
};

export async function getSiteBranding(): Promise<SiteBranding | null> {
  if (!hasAdminSdkCredentials()) {
    return null;
  }

  const db = await getAdminDb();
  const docSnap = await db.collection('site_settings').doc('branding').get();
  if (!docSnap.exists) {
    return null;
  }

  const data = docSnap.data() || {};
  return {
    ...DEFAULT_SITE_BRANDING,
    logoUrl: typeof data.logoUrl === 'string' ? data.logoUrl : '',
    footerLogoUrl: typeof data.footerLogoUrl === 'string' ? data.footerLogoUrl : '',
    logoAlt:
      typeof data.logoAlt === 'string' && data.logoAlt.trim()
        ? data.logoAlt.trim()
        : DEFAULT_SITE_BRANDING.logoAlt,
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : undefined,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
  };
}

export async function saveSiteBranding(
  input: Partial<SiteBranding>
): Promise<SiteBranding> {
  if (!hasAdminSdkCredentials()) {
    throw new Error('Firebase Admin SDK credentials are not configured on this server.');
  }

  const payload: SiteBranding = {
    logoUrl: typeof input.logoUrl === 'string' ? input.logoUrl.trim() : '',
    footerLogoUrl:
      typeof input.footerLogoUrl === 'string' ? input.footerLogoUrl.trim() : '',
    logoAlt:
      (typeof input.logoAlt === 'string' ? input.logoAlt.trim() : '') ||
      DEFAULT_SITE_BRANDING.logoAlt,
    updatedAt: Date.now(),
    updatedBy: typeof input.updatedBy === 'string' ? input.updatedBy : undefined,
  };

  const db = await getAdminDb();
  await db
    .collection('site_settings')
    .doc('branding')
    .set(cleanFirestoreData(payload));

  return payload;
}
