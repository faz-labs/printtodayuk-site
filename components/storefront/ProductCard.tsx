'use client';

import React from 'react';
import Link from 'next/link';
import { WhatsappLogo, ArrowUpRight } from '@phosphor-icons/react';
import { Product } from '@/lib/types';
import { formatCurrency } from '@/lib/utils';
import { resolveHiddenPriceCta } from '@/lib/signToday';
import { ImageWithFallback } from './ImageWithFallback';

interface ProductCardProps {
  product: Product;
}

export function ProductCard({ product }: ProductCardProps) {
  const activePrice = product.discountedPrice || product.price;

  return (
    <Link
      href={`/product/${product.slug || product.id}`}
      className="group flex flex-col w-full focus:outline-hidden"
    >
      {/* 1. CARD CONTAINER: Full fill picture, no white padding border */}
      <div className="relative w-full aspect-square bg-slate-100 rounded-xl overflow-hidden flex items-center justify-center transition-all duration-300 group-hover:shadow-md">
        <ImageWithFallback
          src={product.imageUrl}
          alt={product.title}
          fallbackText={product.title}
          className="w-full h-full object-cover p-0 transition-transform duration-300 group-hover:scale-105"
        />
      </div>

      {/* 2. TEXT IS OUT OF THE CARD: Title and pricing below the image container */}
      <div className="mt-2.5 space-y-0.5 text-left">
        <h3 className="text-sm sm:text-base font-bold text-slate-900 group-hover:text-[#012169] transition-colors line-clamp-2 leading-snug">
          {product.title}
        </h3>

        <div className="pt-0.5">
          {product.hidePriceTable ? (() => {
            const hiddenCta = resolveHiddenPriceCta(product.hiddenPriceCta);
            if (hiddenCta === 'signtoday') {
              return (
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#012169]/10 text-[#012169] text-xs font-bold border border-[#012169]/25">
                    <ArrowUpRight weight="bold" className="h-3.5 w-3.5 text-[#012169]" />
                    <span>Best price at Sign Today</span>
                  </span>
                  <p className="text-xs text-slate-500 leading-tight">
                    View deal on our trade site
                  </p>
                </div>
              );
            }
            return (
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 text-xs font-bold border border-emerald-200">
                  <WhatsappLogo weight="fill" className="h-3.5 w-3.5 text-[#25D366]" />
                  <span>Quote via WhatsApp</span>
                </span>
                <p className="text-xs text-slate-500 leading-tight">
                  {hiddenCta === 'both'
                    ? 'or best price at Sign Today'
                    : 'Instant studio trade pricing'}
                </p>
              </div>
            );
          })() : (
            <>
              <p className="text-sm sm:text-base font-bold text-slate-900">
                From {formatCurrency(activePrice)} each
              </p>
              <p className="text-xs text-slate-500 leading-tight">
                Incl. VAT
              </p>
              <p className="text-xs text-slate-500 leading-tight">
                {product.minQuantity && product.minQuantity > 1
                  ? `Min. quantity ${product.minQuantity}`
                  : 'No minimum quantity'}
              </p>
            </>
          )}
        </div>
      </div>
    </Link>
  );
}
