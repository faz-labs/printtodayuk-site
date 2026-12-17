'use client';

import React, { useState, useMemo } from 'react';
import { Product, ProductInput, CategoryConfig, QuantityTier } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { ProductForm } from './ProductForm';
import { ImageWithFallback } from '@/components/storefront/ImageWithFallback';
import { formatCurrency, calculateDiscount, slugify } from '@/lib/utils';
import { resolveHiddenPriceCta } from '@/lib/signToday';
import {
  invalidateProductsCache,
  bulkUpdateProductStatus,
  getProductById,
  getLocalProducts,
  saveLocalProducts,
} from '@/lib/db';
import { getAdminAuthHeaders } from '@/lib/auth-context';
import {
  BulkTurnaroundRules,
  TurnaroundAdjustmentRule,
  adjustProductPricingData,
  computeTurnaroundSummaryPrices,
  filterProductsByAdjustmentScope,
  normalizeQuantityTiers,
  resolveBulkAdjustmentFactors,
} from '@/lib/productImportEngine';
import { ProductImportModal } from './ProductImportModal';
import { ProductRepriceModal } from './ProductRepriceModal';
import {
  Plus,
  MagnifyingGlass,
  PencilSimple,
  Trash,
  ArrowSquareOut,
  Lightning,
  Sparkle,
  ArrowClockwise,
  CheckCircle,
  WarningCircle,
  Percent,
  TrendUp,
  TrendDown,
  Copy,
  Eye,
  EyeSlash,
  WhatsappLogo,
  UploadSimple,
  CurrencyGbp,
  ListPlus,
} from '@phosphor-icons/react';
import Link from 'next/link';

interface ProductManagerProps {
  products: Product[];
  categories: CategoryConfig[];
  selectedCategory?: string;
  onSelectCategory?: (cat: string) => void;
  isAddModalOpen?: boolean;
  onOpenAddModal?: () => void;
  onCloseAddModal?: () => void;
  onCreateProduct: (input: ProductInput) => Promise<Product | void>;
  onUpdateProduct: (id: string, input: Partial<Product> | ProductInput) => Promise<Product | void>;
  onDeleteProduct: (id: string) => Promise<void>;
  onRefreshData?: () => Promise<void>;
}

export function ProductManager({
  products,
  categories,
  selectedCategory,
  onSelectCategory,
  isAddModalOpen: controlledAddModalOpen,
  onOpenAddModal,
  onCloseAddModal,
  onCreateProduct,
  onUpdateProduct,
  onDeleteProduct,
  onRefreshData,
}: ProductManagerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState<string>(selectedCategory || 'All');
  const [internalFormOpen, setInternalFormOpen] = useState(false);

  const isFormOpen = controlledAddModalOpen !== undefined ? controlledAddModalOpen : internalFormOpen;
  const setIsFormOpen = (open: boolean) => {
    setInternalFormOpen(open);
    if (!open && onCloseAddModal) onCloseAddModal();
    if (open && onOpenAddModal) onOpenAddModal();
  };

  React.useEffect(() => {
    if (selectedCategory !== undefined) {
      setFilterCategory(selectedCategory);
    }
  }, [selectedCategory]);

  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Bulk Price Adjustment state
  const [isBulkPriceModalOpen, setIsBulkPriceModalOpen] = useState(false);
  const [bulkScope, setBulkScope] = useState<'all' | 'category' | 'product'>('all');
  const [bulkCategory, setBulkCategory] = useState<string>(categories?.[0]?.name || 'Printing');
  const [bulkProductId, setBulkProductId] = useState<string>('');
  const [adjustmentMode, setAdjustmentMode] = useState<'overall' | 'turnaround'>('overall');
  const [bulkDirection, setBulkDirection] = useState<'increase' | 'decrease'>('increase');
  const [bulkPercent, setBulkPercent] = useState<string>('10');
  const [turnaroundInputs, setTurnaroundInputs] = useState<{
    sameDay: { direction: 'increase' | 'decrease'; percent: string };
    nextDay: { direction: 'increase' | 'decrease'; percent: string };
    standard: { direction: 'increase' | 'decrease'; percent: string };
  }>({
    sameDay: { direction: 'increase', percent: '0' },
    nextDay: { direction: 'increase', percent: '0' },
    standard: { direction: 'increase', percent: '0' },
  });
  const [scaleOptionAddons, setScaleOptionAddons] = useState<boolean>(true);
  const [isApplyingBulk, setIsApplyingBulk] = useState(false);
  const [bulkModalError, setBulkModalError] = useState<string | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ completed: number; total: number } | null>(null);

  React.useEffect(() => {
    setBulkModalError(null);
  }, [
    isBulkPriceModalOpen,
    bulkScope,
    bulkCategory,
    bulkProductId,
    adjustmentMode,
    bulkDirection,
    bulkPercent,
    turnaroundInputs,
    scaleOptionAddons,
  ]);

  const fetchWithFreshAuth = async (url: string, init: RequestInit): Promise<Response> => {
    let headers = await getAdminAuthHeaders(false);
    if (!headers.Authorization) {
      headers = await getAdminAuthHeaders(true);
    }
    if (!headers.Authorization) {
      throw new Error(
        'No active admin auth token found in this browser session. Please sign out and log back in at /cms/login.'
      );
    }

    let res = await fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        ...headers,
      },
    });
    if (res.status === 401) {
      const refreshed = await getAdminAuthHeaders(true);
      if (Object.keys(refreshed).length > 0) {
        res = await fetch(url, {
          ...init,
          headers: {
            ...(init.headers || {}),
            ...refreshed,
          },
        });
      }
    }
    return res;
  };

  // Process 1 & Process 6 & Process 5 Modal & Selection States
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [repriceProduct, setRepriceProduct] = useState<Product | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [isBulkStatusUpdating, setIsBulkStatusUpdating] = useState(false);

  React.useEffect(() => {
    if (categories?.length && !bulkCategory) {
      setBulkCategory(categories[0].name);
    }
  }, [categories, bulkCategory]);

  React.useEffect(() => {
    if (products?.length && (!bulkProductId || !products.some((p) => (p.id || p.slug) === bulkProductId))) {
      setBulkProductId(products[0].id || products[0].slug || '');
    }
  }, [products, bulkProductId]);

  const targetBulkProducts = useMemo(() => {
    return filterProductsByAdjustmentScope(products, bulkScope, {
      categoryName: bulkCategory,
      productId: bulkProductId,
      categories,
    });
  }, [products, bulkScope, bulkCategory, bulkProductId, categories]);

  const parsedPercent = Math.max(0, parseFloat(bulkPercent) || 0);
  const effectivePct = bulkDirection === 'decrease' ? Math.min(95, parsedPercent) : parsedPercent;

  const parsedTurnaroundRules = useMemo<BulkTurnaroundRules>(() => {
    const parseRule = (cfg: { direction: 'increase' | 'decrease'; percent: string }): TurnaroundAdjustmentRule | undefined => {
      const pct = Math.max(0, parseFloat(cfg.percent) || 0);
      if (pct <= 0) return undefined;
      return {
        direction: cfg.direction,
        percent: cfg.direction === 'decrease' ? Math.min(95, pct) : pct,
      };
    };
    return {
      sameDay: parseRule(turnaroundInputs.sameDay),
      nextDay: parseRule(turnaroundInputs.nextDay),
      standard: parseRule(turnaroundInputs.standard),
    };
  }, [turnaroundInputs]);

  const {
    standardFactor,
    nextDayFactor,
    sameDayFactor,
    hasAnyChange,
  } = useMemo(
    () =>
      resolveBulkAdjustmentFactors({
        adjustmentMode,
        direction: bulkDirection,
        percent: effectivePct,
        turnaroundAdjustments: parsedTurnaroundRules,
      }),
    [adjustmentMode, bulkDirection, effectivePct, parsedTurnaroundRules]
  );

  const isStandardChanging = Math.abs(standardFactor - 1) > 1e-6;

  const bulkSummaryDescriptor = useMemo(() => {
    if (adjustmentMode === 'turnaround') {
      const parts: string[] = [];
      if (parsedTurnaroundRules.sameDay) {
        parts.push(
          `Same Day ${parsedTurnaroundRules.sameDay.direction === 'increase' ? '+' : '-'}${parsedTurnaroundRules.sameDay.percent}%`
        );
      }
      if (parsedTurnaroundRules.nextDay) {
        parts.push(
          `1–2 Days ${parsedTurnaroundRules.nextDay.direction === 'increase' ? '+' : '-'}${parsedTurnaroundRules.nextDay.percent}%`
        );
      }
      if (parsedTurnaroundRules.standard) {
        parts.push(
          `3–5 Days ${parsedTurnaroundRules.standard.direction === 'increase' ? '+' : '-'}${parsedTurnaroundRules.standard.percent}%`
        );
      }
      return parts.join(', ') || 'No changes';
    }
    return `${bulkDirection === 'increase' ? '+' : '-'}${effectivePct}%`;
  }, [adjustmentMode, parsedTurnaroundRules, bulkDirection, effectivePct]);

  const bulkPreviewItems = useMemo(() => {
    return targetBulkProducts.map((p) => {
      const tiersList = normalizeQuantityTiers(p.quantityTiers);
      const oldPrice = p.price || tiersList[0]?.price || 0;
      const oldDiscounted =
        p.discountedPrice && p.discountedPrice > 0 ? p.discountedPrice : undefined;

      const beforeSpeeds = computeTurnaroundSummaryPrices(p);
      const adjusted = adjustProductPricingData(p, {
        factor: standardFactor,
        nextDayFactor,
        sameDayFactor,
        rounding: 'nearest',
        minPrice: 0.5,
        scaleOptionAddons,
        trackMultiplier: false,
      });
      const afterSpeeds = computeTurnaroundSummaryPrices(adjusted);

      const priceDiff = Number((adjusted.price - oldPrice).toFixed(2));
      const optionAddonChanges = isStandardChanging
        ? (p.customFields || []).reduce((acc, field, fi) => {
            const nextOpts = adjusted.customFields?.[fi]?.options || [];
            return (
              acc +
              (field.options || []).filter((opt, oi) => nextOpts[oi] && nextOpts[oi] !== opt).length
            );
          }, 0)
        : 0;

      const sameDayFloored =
        sameDayFactor < 1 && beforeSpeeds.sameDay * sameDayFactor + 0.05 < afterSpeeds.sameDay;
      const nextDayFloored =
        nextDayFactor < 1 && beforeSpeeds.nextDay * nextDayFactor + 0.05 < afterSpeeds.nextDay;

      return {
        product: p,
        oldPrice,
        newPrice: adjusted.price,
        priceDiff,
        oldDiscounted,
        newDiscounted: oldDiscounted !== undefined ? adjusted.discountedPrice : undefined,
        beforeSpeeds,
        afterSpeeds,
        sameDayFloored,
        nextDayFloored,
        hasExternalPricing: Boolean(p.pricingDataExternal),
        optionAddonChanges,
      };
    });
  }, [targetBulkProducts, standardFactor, nextDayFactor, sameDayFactor, scaleOptionAddons, isStandardChanging]);

  const handleApplyBulkPrices = async () => {
    setBulkModalError(null);
    if (!hasAnyChange) {
      const msg = 'Please enter a percentage greater than 0.';
      setBulkModalError(msg);
      showNotification('error', msg);
      return;
    }
    if (bulkPreviewItems.length === 0) {
      const msg = 'No products found in the selected scope.';
      setBulkModalError(msg);
      showNotification('error', msg);
      return;
    }

    const scopeText =
      bulkScope === 'all'
        ? 'ALL products'
        : bulkScope === 'product'
        ? `product "${bulkPreviewItems[0]?.product.title || 'Selected'}"`
        : `category "${bulkCategory}"`;
    const confirmPrompt = `Apply bulk price adjustment (${bulkSummaryDescriptor}) for ${bulkPreviewItems.length} product(s) in ${scopeText}?`;
    if (!window.confirm(confirmPrompt)) return;

    setIsApplyingBulk(true);
    const totalTargets = bulkPreviewItems.length;
    setBulkProgress({ completed: 0, total: totalTargets });

    let successCount = 0;
    let failedCount = 0;
    let variantTablesUpdated = 0;
    let matrixCellsUpdated = 0;
    let optionAddonsUpdated = 0;
    const allUpdatedSummaries: Product[] = [];
    let useClientFallback = false;

    const clearLocalPricingCache = () => {
      if (typeof window === 'undefined') return;
      try {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('print_today_pricing_')) {
            localStorage.removeItem(key);
          }
        }
      } catch {}
    };

    try {
      const CHUNK_SIZE = 15;
      for (let idx = 0; idx < totalTargets; idx += CHUNK_SIZE) {
        const chunkItems = bulkPreviewItems.slice(idx, idx + CHUNK_SIZE);
        const chunkIds = chunkItems
          .map((item) => item.product.id || item.product.slug)
          .filter((id): id is string => Boolean(id));
        const isLastChunk = idx + CHUNK_SIZE >= totalTargets;

        if (!useClientFallback) {
          const requestPayload = JSON.stringify({
            scope: bulkScope,
            adjustmentMode,
            ...(adjustmentMode === 'turnaround'
              ? { turnaroundAdjustments: parsedTurnaroundRules }
              : { direction: bulkDirection, percent: effectivePct }),
            categoryName: bulkCategory,
            productId: bulkProductId,
            productIds: chunkIds,
            skipRevalidate: !isLastChunk,
            priorUpdatedCount: successCount,
            categories,
            scaleOptionAddons,
          });

          const apiRes = await fetchWithFreshAuth('/api/admin/products/bulk-price', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: requestPayload,
          });

          if (apiRes.status === 503) {
            useClientFallback = true;
          } else {
            const apiData = await apiRes.json().catch(() => ({}));
            if (!apiRes.ok) {
              throw new Error(apiData?.error || `Bulk price adjustment failed (HTTP ${apiRes.status}).`);
            }

            successCount += Number(apiData.updatedCount || 0);
            failedCount += Number(apiData.failedCount || 0);
            const resultItems = Array.isArray(apiData.items) ? apiData.items : [];
            for (const r of resultItems) {
              variantTablesUpdated += Number(r.variantTablesUpdated || 0);
              matrixCellsUpdated += Number(r.matrixCellsUpdated || 0);
              optionAddonsUpdated += Number(r.optionAddonsUpdated || 0);
            }
            if (Array.isArray(apiData.updatedSummaries)) {
              allUpdatedSummaries.push(...(apiData.updatedSummaries as Product[]));
            }

            setBulkProgress({
              completed: Math.min(totalTargets, idx + chunkItems.length),
              total: totalTargets,
            });
            continue;
          }
        }

        // Local dev fallback when Admin SDK credentials return 503
        const batchSize = 5;
        for (let i = 0; i < chunkItems.length; i += batchSize) {
          const batch = chunkItems.slice(i, i + batchSize);
          await Promise.all(
            batch.map(async (item) => {
              const targetId = item.product.id || item.product.slug;
              if (!targetId) return;
              try {
                const fullProduct = isStandardChanging
                  ? (await getProductById(targetId)) || item.product
                  : item.product;
                const adjusted = adjustProductPricingData(fullProduct, {
                  factor: standardFactor,
                  nextDayFactor,
                  sameDayFactor,
                  rounding: 'nearest',
                  minPrice: 0.5,
                  scaleOptionAddons,
                  trackMultiplier: false,
                });

                const updates: Partial<Product> = {
                  ...(adjusted.sameDayIncreasePercent !== undefined
                    ? { sameDayIncreasePercent: adjusted.sameDayIncreasePercent }
                    : {}),
                  ...(adjusted.nextDayIncreasePercent !== undefined
                    ? { nextDayIncreasePercent: adjusted.nextDayIncreasePercent }
                    : {}),
                };

                if (isStandardChanging) {
                  updates.price = adjusted.price;
                  if (adjusted.discountedPrice !== undefined) {
                    updates.discountedPrice = adjusted.discountedPrice;
                  }
                  if (adjusted.quantityTiers) updates.quantityTiers = adjusted.quantityTiers;
                  if (adjusted.variantQuantityTiers) {
                    updates.variantQuantityTiers = adjusted.variantQuantityTiers;
                  }
                  if (adjusted.priceMatrix) updates.priceMatrix = adjusted.priceMatrix;
                  if (adjusted.customFields) updates.customFields = adjusted.customFields;
                  if (fullProduct.pricingDataExternal) updates.pricingDataExternal = true;
                }

                await onUpdateProduct(targetId, updates);
                successCount++;
                if (isStandardChanging && adjusted.variantQuantityTiers) {
                  variantTablesUpdated += Object.keys(adjusted.variantQuantityTiers).length;
                }
                if (isStandardChanging && adjusted.priceMatrix?.cells) {
                  matrixCellsUpdated += Object.keys(adjusted.priceMatrix.cells).length;
                }
              } catch (err) {
                console.error(`Failed to update ${item.product.title}:`, err);
                failedCount++;
              }
            })
          );
        }

        setBulkProgress({
          completed: Math.min(totalTargets, idx + chunkItems.length),
          total: totalTargets,
        });
      }

      if (allUpdatedSummaries.length > 0) {
        const existingLocal = getLocalProducts();
        const summaryMap = new Map<string, Product>();
        for (const s of allUpdatedSummaries) {
          if (s.id) summaryMap.set(s.id, s);
          if (s.slug) summaryMap.set(s.slug, s);
        }
        const mergedLocal = (existingLocal.length > 0 ? existingLocal : products).map((p) => {
          const updated = (p.id && summaryMap.get(p.id)) || (p.slug && summaryMap.get(p.slug));
          return updated ? { ...p, ...updated } : p;
        });
        saveLocalProducts(mergedLocal);
      }

      clearLocalPricingCache();
      invalidateProductsCache();
      if (onRefreshData) {
        try {
          await onRefreshData();
        } catch (e) {
          console.warn('Failed to refresh data after bulk update:', e);
        }
      }

      if (failedCount === 0 && successCount > 0) {
        const detailParts: string[] = [];
        if (variantTablesUpdated > 0) detailParts.push(`${variantTablesUpdated} variant tables`);
        if (matrixCellsUpdated > 0) detailParts.push(`${matrixCellsUpdated} matrix cells`);
        if (optionAddonsUpdated > 0) detailParts.push(`${optionAddonsUpdated} option surcharges`);
        const detailSuffix =
          detailParts.length > 0
            ? ` (including ${detailParts.join(', ')})`
            : '';

        showNotification(
          'success',
          `Applied ${bulkSummaryDescriptor} across ${successCount} product(s)${detailSuffix}.`
        );
        setBulkModalError(null);
        setIsBulkPriceModalOpen(false);
      } else if (failedCount === 0 && successCount === 0) {
        const msg = 'No products were updated on the server. Please verify the selected scope and refresh.';
        setBulkModalError(msg);
        showNotification('error', msg);
      } else {
        const msg = `Updated ${successCount} products, but ${failedCount} products failed.`;
        setBulkModalError(msg);
        showNotification('error', msg);
      }
    } catch (err: any) {
      if (successCount > 0) {
        clearLocalPricingCache();
        invalidateProductsCache();
        if (onRefreshData) {
          try {
            await onRefreshData();
          } catch {}
        }
      }
      const errMsg =
        successCount > 0
          ? `Updated ${successCount} of ${totalTargets} product(s), then stopped: ${err?.message || 'Bulk adjustment failed.'}`
          : err?.message || 'Bulk adjustment failed.';
      setBulkModalError(errMsg);
      showNotification('error', errMsg);
    } finally {
      setIsApplyingBulk(false);
      setBulkProgress(null);
    }
  };

  const showNotification = (type: 'success' | 'error', message: string) => {
    setNotice({ type, message });
    setTimeout(() => setNotice(null), 4000);
  };

  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      if (!product) return false;
      const title = product.title || '';
      const cat = product.category || '';
      const subcat = product.subcategory || '';
      const q = searchQuery.toLowerCase().trim();

      const matchSearch =
        !q ||
        title.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        subcat.toLowerCase().includes(q);

      const matchCategory =
        filterCategory === 'All'
          ? true
          : cat.toLowerCase() === filterCategory.toLowerCase() ||
            subcat.toLowerCase() === filterCategory.toLowerCase();

      return matchSearch && matchCategory;
    });
  }, [products, searchQuery, filterCategory]);

  const handleOpenCreate = () => {
    setEditingProduct(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = async (product: Product) => {
    setEditingProduct(product);
    setIsFormOpen(true);
    if (product.pricingDataExternal || !product.priceMatrix) {
      try {
        const full = await getProductById(product.id || product.slug);
        if (full) {
          setEditingProduct(full);
        }
      } catch (err) {
        console.warn('Could not hydrate pricing data for edit:', err);
      }
    }
  };

  const handleFormSubmit = async (data: ProductInput, id?: string) => {
    try {
      if (id) {
        await onUpdateProduct(id, data);
        showNotification('success', `Product "${data.title}" updated successfully.`);
        setEditingProduct((prev) => (prev ? ({ ...prev, ...data, id } as Product) : null));
      } else {
        const created = await onCreateProduct(data);
        showNotification('success', `Product "${data.title}" created successfully.`);
        if (created && typeof created === 'object' && 'id' in created) {
          setEditingProduct(created as Product);
        }
      }
      // Note: Modal intentionally remains open per user request so the merchant
      // can immediately continue re-editing. Closing only happens when the user
      // explicitly clicks Close/Cancel and confirms via the confirmation popup.
    } catch (err: any) {
      showNotification('error', err.message || 'Failed to save product.');
      throw err;
    }
  };

  const handleDelete = async (product: Product) => {
    const targetId = product.id || product.slug;
    if (!targetId) return;

    if (window.confirm(`Are you sure you want to delete "${product.title}"?`)) {
      setDeletingId(targetId);
      try {
        await onDeleteProduct(targetId);
        showNotification('success', `Deleted "${product.title}".`);
      } catch (err: any) {
        showNotification('error', err.message || 'Failed to delete product.');
      } finally {
        setDeletingId(null);
      }
    }
  };

  const handleDuplicateProduct = async (sourceProduct: Product) => {
    try {
      const copyTitle = `${sourceProduct.title} (Copy)`;
      const copySlug = `${slugify(sourceProduct.title)}-copy-${Date.now().toString(36)}`;

      const newProductInput: ProductInput = {
        title: copyTitle,
        slug: copySlug,
        description: sourceProduct.description || '',
        imageUrl: sourceProduct.imageUrl || '',
        images: sourceProduct.images ? [...sourceProduct.images] : (sourceProduct.imageUrl ? [sourceProduct.imageUrl] : []),
        price: sourceProduct.price,
        discountedPrice: sourceProduct.discountedPrice,
        category: sourceProduct.category,
        subcategory: sourceProduct.subcategory,
        isSameDayAvailable: sourceProduct.isSameDayAvailable,
        minQuantity: sourceProduct.minQuantity,
        maxQuantity: sourceProduct.maxQuantity,
        maxSameDayQuantity: sourceProduct.maxSameDayQuantity,
        maxNextDayQuantity: sourceProduct.maxNextDayQuantity,
        sameDayIncreasePercent: sourceProduct.sameDayIncreasePercent,
        nextDayIncreasePercent: sourceProduct.nextDayIncreasePercent,
        quantityTiers: sourceProduct.quantityTiers ? JSON.parse(JSON.stringify(sourceProduct.quantityTiers)) : undefined,
        variantQuantityTiers: sourceProduct.variantQuantityTiers ? JSON.parse(JSON.stringify(sourceProduct.variantQuantityTiers)) : undefined,
        customFields: sourceProduct.customFields ? JSON.parse(JSON.stringify(sourceProduct.customFields)) : undefined,
        features: sourceProduct.features ? [...sourceProduct.features] : undefined,
        isActive: sourceProduct.isActive !== false,
        hidePriceTable: Boolean(sourceProduct.hidePriceTable),
        hiddenPriceCta: sourceProduct.hiddenPriceCta,
        signTodayUrl: sourceProduct.signTodayUrl,
        showInMoreProducts: Boolean(sourceProduct.showInMoreProducts),
      };

      const created = await onCreateProduct(newProductInput);
      showNotification('success', `⚡ Duplicated "${sourceProduct.title}" as "${copyTitle}"!`);
      if (created) {
        handleOpenEdit(created);
      }
    } catch (err: any) {
      console.error('Failed to duplicate product:', err);
      showNotification('error', `Failed to duplicate product: ${err.message || 'Unknown error'}`);
    }
  };

  const handleToggleHidePriceTable = async (product: Product) => {
    const targetId = product.id || product.slug;
    if (!targetId) return;
    const current = Boolean(product.hidePriceTable);
    const newHide = !current;
    const activeCta = resolveHiddenPriceCta(product.hiddenPriceCta);
    const modeLabel =
      activeCta === 'signtoday'
        ? 'Sign Today'
        : activeCta === 'both'
        ? 'WhatsApp + Sign Today'
        : 'WhatsApp Instant Quote';
    try {
      await onUpdateProduct(targetId, { hidePriceTable: newHide });
      showNotification(
        'success',
        newHide
          ? `"${product.title}" price table hidden. Storefront now shows ${modeLabel}!`
          : `"${product.title}" price table restored to storefront.`
      );
    } catch (err: any) {
      console.error('Failed to toggle price table:', err);
      showNotification('error', `Failed to update price table status: ${err.message || 'Unknown error'}`);
    }
  };

  const handleToggleActive = async (product: Product) => {
    const targetId = product.id || product.slug;
    if (!targetId) return;
    const currentActive = product.isActive !== false;
    const newActive = !currentActive;

    try {
      await onUpdateProduct(targetId, { isActive: newActive });
      showNotification(
        'success',
        `Product "${product.title}" is now ${newActive ? 'Live on Storefront' : 'Hidden from Storefront'}.`
      );
    } catch (err: any) {
      console.error('Failed to toggle product status:', err);
      showNotification('error', `Failed to update status: ${err.message || 'Unknown error'}`);
    }
  };

  const handleToggleShowInMoreProducts = async (product: Product) => {
    const targetId = product.id || product.slug;
    if (!targetId) return;
    const newShow = !Boolean(product.showInMoreProducts);

    try {
      await onUpdateProduct(targetId, { showInMoreProducts: newShow });
      showNotification(
        'success',
        newShow
          ? `"${product.title}" added alphabetically to storefront More Products dropdown.`
          : `"${product.title}" removed from storefront More Products dropdown.`
      );
    } catch (err: any) {
      console.error('Failed to toggle More Products visibility:', err);
      showNotification('error', `Failed to update More Products setting: ${err.message || 'Unknown error'}`);
    }
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedProductIds(filteredProducts.map((p) => p.id || p.slug).filter(Boolean));
    } else {
      setSelectedProductIds([]);
    }
  };

  const handleToggleSelectOne = (id: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const isAllSelected =
    filteredProducts.length > 0 &&
    filteredProducts.every((p) => selectedProductIds.includes(p.id || p.slug));

  const handleBulkToggleActive = async (isActive: boolean) => {
    if (selectedProductIds.length === 0) return;
    const actionLabel = isActive ? 'publish (make live)' : 'hide';
    if (!window.confirm(`Are you sure you want to ${actionLabel} ${selectedProductIds.length} selected product(s)?`)) {
      return;
    }

    setIsBulkStatusUpdating(true);
    try {
      const res = await bulkUpdateProductStatus(selectedProductIds, isActive);
      showNotification(
        'success',
        `Successfully updated ${res.updatedCount} products to ${isActive ? 'Live' : 'Hidden'}.`
      );
      setSelectedProductIds([]);
      if (onRefreshData) {
        await onRefreshData();
      }
    } catch (err: any) {
      showNotification('error', `Failed to update products: ${err.message}`);
    } finally {
      setIsBulkStatusUpdating(false);
    }
  };

  const handleSaveRepricedProduct = async (repriced: Product) => {
    const targetId = repriced.slug || repriced.id;
    if (!targetId) return;
    try {
      const apiRes = await fetchWithFreshAuth(`/api/admin/products/${encodeURIComponent(targetId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(repriced),
      });

      if (apiRes.ok) {
        if (typeof window !== 'undefined') {
          try {
            localStorage.removeItem(`print_today_pricing_${repriced.id || ''}`);
            localStorage.removeItem(`print_today_pricing_${repriced.slug || ''}`);
          } catch {}
        }
      } else if (apiRes.status === 503 || apiRes.status === 404) {
        await onUpdateProduct(repriced.id || targetId, repriced);
      } else {
        const errData = await apiRes.json().catch(() => ({}));
        throw new Error(errData?.error || `Reprice failed (HTTP ${apiRes.status})`);
      }

      invalidateProductsCache();
      showNotification(
        'success',
        `Product "${repriced.title}" repriced successfully (base, variants, and matrix)!`
      );
      setRepriceProduct(null);
      if (onRefreshData) {
        await onRefreshData();
      }
    } catch (err: any) {
      showNotification('error', `Failed to reprice product: ${err.message}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Status Notice Toast */}
      {notice && (
        <div
          className={`p-4 rounded-2xl text-xs font-bold flex items-center justify-between shadow-md transition-all ${
            notice.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'success' ? (
              <CheckCircle weight="fill" className="h-4 w-4 text-emerald-600" />
            ) : (
              <WarningCircle weight="fill" className="h-4 w-4 text-rose-600" />
            )}
            <span>{notice.message}</span>
          </div>
          <button
            onClick={() => setNotice(null)}
            className="text-slate-400 hover:text-slate-700 ml-4 font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* Controls Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex flex-1 items-center gap-3">
          {/* Search */}
          <div className="relative flex-1 max-w-md">
            <MagnifyingGlass weight="bold" className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search products by title or category..."
              className="w-full h-10 pl-10 pr-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-hidden focus:bg-white focus:border-[#012169]"
            />
          </div>

          {/* Dynamic Category Filter Dropdown */}
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 px-3 py-1.5 focus:outline-hidden cursor-pointer rounded-lg hover:bg-white"
            >
              <option value="All">All Categories ({products.length})</option>
              {(categories || []).filter((c) => c && c.name).map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Action CTAs */}
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="md"
            data-testid="import-products-btn"
            onClick={() => setIsImportModalOpen(true)}
            className="flex items-center gap-1.5 border-emerald-300 text-emerald-800 hover:text-emerald-950 hover:border-emerald-500 hover:bg-emerald-50/60 font-bold"
          >
            <UploadSimple weight="bold" className="h-4 w-4 text-emerald-600" />
            <span>Import Products</span>
          </Button>

          <Button
            variant="outline"
            size="md"
            onClick={() => {
              setBulkModalError(null);
              setBulkProgress(null);
              setIsBulkPriceModalOpen(true);
            }}
            className="flex items-center gap-1.5 border-slate-300 text-slate-700 hover:text-[#012169] hover:border-[#012169] hover:bg-blue-50/50"
          >
            <Percent weight="bold" className="h-4 w-4 text-[#012169]" />
            <span>Adjust Prices (%)</span>
          </Button>

          <Button variant="uk-blue" size="md" onClick={handleOpenCreate}>
            <Plus weight="bold" className="h-4 w-4" />
            <span>Add Product</span>
          </Button>
        </div>
      </div>

      {/* Product List Table / Grid */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <div className="text-xs font-bold text-slate-700">
            Total Products: <span className="text-[#012169]">{filteredProducts.length}</span>
          </div>

          {onRefreshData && (
            <button
              onClick={() => onRefreshData()}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-[#012169] font-semibold transition-colors cursor-pointer"
              title="Refresh product list"
            >
              <ArrowClockwise weight="bold" className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
          )}
        </div>

        {/* Bulk Selection Bar (Process 5) */}
        {selectedProductIds.length > 0 && (
          <div className="p-3 bg-indigo-50 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-3 px-4">
            <div className="flex items-center gap-2 text-xs font-bold text-indigo-900">
              <span className="px-2 py-0.5 rounded-full bg-indigo-200 text-indigo-800">
                {selectedProductIds.length} selected
              </span>
              <span>Bulk Status Actions:</span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={isBulkStatusUpdating}
                onClick={() => handleBulkToggleActive(true)}
                className="bg-white text-emerald-700 border-emerald-300 hover:bg-emerald-50 text-xs font-bold"
              >
                <Eye weight="bold" className="h-3.5 w-3.5 mr-1 text-emerald-600" />
                <span>Publish Selected (Live)</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={isBulkStatusUpdating}
                onClick={() => handleBulkToggleActive(false)}
                className="bg-white text-slate-700 border-slate-300 hover:bg-slate-100 text-xs font-bold"
              >
                <EyeSlash weight="bold" className="h-3.5 w-3.5 mr-1 text-slate-500" />
                <span>Hide Selected (Hidden)</span>
              </Button>
              <button
                type="button"
                onClick={() => setSelectedProductIds([])}
                className="text-xs text-indigo-700 hover:text-indigo-900 underline font-semibold ml-2 cursor-pointer"
              >
                Clear Selection
              </button>
            </div>
          </div>
        )}

        {filteredProducts.length === 0 ? (
          <div className="p-12 text-center">
            <Sparkle weight="fill" className="h-10 w-10 text-slate-300 mx-auto mb-3" />
            <h4 className="text-sm font-bold text-slate-900">No products found</h4>
            <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
              Your catalog is currently empty or no items match your search. Add a new product above to publish items to your storefront.
            </p>
            <div className="mt-4 flex justify-center gap-3">
              <Button variant="uk-blue" size="sm" onClick={handleOpenCreate}>
                <Plus weight="bold" className="h-3.5 w-3.5 mr-1" />
                <span>Create First Product</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-3.5 px-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      onChange={(e) => handleSelectAll(e.target.checked)}
                      className="rounded border-slate-300 text-[#012169] focus:ring-[#012169] cursor-pointer"
                      title="Select all"
                    />
                  </th>
                  <th className="py-3.5 px-4">Product</th>
                  <th className="py-3.5 px-4">Category</th>
                  <th className="py-3.5 px-4">Price</th>
                  <th className="py-3.5 px-4 text-center">Storefront</th>
                  <th className="py-3.5 px-4 text-center">More Menu</th>
                  <th className="py-3.5 px-4">Same-Day</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredProducts.map((product, index) => {
                  const discount = calculateDiscount(product.price, product.discountedPrice);
                  const activePrice = product.discountedPrice || product.price;
                  const itemKey = product.id ? `p-${product.id}` : `p-${product.slug}-${index}`;

                  return (
                    <tr key={itemKey} className="hover:bg-slate-50/80 transition-colors">
                      {/* Selection Checkbox */}
                      <td className="py-3.5 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={selectedProductIds.includes(product.id || product.slug)}
                          onChange={() => handleToggleSelectOne(product.id || product.slug)}
                          className="rounded border-slate-300 text-[#012169] focus:ring-[#012169] cursor-pointer"
                        />
                      </td>
                      {/* Product details */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="relative h-12 w-12 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                            <ImageWithFallback
                              src={product.imageUrl}
                              alt={product.title}
                              fallbackText={product.title}
                            />
                          </div>
                          <div>
                            <div className="font-bold text-slate-900 line-clamp-1 max-w-xs">
                              {product.title}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              /{product.slug}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Category */}
                      <td className="py-3.5 px-4">
                        <Badge
                          variant={product.category === 'Printing' ? 'uk-blue' : 'default'}
                          className="font-bold"
                        >
                          {product.category}
                        </Badge>
                      </td>

                      {/* Price */}
                      <td className="py-3.5 px-4">
                        {product.hidePriceTable ? (() => {
                          const ctaMode = resolveHiddenPriceCta(product.hiddenPriceCta);
                          const badgeLabel =
                            ctaMode === 'signtoday'
                              ? 'Sign Today'
                              : ctaMode === 'both'
                              ? 'WA + ST'
                              : 'WA Quote';
                          const badgeStyle =
                            ctaMode === 'signtoday'
                              ? 'text-[#012169] bg-blue-100/90 hover:bg-blue-200 border-blue-300'
                              : ctaMode === 'both'
                              ? 'text-[#012169] bg-indigo-100/90 hover:bg-indigo-200 border-indigo-300'
                              : 'text-emerald-800 bg-emerald-100/90 hover:bg-emerald-200 border-emerald-300';
                          return (
                            <div>
                              <button
                                type="button"
                                onClick={() => handleToggleHidePriceTable(product)}
                                className={`inline-flex items-center gap-1 text-[10px] font-black border px-2 py-0.5 rounded-md cursor-pointer transition-colors shadow-2xs ${badgeStyle}`}
                                title={`Price table hidden on storefront (${badgeLabel}). Click to restore table.`}
                              >
                                {ctaMode === 'signtoday' ? (
                                  <ArrowSquareOut weight="bold" className="h-3 w-3 text-[#012169]" />
                                ) : (
                                  <WhatsappLogo
                                    weight="fill"
                                    className={`h-3 w-3 ${
                                      ctaMode === 'both' ? 'text-[#012169]' : 'text-emerald-600'
                                    }`}
                                  />
                                )}
                                <span>{badgeLabel}</span>
                              </button>
                              <div className="text-[10px] text-slate-400 mt-0.5 font-medium">
                                Table Off
                              </div>
                            </div>
                          );
                        })() : (
                          <>
                            <div className="font-black text-slate-900">
                              {formatCurrency(activePrice)}
                            </div>
                            {product.discountedPrice && (
                              <div className="text-[10px] text-[#C8102E] font-semibold">
                                -{discount}% OFF
                              </div>
                            )}
                          </>
                        )}
                      </td>

                      {/* Storefront Status Toggle */}
                      <td className="py-3.5 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(product)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black transition-all cursor-pointer border ${
                            product.isActive !== false
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                          }`}
                          title={product.isActive !== false ? 'Click to hide from storefront' : 'Click to make live on storefront'}
                        >
                          <span
                            className={`h-2 w-2 rounded-full ${
                              product.isActive !== false ? 'bg-emerald-500' : 'bg-slate-400'
                            }`}
                          />
                          <span>{product.isActive !== false ? 'Live' : 'Hidden'}</span>
                        </button>
                      </td>

                      {/* Show in More Products Alphabetical Dropdown Toggle */}
                      <td className="py-3.5 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleShowInMoreProducts(product)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer border ${
                            product.showInMoreProducts
                              ? 'bg-blue-50 text-[#012169] border-blue-200 hover:bg-blue-100 shadow-2xs'
                              : 'bg-slate-50 text-slate-400 border-slate-200 hover:bg-slate-100 hover:text-slate-700'
                          }`}
                          title={
                            product.showInMoreProducts
                              ? 'Shown alphabetically in More Products dropdown. Click to remove.'
                              : 'Hidden from More Products dropdown. Click to show alphabetically.'
                          }
                        >
                          <ListPlus weight="bold" className="h-3.5 w-3.5 shrink-0" />
                          <span>{product.showInMoreProducts ? 'A–Z On' : 'Off'}</span>
                        </button>
                      </td>

                      {/* Same Day */}
                      <td className="py-3.5 px-4">
                        {product.isSameDayAvailable ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                            <Lightning weight="fill" className="h-3 w-3 text-amber-400" />
                            <span>Yes</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400 font-medium">Standard</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <a
                            href={
                              typeof window !== 'undefined' &&
                              (window.location.hostname.startsWith('cms.') ||
                                window.location.hostname.startsWith('admin.'))
                                ? `https://www.printtodayuk.com/product/${product.slug || product.id}`
                                : `/product/${product.slug || product.id}`
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                            title="View on Storefront"
                          >
                            <ArrowSquareOut weight="bold" className="h-4 w-4" />
                          </a>

                          <button
                            type="button"
                            onClick={() => setRepriceProduct(product)}
                            className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                            title="Reprice Product (Rules & Floor)"
                          >
                            <CurrencyGbp weight="bold" className="h-4 w-4" />
                          </button>

                          <button
                            onClick={() => handleDuplicateProduct(product)}
                            className="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                            title="Duplicate / Copy Product"
                          >
                            <Copy weight="bold" className="h-4 w-4" />
                          </button>

                          <button
                            onClick={() => handleOpenEdit(product)}
                            className="p-1.5 rounded-lg text-[#012169] hover:bg-[#012169]/10 transition-colors cursor-pointer"
                            title="Edit Product"
                          >
                            <PencilSimple weight="bold" className="h-4 w-4" />
                          </button>

                          <button
                            onClick={() => handleDelete(product)}
                            disabled={deletingId === (product.id || product.slug)}
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer disabled:opacity-50"
                            title="Delete Product"
                          >
                            <Trash weight="bold" className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Form Modal */}
      <ProductForm
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          setEditingProduct(null);
        }}
        onSubmit={handleFormSubmit}
        initialProduct={editingProduct}
        categories={categories}
      />

      {/* Bulk Product Import Modal (Process 1) */}
      <ProductImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportComplete={async () => {
          if (onRefreshData) await onRefreshData();
          showNotification('success', 'Import completed successfully!');
        }}
      />

      {/* Product Reprice Modal (Process 6) */}
      <ProductRepriceModal
        product={repriceProduct}
        isOpen={Boolean(repriceProduct)}
        onClose={() => setRepriceProduct(null)}
        onSaveRepriced={handleSaveRepricedProduct}
      />

      {/* Bulk Price Adjustment Modal */}
      <Modal
        isOpen={isBulkPriceModalOpen}
        onClose={() => !isApplyingBulk && setIsBulkPriceModalOpen(false)}
        title="Bulk Price Adjustment (%)"
        description="Quickly adjust product base prices by a percentage across all products or within a specific category."
        maxWidth="3xl"
      >
        <div className="space-y-6 pt-2">
          {/* 1. Scope Selection */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              1. Select Target Scope
            </label>
            {/* Target Scope */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setBulkScope('all')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                  bulkScope === 'all'
                    ? 'bg-blue-50/80 border-[#012169] text-[#012169] ring-2 ring-[#012169]/20'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="text-xs font-bold">All Products</div>
                  <div className="text-[10px] text-slate-500">Entire catalog</div>
                </div>
                <span className="text-xs font-black px-2 py-0.5 rounded-full bg-white border border-slate-200 shadow-xs">
                  {products.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setBulkScope('category')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                  bulkScope === 'category'
                    ? 'bg-blue-50/80 border-[#012169] text-[#012169] ring-2 ring-[#012169]/20'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="text-xs font-bold">Category-wise</div>
                  <div className="text-[10px] text-slate-500">Category only</div>
                </div>
                <span className="text-xs font-black px-2 py-0.5 rounded-full bg-white border border-slate-200 shadow-xs">
                  {filterProductsByAdjustmentScope(products, 'category', {
                    categoryName: bulkCategory,
                    categories,
                  }).length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setBulkScope('product')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                  bulkScope === 'product'
                    ? 'bg-blue-50/80 border-[#012169] text-[#012169] ring-2 ring-[#012169]/20'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="text-xs font-bold">Single Product</div>
                  <div className="text-[10px] text-slate-500">Specific item</div>
                </div>
                <span className="text-xs font-black px-2 py-0.5 rounded-full bg-white border border-slate-200 shadow-xs">
                  1
                </span>
              </button>
            </div>

            {/* Category Dropdown if Scope is Category */}
            {bulkScope === 'category' && (
              <div className="mt-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                  Choose Category:
                </label>
                <select
                  value={bulkCategory}
                  onChange={(e) => setBulkCategory(e.target.value)}
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:outline-hidden focus:border-[#012169] cursor-pointer"
                >
                  {(categories || []).filter((c) => c && c.name).map((c) => {
                    const count = filterProductsByAdjustmentScope(products, 'category', {
                      categoryName: c.name,
                      categories,
                    }).length;
                    return (
                      <option key={c.name} value={c.name}>
                        {c.name} ({count} product{count === 1 ? '' : 's'})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            {/* Product Dropdown if Scope is Single Product */}
            {bulkScope === 'product' && (
              <div className="mt-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                  Choose Specific Product:
                </label>
                <select
                  value={bulkProductId || (products[0]?.id || products[0]?.slug || '')}
                  onChange={(e) => setBulkProductId(e.target.value)}
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:outline-hidden focus:border-[#012169] cursor-pointer"
                >
                  {products.map((p) => {
                    const pKey = p.id || p.slug;
                    const activePrice = p.discountedPrice || p.price;
                    return (
                      <option key={pKey} value={pKey}>
                        {p.title} ({p.category}) — £{activePrice.toFixed(2)}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
          </div>

          {/* 2. Turnaround Target Mode */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              2. Delivery Speed Target Mode
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setAdjustmentMode('overall')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  adjustmentMode === 'overall'
                    ? 'bg-blue-50/80 border-[#012169] text-[#012169] ring-2 ring-[#012169]/20'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-bold">All Delivery Speeds (%)</div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Moves Same Day, 1–2 Working Days &amp; 3–5 Working Days equally
                </div>
              </button>

              <button
                type="button"
                onClick={() => setAdjustmentMode('turnaround')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  adjustmentMode === 'turnaround'
                    ? 'bg-blue-50/80 border-[#012169] text-[#012169] ring-2 ring-[#012169]/20'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-bold">By Turnaround Speed (Same Day / 1–3 Day / 3–5 Day)</div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Adjust Same Day Express, 1–2 / 1–3 Working Days &amp; 3–5 Working Days separately
                </div>
              </button>
            </div>
          </div>

          {/* 3. Direction & Percentage Inputs */}
          {adjustmentMode === 'overall' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Direction */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  3. Adjustment Direction
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkDirection('increase')}
                    className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      bulkDirection === 'increase'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-800 ring-2 ring-emerald-500/20 shadow-xs'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <TrendUp weight="bold" className="h-4 w-4 text-emerald-600" />
                    <span>Increase (+)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkDirection('decrease')}
                    className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      bulkDirection === 'decrease'
                        ? 'bg-rose-50 border-rose-500 text-rose-800 ring-2 ring-rose-500/20 shadow-xs'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <TrendDown weight="bold" className="h-4 w-4 text-rose-600" />
                    <span>Decrease (-)</span>
                  </button>
                </div>
              </div>

              {/* Percentage Input */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  Percentage (%)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min="0.1"
                    max={bulkDirection === 'decrease' ? '95' : '500'}
                    step="0.5"
                    value={bulkPercent}
                    onChange={(e) => setBulkPercent(e.target.value)}
                    placeholder="10"
                    className="w-full h-10 pl-3.5 pr-8 rounded-xl border border-slate-200 bg-white text-xs font-black text-slate-900 focus:outline-hidden focus:border-[#012169]"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-black text-slate-400">
                    %
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  {[5, 10, 15, 20, 25, 50].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setBulkPercent(val.toString())}
                      className={`text-[11px] px-2.5 py-0.5 rounded-lg border font-bold transition-all cursor-pointer ${
                        bulkPercent === val.toString()
                          ? 'bg-[#012169] text-white border-[#012169]'
                          : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                      }`}
                    >
                      {bulkDirection === 'increase' ? `+${val}%` : `-${val}%`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  3. Per-Turnaround Price Adjustments (0% = No Change)
                </label>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {(
                  [
                    {
                      key: 'sameDay' as const,
                      title: 'Same Day Express',
                      subtitle: 'Same-Day delivery column',
                      badge: 'Column 1',
                      badgeClass: 'bg-amber-100 text-amber-800',
                    },
                    {
                      key: 'nextDay' as const,
                      title: '1–2 / 1–3 Working Days',
                      subtitle: 'Mid Tier (Due +2 Days)',
                      badge: 'Column 2',
                      badgeClass: 'bg-blue-100 text-[#012169]',
                    },
                    {
                      key: 'standard' as const,
                      title: '3–5 Working Days',
                      subtitle: 'Base, Starting From & variants',
                      badge: 'Column 3',
                      badgeClass: 'bg-slate-200 text-slate-700',
                    },
                  ]
                ).map((tier) => {
                  const state = turnaroundInputs[tier.key];
                  const valNum = parseFloat(state.percent) || 0;
                  return (
                    <div
                      key={tier.key}
                      className={`p-3.5 rounded-xl border space-y-2.5 transition-colors ${
                        valNum > 0
                          ? 'border-[#012169]/40 bg-blue-50/30'
                          : 'border-slate-200 bg-slate-50/50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-black text-slate-900">{tier.title}</div>
                          <div className="text-[10px] text-slate-500">{tier.subtitle}</div>
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${tier.badgeClass}`}>
                          {tier.badge}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setTurnaroundInputs((prev) => ({
                              ...prev,
                              [tier.key]: { ...prev[tier.key], direction: 'increase' },
                            }))
                          }
                          className={`py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer flex items-center justify-center gap-1 ${
                            state.direction === 'increase'
                              ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          <TrendUp weight="bold" className="h-3.5 w-3.5" />
                          <span>Increase (+)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setTurnaroundInputs((prev) => ({
                              ...prev,
                              [tier.key]: { ...prev[tier.key], direction: 'decrease' },
                            }))
                          }
                          className={`py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer flex items-center justify-center gap-1 ${
                            state.direction === 'decrease'
                              ? 'bg-rose-50 border-rose-500 text-rose-800'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          <TrendDown weight="bold" className="h-3.5 w-3.5" />
                          <span>Discount (-)</span>
                        </button>
                      </div>

                      <div className="relative">
                        <input
                          type="number"
                          min="0"
                          max={state.direction === 'decrease' ? '95' : '500'}
                          step="0.5"
                          value={state.percent}
                          onChange={(e) =>
                            setTurnaroundInputs((prev) => ({
                              ...prev,
                              [tier.key]: { ...prev[tier.key], percent: e.target.value },
                            }))
                          }
                          placeholder="0"
                          className="w-full h-9 pl-3 pr-7 rounded-lg border border-slate-200 bg-white text-xs font-black text-slate-900 focus:outline-hidden focus:border-[#012169]"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                          %
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {[0, 5, 10, 15, 20, 25].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              setTurnaroundInputs((prev) => ({
                                ...prev,
                                [tier.key]: { ...prev[tier.key], percent: String(preset) },
                              }))
                            }
                            className={`text-[10px] px-2 py-0.5 rounded border font-bold cursor-pointer ${
                              state.percent === String(preset)
                                ? 'bg-[#012169] text-white border-[#012169]'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {preset === 0 ? '0%' : `${state.direction === 'increase' ? '+' : '-'}${preset}%`}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                <strong>Discount tip:</strong> Choose <strong>Discount (-)</strong> on any tier above (or adjust all three together to scale every turnaround column). Express tiers automatically floor at slower tiers so Same Day never prices below 1–2 / 1–3 Working Days.
              </p>
            </div>
          )}

          {/* Option Add-ons Toggle + Live Price Preview */}
          <div className="space-y-3">
            {isStandardChanging && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50/60 border border-blue-200/80 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scaleOptionAddons}
                  onChange={(e) => setScaleOptionAddons(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-[#012169] focus:ring-[#012169] cursor-pointer"
                />
                <div className="text-xs">
                  <span className="font-bold text-slate-900 block">
                    Also adjust variation add-on charges (+£X / +£X/ea) proportionally
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Scales base prices (&ldquo;Starting from&rdquo;), quantity tier tables, full external variant tables, and booklet/brochure price matrices automatically.
                  </span>
                </div>
              </label>
            )}

            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                4. Live Price Preview ({bulkPreviewItems.length} Products Affected)
              </label>
              <span className="text-[11px] text-slate-400 font-medium">
                Same Day · 1–2 Days · 3–5 Days
              </span>
            </div>

            {bulkPreviewItems.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                No products match the selected target scope.
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-slate-50/50">
                {bulkPreviewItems.map(
                  ({
                    product,
                    oldPrice,
                    newPrice,
                    priceDiff,
                    oldDiscounted,
                    newDiscounted,
                    beforeSpeeds,
                    afterSpeeds,
                    sameDayFloored,
                    nextDayFloored,
                    hasExternalPricing,
                    optionAddonChanges,
                  }) => (
                    <div
                      key={product.id || product.slug}
                      className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-white hover:bg-blue-50/30 transition-colors"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="font-bold text-slate-900 truncate max-w-sm">
                          {product.title}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span>{product.category}</span>
                          {hasExternalPricing && isStandardChanging && (
                            <span className="px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 font-sans font-bold">
                              Variant Tables / Matrix Included
                            </span>
                          )}
                          {optionAddonChanges > 0 && (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 font-sans font-bold">
                              {optionAddonChanges} addon{optionAddonChanges === 1 ? '' : 's'} scaled
                            </span>
                          )}
                          {(sameDayFloored || nextDayFloored) && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 font-sans font-bold">
                              {sameDayFloored ? 'Same Day floored at 1–2d' : '1–2d floored at 3–5d'}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 sm:justify-end text-[11px]">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200/80 text-amber-900 font-mono">
                            <span className="font-sans text-[10px] font-bold">Same Day:</span>
                            <span className="line-through text-amber-700/60">
                              {formatCurrency(beforeSpeeds.sameDay)}
                            </span>
                            <span className="font-black">→ {formatCurrency(afterSpeeds.sameDay)}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200/80 text-[#012169] font-mono">
                            <span className="font-sans text-[10px] font-bold">1–2d:</span>
                            <span className="line-through text-blue-700/60">
                              {formatCurrency(beforeSpeeds.nextDay)}
                            </span>
                            <span className="font-black">→ {formatCurrency(afterSpeeds.nextDay)}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-900 font-mono">
                            <span className="font-sans text-[10px] font-bold">3–5d:</span>
                            <span className="line-through text-slate-400">
                              {formatCurrency(oldPrice)}
                            </span>
                            <span className="font-black">→ {formatCurrency(newPrice)}</span>
                          </span>
                        </div>
                        {priceDiff !== 0 && oldDiscounted !== undefined && newDiscounted !== undefined && (
                          <div className="text-[10px] text-slate-400">
                            Sale: {formatCurrency(oldDiscounted)} → {formatCurrency(newDiscounted)}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                )}
              </div>
            )}
          </div>

          {/* Progress & Inline Error Banner inside Modal */}
          {isApplyingBulk && bulkProgress && (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-[#012169]">
                <span className="flex items-center gap-2">
                  <ArrowClockwise className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    Updating {bulkProgress.completed} / {bulkProgress.total} products...
                  </span>
                </span>
                <span>
                  {bulkProgress.total > 0
                    ? `${Math.round((bulkProgress.completed / bulkProgress.total) * 100)}%`
                    : '0%'}
                </span>
              </div>
              <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#012169] transition-all duration-200"
                  style={{
                    width: `${
                      bulkProgress.total > 0
                        ? Math.min(100, Math.round((bulkProgress.completed / bulkProgress.total) * 100))
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {bulkModalError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2">
                <WarningCircle weight="fill" className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <div>{bulkModalError}</div>
                  {bulkModalError.toLowerCase().includes('unauthorized') && (
                    <div className="text-[11px] font-medium text-rose-700 mt-1">
                      Verify your admin login at /cms/login and confirm FIREBASE_ADMIN_* env vars on Vercel match NEXT_PUBLIC_FIREBASE_PROJECT_ID.
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkModalError(null)}
                className="text-rose-500 hover:text-rose-800 font-bold shrink-0 cursor-pointer"
                aria-label="Dismiss error"
              >
                ✕
              </button>
            </div>
          )}

          {/* Modal Action Buttons */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
            <div className="text-xs text-slate-500 font-medium">
              Updating <strong className="text-slate-900">{bulkPreviewItems.length}</strong> product
              {bulkPreviewItems.length === 1 ? '' : 's'} ({bulkSummaryDescriptor}).
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                disabled={isApplyingBulk}
                onClick={() => {
                  setBulkModalError(null);
                  setIsBulkPriceModalOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="uk-blue"
                size="sm"
                disabled={isApplyingBulk || bulkPreviewItems.length === 0 || !hasAnyChange}
                onClick={handleApplyBulkPrices}
              >
                {isApplyingBulk ? (
                  <span className="flex items-center gap-2">
                    <ArrowClockwise className="h-3.5 w-3.5 animate-spin" />
                    {bulkProgress
                      ? `Updating ${bulkProgress.completed}/${bulkProgress.total}...`
                      : 'Updating...'}
                  </span>
                ) : (
                  <span>
                    Apply ({bulkPreviewItems.length})
                  </span>
                )}
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
