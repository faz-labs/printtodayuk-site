/**
 * Print Today UK - Product Import, Validation, Repricing & Price Matrix Engine
 * Fulfills CMS Process 1 (Bulk Product Import), Process 2 (Price Matrix), and Process 6 (Pricing Rules).
 */

import {
  Product,
  CategoryConfig,
  QuantityTier,
  CustomField,
  PriceMatrixConfig,
  ProductImportValidationReport,
  ProductImportResult,
} from './types';
import { cleanOptionDisplayName, resolveTurnaroundPercentages } from './pricingEngine';
import { isValidHttpsUrl } from './signToday';
import { slugify } from './utils';

/**
 * Validates a list of products before importing.
 * Produces a clear, readable validation report highlighting exact errors per product.
 */
export function validateProductImport(
  products: any[],
  existingSlugs: Set<string> = new Set()
): ProductImportValidationReport {
  const errors: ProductImportValidationReport['errors'] = [];
  const warnings: ProductImportValidationReport['warnings'] = [];

  if (!Array.isArray(products) || products.length === 0) {
    return {
      valid: false,
      totalProducts: 0,
      validCount: 0,
      invalidCount: 0,
      errors: [{ productIndex: -1, errors: ['File contains no valid product records or is not a JSON array.'] }],
      warnings: [],
    };
  }

  const batchSlugs = new Set<string>();

  products.forEach((rawProd, idx) => {
    const prodErrors: string[] = [];
    const prodWarnings: string[] = [];

    if (!rawProd || typeof rawProd !== 'object') {
      errors.push({ productIndex: idx, errors: ['Item is not a valid JSON object.'] });
      return;
    }

    const title = typeof rawProd.title === 'string' ? rawProd.title.trim() : '';
    const slug = typeof rawProd.slug === 'string' ? rawProd.slug.trim().toLowerCase() : '';
    const category = typeof rawProd.category === 'string' ? rawProd.category.trim() : '';

    // 1. Required Fields
    if (!title) {
      prodErrors.push('Missing required field: "title".');
    }
    if (!slug) {
      prodErrors.push('Missing required field: "slug".');
    } else {
      // Slug uniqueness in file
      if (batchSlugs.has(slug)) {
        prodErrors.push(`Duplicate slug "${slug}" found multiple times in the import file.`);
      }
      batchSlugs.add(slug);

      // Warning if slug already exists in database (will update/replace)
      if (existingSlugs.has(slug)) {
        prodWarnings.push(`Slug "${slug}" already exists in the catalog; this import will update it.`);
      }
    }

    if (!category) {
      prodErrors.push('Missing required field: "category".');
    }

    // Auto-parse JSON strings for structured fields if passed as strings
    if (typeof rawProd.customFields === 'string') {
      try { rawProd.customFields = JSON.parse(rawProd.customFields); } catch {}
    }
    if (typeof rawProd.features === 'string') {
      try { rawProd.features = JSON.parse(rawProd.features); } catch {}
    }
    if (typeof rawProd.priceMatrix === 'string') {
      try { rawProd.priceMatrix = JSON.parse(rawProd.priceMatrix); } catch {}
    }

    // 2. Base Price validation & Auto-Derivation
    let basePrice = Number(rawProd.price);

    // Auto-derive only if price was omitted
    if (rawProd.price === undefined || rawProd.price === null || rawProd.price === '') {
      const qTiers = parseTiers(rawProd.quantityTiers);
      if (Array.isArray(qTiers) && qTiers.length > 0 && typeof qTiers[0]?.price === 'number' && qTiers[0].price > 0) {
        basePrice = qTiers[0].price;
        rawProd.price = basePrice;
      } else if (rawProd.priceMatrix?.cells) {
        const cellValues = Object.values(rawProd.priceMatrix.cells).filter((v): v is number => typeof v === 'number' && v > 0);
        if (cellValues.length > 0) {
          basePrice = Math.min(...cellValues);
          rawProd.price = basePrice;
        }
      } else if (existingSlugs.has(slug)) {
        // In merge update mode for existing product, missing price is allowed (retains existing product price)
        basePrice = 1;
      }
    }

    if (isNaN(basePrice) || basePrice <= 0) {
      prodErrors.push(`Invalid price "${rawProd.price}". Price must be a positive numeric value.`);
    }

    // 3. Image URL reachability / format check
    if (rawProd.imageUrl) {
      if (typeof rawProd.imageUrl !== 'string' || !isValidUrlString(rawProd.imageUrl)) {
        prodErrors.push(`Invalid image URL format: "${rawProd.imageUrl}". Must be http:// or https:// or valid path.`);
      }
    }

    // 4. Base Quantity Tiers validation & normalization
    if (rawProd.quantityTiers !== undefined) {
      const qTiers = parseTiers(rawProd.quantityTiers);
      if (!Array.isArray(qTiers)) {
        prodErrors.push('Invalid "quantityTiers". Must be a valid JSON array of quantity tiers or JSON string.');
      } else {
        // Normalise rawProd.quantityTiers to array so it is never saved as string
        rawProd.quantityTiers = qTiers;
        if (qTiers.length > 0) {
          validateTierList(qTiers, 'Base quantityTiers', prodErrors);
        }
      }
    }

    // 5. Custom Fields validation
    const availableOptions = new Set<string>();
    if (Array.isArray(rawProd.customFields)) {
      rawProd.customFields.forEach((cf: any, cfIdx: number) => {
        if (!cf || typeof cf !== 'object' || !cf.name) {
          prodErrors.push(`customFields[${cfIdx}] is missing a valid "name".`);
        }
        if (!Array.isArray(cf.options) || cf.options.length === 0) {
          prodErrors.push(`customFields[${cfIdx}] ("${cf.name || ''}") has no options defined.`);
        } else {
          cf.options.forEach((opt: any) => {
            if (typeof opt === 'string' && opt.trim()) {
              availableOptions.add(cleanOptionDisplayName(opt).trim().toLowerCase());
            }
          });
        }
      });
    }

    // 6. Variant Quantity Tiers validation & normalization
    if (rawProd.variantQuantityTiers) {
      if (typeof rawProd.variantQuantityTiers === 'string') {
        try { rawProd.variantQuantityTiers = JSON.parse(rawProd.variantQuantityTiers); } catch {}
      }
      if (typeof rawProd.variantQuantityTiers !== 'object' || Array.isArray(rawProd.variantQuantityTiers)) {
        prodErrors.push('"variantQuantityTiers" must be an object with variant keys as properties.');
      } else {
        for (const [varKey, tiers] of Object.entries(rawProd.variantQuantityTiers)) {
          const parsedV = parseTiers(tiers);
          if (!Array.isArray(parsedV) || parsedV.length === 0) {
            prodErrors.push(`Variant table "${varKey}" contains empty or invalid quantity tiers.`);
          } else {
            rawProd.variantQuantityTiers[varKey] = parsedV;
            validateTierList(parsedV, `Variant "${varKey}"`, prodErrors);
          }

          // Check if variant key contains only options that exist in customFields (if customFields defined)
          if (availableOptions.size > 0 && varKey !== 'default') {
            const keyParts = varKey
              .split(/\s*[-–—/|,]\s*/)
              .map((p) => cleanOptionDisplayName(p).trim().toLowerCase())
              .filter(Boolean);

            const hasAnyMatchingOption = keyParts.some((p) => availableOptions.has(p));
            if (!hasAnyMatchingOption) {
              prodWarnings.push(
                `Variant key "${varKey}" does not match any dropdown option declared in customFields.`
              );
            }
          }
        }
      }
    }

    // 7. Price Matrix validation (Process 2)
    if (rawProd.priceMatrix) {
      validatePriceMatrix(rawProd.priceMatrix, prodErrors);
    }

    // 8. Hidden-price CTA & Sign Today URL validation
    if (rawProd.hiddenPriceCta !== undefined && rawProd.hiddenPriceCta !== '') {
      if (!['whatsapp', 'signtoday', 'both'].includes(rawProd.hiddenPriceCta)) {
        prodErrors.push(
          `Invalid hiddenPriceCta "${rawProd.hiddenPriceCta}". Must be "whatsapp", "signtoday", or "both".`
        );
      }
    }
    if (rawProd.signTodayUrl !== undefined && rawProd.signTodayUrl !== null && String(rawProd.signTodayUrl).trim() !== '') {
      if (typeof rawProd.signTodayUrl !== 'string' || !isValidHttpsUrl(rawProd.signTodayUrl)) {
        prodErrors.push(
          `Invalid signTodayUrl "${rawProd.signTodayUrl}". Must be a valid https:// URL.`
        );
      }
    }

    if (prodErrors.length > 0) {
      errors.push({ productIndex: idx, slug, title, errors: prodErrors });
    }
    if (prodWarnings.length > 0) {
      warnings.push({ productIndex: idx, slug, warnings: prodWarnings });
    }
  });

  const validCount = products.length - errors.length;

  return {
    valid: errors.length === 0,
    totalProducts: products.length,
    validCount,
    invalidCount: errors.length,
    errors,
    warnings,
  };
}

/**
 * Validates a list of QuantityTiers for ascending quantities and numeric prices.
 */
function validateTierList(tiers: QuantityTier[], contextName: string, errors: string[]) {
  let prevQty = 0;
  tiers.forEach((tier, tIdx) => {
    const qty = Number(tier.quantity);
    if (isNaN(qty) || qty <= 0) {
      errors.push(`${contextName} tier at index ${tIdx} has invalid quantity (${tier.quantity}).`);
    } else if (qty <= prevQty) {
      errors.push(
        `${contextName} tier quantities must be in strictly ascending order: ${qty} is not greater than ${prevQty}.`
      );
    }
    prevQty = qty;

    if (tIdx === 0 && (tier.price === undefined || isNaN(Number(tier.price)) || Number(tier.price) <= 0)) {
      errors.push(`${contextName} tier 0 must have an explicit base price > 0.`);
    }
  });
}

/**
 * Validates a PriceMatrixConfig structure.
 */
function validatePriceMatrix(matrix: any, errors: string[]) {
  if (!matrix || typeof matrix !== 'object') {
    errors.push('priceMatrix must be an object.');
    return;
  }
  if (!Array.isArray(matrix.columns) || matrix.columns.length === 0) {
    errors.push('priceMatrix must have a non-empty array of "columns".');
  }
  if (!Array.isArray(matrix.quantities) || matrix.quantities.length === 0) {
    errors.push('priceMatrix must have a non-empty array of "quantities".');
  } else {
    let prev = 0;
    for (const q of matrix.quantities) {
      const n = Number(q);
      if (isNaN(n) || n <= 0 || n <= prev) {
        errors.push(`priceMatrix quantities must be strictly ascending positive numbers: ${q} is not > ${prev}.`);
        break;
      }
      prev = n;
    }
  }
  if (!matrix.cells || typeof matrix.cells !== 'object') {
    errors.push('priceMatrix must have a "cells" dictionary mapping cell coordinates to prices.');
  }
}

/**
 * Safely parses tiers if passed as a JSON string or returns the array.
 */
function parseTiers(val: any): QuantityTier[] | null {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return null;
}

function isValidUrlString(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('/') || url.startsWith('http://') || url.startsWith('https://')) {
    return true;
  }
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses raw JSON or CSV text into an array of product objects.
 */
export function parseImportContent(content: string, format?: 'json' | 'csv'): any[] {
  const trimmed = content.trim();
  if (!trimmed) return [];

  const isJson = format === 'json' || (!format && (trimmed.startsWith('[') || trimmed.startsWith('{')));
  if (isJson) {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  }

  // Basic CSV parser
  return parseCsvProducts(trimmed);
}

/**
 * Simple CSV to Product list converter
 */
function parseCsvProducts(csvText: string): any[] {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map((h) => h.trim().replace(/^["']|["']$/g, ''));
  const products: any[] = [];

  for (let i = 1; i < lines.length; i++) {
    const rawCols = lines[i].split(',').map((c) => c.trim().replace(/^["']|["']$/g, ''));
    const item: Record<string, any> = {};

    headers.forEach((h, colIdx) => {
      item[h] = rawCols[colIdx] !== undefined ? rawCols[colIdx] : '';
    });

    if (item.title || item.slug) {
      if (item.price) item.price = Number(item.price) || 0;
      if (item.minQuantity) item.minQuantity = Number(item.minQuantity) || 1;
      if (item.maxQuantity) item.maxQuantity = Number(item.maxQuantity) || 250000;
      if (item.isActive !== undefined) {
        item.isActive = item.isActive === true || item.isActive === 'true' || item.isActive === '1';
      }
      products.push(item);
    }
  }

  return products;
}

export interface TurnaroundAdjustmentRule {
  direction: 'increase' | 'decrease';
  percent: number;
}

export interface BulkTurnaroundRules {
  standard?: TurnaroundAdjustmentRule;
  nextDay?: TurnaroundAdjustmentRule;
  sameDay?: TurnaroundAdjustmentRule;
}

export interface PriceAdjustmentOptions {
  factor: number; // Standard (3-5 Working Days) multiplier
  nextDayFactor?: number; // 1-2 Working Days multiplier (defaults to `factor`)
  sameDayFactor?: number; // Same Day Express multiplier (defaults to `factor`)
  rounding?: 'nearest' | 'ceil';
  minPrice?: number;
  floorPrice?: number;
  scaleOptionAddons?: boolean;
  trackMultiplier?: boolean;
}

export function ruleToFactor(rule?: TurnaroundAdjustmentRule): number {
  if (!rule || !Number.isFinite(rule.percent) || rule.percent <= 0) return 1.0;
  const pct =
    rule.direction === 'decrease'
      ? Math.min(95, Math.max(0.01, rule.percent))
      : Math.max(0.01, rule.percent);
  return rule.direction === 'increase'
    ? 1 + pct / 100
    : Math.max(0.01, 1 - pct / 100);
}

export function resolveBulkAdjustmentFactors(input: {
  adjustmentMode?: 'overall' | 'turnaround';
  direction?: 'increase' | 'decrease';
  percent?: number;
  turnaroundAdjustments?: BulkTurnaroundRules;
}): {
  standardFactor: number;
  nextDayFactor: number;
  sameDayFactor: number;
  hasAnyChange: boolean;
} {
  if (input.adjustmentMode === 'turnaround' && input.turnaroundAdjustments) {
    const standardFactor = ruleToFactor(input.turnaroundAdjustments.standard);
    const nextDayFactor = ruleToFactor(input.turnaroundAdjustments.nextDay);
    const sameDayFactor = ruleToFactor(input.turnaroundAdjustments.sameDay);
    return {
      standardFactor,
      nextDayFactor,
      sameDayFactor,
      hasAnyChange:
        Math.abs(standardFactor - 1) > 1e-6 ||
        Math.abs(nextDayFactor - 1) > 1e-6 ||
        Math.abs(sameDayFactor - 1) > 1e-6,
    };
  }

  const wholeFactor = ruleToFactor({
    direction: input.direction === 'decrease' ? 'decrease' : 'increase',
    percent: Number(input.percent || 0),
  });
  return {
    standardFactor: wholeFactor,
    nextDayFactor: wholeFactor,
    sameDayFactor: wholeFactor,
    hasAnyChange: Math.abs(wholeFactor - 1) > 1e-6,
  };
}

export function computeTurnaroundSummaryPrices(product: Product): {
  standard: number;
  nextDay: number;
  sameDay: number;
} {
  const rawTiers = normalizeQuantityTiers(product.quantityTiers);
  const standard =
    parsePositiveNumber(product.price) ?? parsePositiveNumber(rawTiers[0]?.price) ?? 0;
  const { sameDayPct, nextDayPct } = resolveTurnaroundPercentages(
    product.sameDayIncreasePercent,
    product.nextDayIncreasePercent
  );
  return {
    standard: Number(standard.toFixed(2)),
    nextDay: Number((standard * (1 + nextDayPct / 100)).toFixed(2)),
    sameDay: Number((standard * (1 + sameDayPct / 100)).toFixed(2)),
  };
}

function parsePositiveNumber(raw: unknown): number | undefined {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
      ? parseFloat(raw)
      : NaN;
  return !isNaN(num) && Number.isFinite(num) && num > 0 ? num : undefined;
}

export function normalizeQuantityTiers(raw: unknown): QuantityTier[] {
  if (Array.isArray(raw)) return raw as QuantityTier[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as QuantityTier[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function scaleAmount(
  val: number,
  factor: number,
  rounding: 'nearest' | 'ceil',
  minLimit: number
): number {
  const scaled =
    rounding === 'ceil'
      ? Math.ceil(Number((val * factor).toFixed(4)) * 100) / 100
      : Number((val * factor).toFixed(2));
  return Math.max(minLimit, scaled);
}

/**
 * Scales explicit currency surcharges inside customField option labels
 * (e.g. "130gsm Gloss +£0.05/ea", "Yes +£3", "Matt Lamination (+£12.00)")
 * while leaving GSM, dimensions, and percentage modifiers untouched.
 */
export function scaleOptionCurrencyAddons(
  optionText: string,
  factor: number,
  rounding: 'nearest' | 'ceil' = 'nearest'
): string {
  if (!optionText || factor === 1) return optionText;

  return optionText.replace(
    /([+-]?\s*[£$]\s*)(\d+(?:\.\d+)?)/g,
    (_full, prefix: string, numStr: string) => {
      const parsed = parseFloat(numStr);
      if (isNaN(parsed) || parsed <= 0) {
        return `${prefix}${numStr}`;
      }
      const next = scaleAmount(parsed, factor, rounding, 0.01);
      return `${prefix}${next.toFixed(2)}`;
    }
  );
}

function scaleQuantityTiersList(
  tiers: QuantityTier[],
  scaleFn: (val: number) => number,
  fallbackFirstPrice?: number
): QuantityTier[] {
  return tiers.map((t, idx) => {
    const rawPrice = parsePositiveNumber(t.price);
    if (rawPrice !== undefined) {
      return { ...t, price: scaleFn(rawPrice) };
    }
    if (idx === 0 && fallbackFirstPrice !== undefined && fallbackFirstPrice > 0) {
      return { ...t, price: fallbackFirstPrice };
    }
    return { ...t };
  });
}

function scalePriceMatrix(
  matrix: PriceMatrixConfig,
  scaleFn: (val: number) => number
): PriceMatrixConfig {
  const scaledCells: Record<string, number> = {};
  for (const [coord, cellPrice] of Object.entries(matrix.cells || {})) {
    const parsed = parsePositiveNumber(cellPrice);
    if (parsed !== undefined) {
      scaledCells[coord] = scaleFn(parsed);
    } else if (typeof cellPrice === 'number' && Number.isFinite(cellPrice)) {
      scaledCells[coord] = cellPrice;
    }
  }
  return {
    ...matrix,
    cells: scaledCells,
  };
}

/**
 * Adjusts all price layers on a product consistently:
 * base price ("Starting from"), discountedPrice, quantityTiers, variantQuantityTiers,
 * priceMatrix cells, and customFields currency option add-ons (+£X / +£X/ea).
 */
export function adjustProductPricingData(
  product: Product,
  options: PriceAdjustmentOptions
): Product {
  const factor =
    typeof options.factor === 'number' && Number.isFinite(options.factor) && options.factor > 0
      ? options.factor
      : 1.0;
  const nextDayFactor = parsePositiveNumber(options.nextDayFactor) ?? factor;
  const sameDayFactor = parsePositiveNumber(options.sameDayFactor) ?? factor;
  const rounding = options.rounding || 'nearest';
  const minLimit =
    options.floorPrice !== undefined
      ? options.floorPrice
      : options.minPrice !== undefined
      ? options.minPrice
      : 0.5;

  const shouldScaleStandard =
    Math.abs(factor - 1) > 1e-6 ||
    Boolean(options.trackMultiplier) ||
    options.floorPrice !== undefined;

  const scalePrice = (val: number): number => scaleAmount(val, factor, rounding, minLimit);

  const rawTiers = normalizeQuantityTiers(product.quantityTiers);
  const currentBasePrice =
    parsePositiveNumber(product.price) ?? parsePositiveNumber(rawTiers[0]?.price) ?? 0;
  const newBasePrice = shouldScaleStandard ? scalePrice(currentBasePrice) : currentBasePrice;

  const adjusted: Product = {
    ...product,
    price: newBasePrice,
    updatedAt: Date.now(),
  };

  if (options.trackMultiplier) {
    adjusted.priceMultiplier = factor;
    adjusted.sourcePrice = product.sourcePrice || product.price;
  }

  if (shouldScaleStandard) {
    const currentDiscounted = parsePositiveNumber(product.discountedPrice);
    if (currentDiscounted !== undefined) {
      adjusted.discountedPrice = scalePrice(currentDiscounted);
    }

    if (rawTiers.length > 0) {
      adjusted.quantityTiers = scaleQuantityTiersList(rawTiers, scalePrice, newBasePrice);
    }

    if (product.variantQuantityTiers && typeof product.variantQuantityTiers === 'object') {
      const updatedVariants: Record<string, QuantityTier[]> = {};
      for (const [key, tiers] of Object.entries(product.variantQuantityTiers)) {
        if (Array.isArray(tiers)) {
          updatedVariants[key] = scaleQuantityTiersList(tiers, scalePrice, newBasePrice);
        }
      }
      adjusted.variantQuantityTiers = updatedVariants;
    }

    if (product.priceMatrix && product.priceMatrix.cells) {
      adjusted.priceMatrix = scalePriceMatrix(product.priceMatrix, scalePrice);
    }

    if (options.scaleOptionAddons !== false && Array.isArray(product.customFields)) {
      adjusted.customFields = product.customFields.map((field) => ({
        ...field,
        options: Array.isArray(field.options)
          ? field.options.map((opt) => scaleOptionCurrencyAddons(opt, factor, rounding))
          : [],
        ...(typeof field.defaultValue === 'string' && field.defaultValue
          ? { defaultValue: scaleOptionCurrencyAddons(field.defaultValue, factor, rounding) }
          : {}),
      }));
    }
  }

  // Recompute delivery speed surcharges whenever Same Day / 1-2 Working Day ratios change relative to 3-5 Working Days
  const nextDayModified = Math.abs(nextDayFactor - factor) > 1e-6;
  const sameDayModified = Math.abs(sameDayFactor - factor) > 1e-6;
  if (nextDayModified || sameDayModified) {
    const { sameDayPct: currSameDayPct, nextDayPct: currNextDayPct } =
      resolveTurnaroundPercentages(product.sameDayIncreasePercent, product.nextDayIncreasePercent);

    const currNextDayMult = Math.max(1.0, 1 + currNextDayPct / 100);
    const currSameDayMult = Math.max(currNextDayMult, 1 + currSameDayPct / 100);

    let nextNextDayPct = currNextDayPct;
    if (nextDayModified) {
      const targetNextDayMult = Math.max(1.0, (currNextDayMult * nextDayFactor) / factor);
      nextNextDayPct = Number(((targetNextDayMult - 1) * 100).toFixed(4));
    }

    let nextSameDayPct = currSameDayPct;
    if (sameDayModified) {
      const targetSameDayMult = Math.max(1.0, (currSameDayMult * sameDayFactor) / factor);
      nextSameDayPct = Number(((targetSameDayMult - 1) * 100).toFixed(4));
    }

    if (nextSameDayPct < nextNextDayPct) {
      nextSameDayPct = Number(nextNextDayPct.toFixed(4));
      adjusted.sameDayIncreasePercent = nextSameDayPct;
    }

    if (nextDayModified) {
      adjusted.nextDayIncreasePercent = nextNextDayPct;
    }
    if (sameDayModified) {
      adjusted.sameDayIncreasePercent = nextSameDayPct;
    }
  }

  return adjusted;
}

/**
 * Shared target-scope matcher for bulk pricing rules across client UI and server routes.
 */
export function filterProductsByAdjustmentScope(
  products: Product[],
  scope: 'all' | 'category' | 'product',
  opts?: {
    categoryName?: string;
    productId?: string;
    categories?: CategoryConfig[];
  }
): Product[] {
  if (!Array.isArray(products)) return [];
  if (scope === 'all') return products;

  if (scope === 'product') {
    const targetId = (opts?.productId || '').trim();
    if (!targetId) return [];
    const match = products.find((p) => p.id === targetId || p.slug === targetId);
    return match ? [match] : [];
  }

  const categoryName = (opts?.categoryName || '').trim();
  if (!categoryName) return [];

  const targetLower = categoryName.toLowerCase();
  const targetSlug = slugify(targetLower);
  const targetCat = (opts?.categories || []).find(
    (c) =>
      (c.name || '').toLowerCase().trim() === targetLower ||
      (c.slug || '').toLowerCase().trim() === targetLower ||
      (c.id || '').toLowerCase().trim() === targetLower ||
      slugify(c.name || '') === targetSlug
  );

  return products.filter((p) => {
    const cat = (p.category || '').toLowerCase().trim();
    const sub = (p.subcategory || '').toLowerCase().trim();

    if (cat === targetLower || sub === targetLower) return true;
    if (cat && slugify(cat) === targetSlug) return true;

    if (targetCat) {
      const catName = (targetCat.name || '').toLowerCase().trim();
      const catSlug = (targetCat.slug || '').toLowerCase().trim();
      const catId = (targetCat.id || '').toLowerCase().trim();
      if (cat === catName || cat === catSlug || cat === catId) return true;
      if (cat && (slugify(cat) === slugify(catName) || slugify(cat) === slugify(catSlug))) {
        return true;
      }
    }

    return false;
  });
}

/**
 * Process 6: Pricing rules support.
 * Multiplies all pricing tables (base price, quantityTiers, variantQuantityTiers, priceMatrix, and option add-ons)
 * by a factor (e.g. 1.3 for +30% markup), rounding up to 2 decimal places.
 */
export function repriceProductData(
  product: Product,
  multiplier: number,
  floorPrice?: number
): Product {
  return adjustProductPricingData(product, {
    factor: multiplier,
    rounding: 'ceil',
    floorPrice,
    minPrice: 0,
    scaleOptionAddons: true,
    trackMultiplier: true,
  });
}

/**
 * Process 5: "Generate tables from selected dropdowns"
 * Creates Cartesian product of options across the chosen custom fields.
 * Populates each combination with a copy of baseTiers.
 */
export function generateAllVariantCombinations(
  fields: CustomField[],
  selectedFieldIds?: string[],
  baseTiers: QuantityTier[] = [
    { quantity: 25, price: 45.0 },
    { quantity: 50, percentIncrease: 40 },
    { quantity: 100, percentIncrease: 80 },
    { quantity: 250, percentIncrease: 150 },
    { quantity: 500, percentIncrease: 250 },
  ]
): Record<string, QuantityTier[]> {
  const targetFields = fields.filter((f) =>
    selectedFieldIds && selectedFieldIds.length > 0 ? selectedFieldIds.includes(f.id) : true
  );

  if (targetFields.length === 0) {
    return { default: JSON.parse(JSON.stringify(baseTiers)) };
  }

  // Cartesian product
  let combinations: string[][] = [[]];

  for (const field of targetFields) {
    const nextCombos: string[][] = [];
    const cleanOpts = field.options.map((opt) => cleanOptionDisplayName(opt).trim()).filter(Boolean);

    for (const prefix of combinations) {
      for (const opt of cleanOpts) {
        nextCombos.push([...prefix, opt]);
      }
    }
    combinations = nextCombos;
  }

  const result: Record<string, QuantityTier[]> = {};
  for (const combo of combinations) {
    const key = combo.join(' - ');
    result[key] = JSON.parse(JSON.stringify(baseTiers));
  }

  return result;
}

/**
 * Export a PriceMatrixConfig to CSV format
 */
export function exportPriceMatrixToCSV(matrix: PriceMatrixConfig): string {
  const header = ['Quantity', ...matrix.columns].join(',');
  const rows = matrix.quantities.map((qty) => {
    const cellVals = matrix.columns.map((col) => {
      const key = `${qty}__${col}`;
      return matrix.cells[key] !== undefined ? matrix.cells[key].toFixed(2) : '';
    });
    return [qty, ...cellVals].join(',');
  });
  return [header, ...rows].join('\n');
}

/**
 * Import a PriceMatrixConfig from CSV text
 */
export function importPriceMatrixFromCSV(
  csvText: string,
  primaryFieldId: string,
  secondaryFieldId?: string
): PriceMatrixConfig {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('CSV must have a header row and at least one quantity row.');
  }

  const headerCols = lines[0].split(',').map((c) => c.trim().replace(/^["']|["']$/g, ''));
  const columns = headerCols.slice(1);
  const quantities: number[] = [];
  const cells: Record<string, number> = {};

  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',').map((c) => c.trim().replace(/^["']|["']$/g, ''));
    const qty = parseInt(parts[0], 10);
    if (!isNaN(qty) && qty > 0) {
      quantities.push(qty);
      columns.forEach((col, cIdx) => {
        const valStr = parts[cIdx + 1];
        if (valStr !== undefined && valStr !== '') {
          const price = parseFloat(valStr);
          if (!isNaN(price)) {
            cells[`${qty}__${col}`] = price;
          }
        }
      });
    }
  }

  // Sort quantities ascending
  quantities.sort((a, b) => a - b);

  return {
    primaryFieldId,
    secondaryFieldId,
    columns,
    quantities,
    cells,
  };
}
