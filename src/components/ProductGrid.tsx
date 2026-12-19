import React, { useState, useMemo, useDeferredValue, useEffect, useCallback } from 'react';
import {
  Search,
  ShieldCheck,
  Banknote,
  Truck,
  Phone,
  SlidersHorizontal,
} from 'lucide-react';
import type { StorefrontCatalogItem, StorefrontMeta } from '../types/storefront';
import { ProductCard } from './ProductCard';

interface ProductGridProps {
  products: StorefrontCatalogItem[];
  meta?: StorefrontMeta | null;
  searchQuery: string;
  onClearSearch?: () => void;
  onAddToCart: (
    product: StorefrontCatalogItem,
    selectedUnit: string,
    conversionFactor: number,
    unitPrice: number,
    qty: number
  ) => void;
}

const PAGE_SIZE = 12;

function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface IndexedProduct {
  product: StorefrontCatalogItem;
  normName: string;
  nameTokens: string[];
  normBrand: string;
  normCategory: string;
  combined: string;
  inStock: boolean;
}

export const ProductGrid: React.FC<ProductGridProps> = ({
  products,
  meta,
  searchQuery,
  onClearSearch,
  onAddToCart,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedBrand, setSelectedBrand] = useState<string>('All');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);

  // Defer filtering while typing so budget phones keep input INP crisp
  const deferredQuery = useDeferredValue(searchQuery);

  // Precompute normalized search index once per catalog change (active products only)
  const indexedProducts = useMemo<IndexedProduct[]>(() => {
    const active: IndexedProduct[] = [];
    for (const p of products) {
      if (!p.isActive) continue;
      const pkgUnits = (p.packagingUnits || [])
        .filter((u) => u && u.unitName && u.allowSale !== false)
        .map((u) => u.unitName)
        .join(' ');
      const normName = normalizeSearchText(p.name || '');
      const normBrand = normalizeSearchText(p.brand || '');
      const normCategory = normalizeSearchText(p.category || '');
      const normUnits = normalizeSearchText(
        `${p.unit || ''} ${p.baseUnit || ''} ${pkgUnits}`
      );
      const combined = `${normName} ${normBrand} ${normCategory} ${normUnits}`.trim();
      active.push({
        product: p,
        normName,
        nameTokens: normName ? normName.split(' ') : [],
        normBrand,
        normCategory,
        combined,
        inStock: (Number(p.currentStock) || 0) > 0,
      });
    }
    return active;
  }, [products]);

  // Unique active categories with counts
  const { categories, categoryCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of indexedProducts) {
      const cat = entry.product.category;
      if (cat) counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    const sorted = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
    return {
      categories: ['All', ...sorted],
      categoryCounts: counts,
    };
  }, [indexedProducts]);

  // Reset category if catalog refreshes and removes it
  useEffect(() => {
    if (selectedCategory !== 'All' && !categoryCounts.has(selectedCategory)) {
      setSelectedCategory('All');
      setSelectedBrand('All');
    }
  }, [selectedCategory, categoryCounts]);

  // Available brands strictly derived from active products matching selectedCategory
  const { brands, brandCounts, categoryTotal } = useMemo(() => {
    const counts = new Map<string, number>();
    let total = 0;
    for (const entry of indexedProducts) {
      if (selectedCategory !== 'All' && entry.product.category !== selectedCategory) {
        continue;
      }
      total += 1;
      const brand = entry.product.brand;
      if (brand) counts.set(brand, (counts.get(brand) || 0) + 1);
    }
    const sorted = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
    return {
      brands: ['All', ...sorted],
      brandCounts: counts,
      categoryTotal: total,
    };
  }, [indexedProducts, selectedCategory]);

  // Auto-reset brand if switching categories leaves previous brand unavailable
  useEffect(() => {
    if (selectedBrand !== 'All' && !brandCounts.has(selectedBrand)) {
      setSelectedBrand('All');
    }
  }, [selectedBrand, brandCounts]);

  // Reset pagination when search query changes
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [deferredQuery]);

  // Multi-token ANY-order matching with relevance + stock ranking
  const filteredProducts = useMemo(() => {
    const normQuery = normalizeSearchText(deferredQuery);
    const queryTokens = normQuery ? normQuery.split(' ') : [];

    if (queryTokens.length === 0) {
      const matched: IndexedProduct[] = [];
      for (const entry of indexedProducts) {
        if (selectedCategory !== 'All' && entry.product.category !== selectedCategory) continue;
        if (selectedBrand !== 'All' && entry.product.brand !== selectedBrand) continue;
        matched.push(entry);
      }
      matched.sort((a, b) => {
        if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
        return a.normName.localeCompare(b.normName);
      });
      return matched.map((e) => e.product);
    }

    const scored: { entry: IndexedProduct; score: number }[] = [];
    for (const entry of indexedProducts) {
      if (selectedCategory !== 'All' && entry.product.category !== selectedCategory) continue;
      if (selectedBrand !== 'All' && entry.product.brand !== selectedBrand) continue;

      let allMatch = true;
      let tokenScore = 0;
      let allTokensInName = true;

      for (const tok of queryTokens) {
        if (!entry.combined.includes(tok)) {
          allMatch = false;
          break;
        }
        if (entry.nameTokens.some((nt) => nt.startsWith(tok))) {
          tokenScore += 40;
        } else if (entry.normName.includes(tok)) {
          tokenScore += 25;
        } else {
          allTokensInName = false;
          if (entry.normBrand.includes(tok) || entry.normCategory.includes(tok)) {
            tokenScore += 15;
          } else {
            tokenScore += 8;
          }
        }
      }

      if (!allMatch) continue;

      let score = tokenScore;
      if (entry.normName === normQuery) {
        score += 1000;
      } else if (entry.normName.startsWith(normQuery)) {
        score += 600;
      } else if (entry.normName.includes(normQuery)) {
        score += 400;
      } else if (allTokensInName) {
        score += 250;
      }

      scored.push({ entry, score });
    }

    scored.sort((a, b) => {
      if (a.entry.inStock !== b.entry.inStock) return a.entry.inStock ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return a.entry.normName.localeCompare(b.entry.normName);
    });

    return scored.map((s) => s.entry.product);
  }, [indexedProducts, deferredQuery, selectedCategory, selectedBrand]);

  const displayedProducts = useMemo(() => {
    return filteredProducts.slice(0, visibleCount);
  }, [filteredProducts, visibleCount]);

  const hasMore = visibleCount < filteredProducts.length;
  const trimmedDisplayQuery = searchQuery.trim();
  const hasActiveFilters =
    selectedCategory !== 'All' || selectedBrand !== 'All' || trimmedDisplayQuery.length > 0;

  const handleResetFilters = useCallback(() => {
    setSelectedCategory('All');
    setSelectedBrand('All');
    setVisibleCount(PAGE_SIZE);
    if (onClearSearch) {
      onClearSearch();
    }
  }, [onClearSearch]);

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Slim Trust Strip — compact above-the-fold CRO bar keeping products immediately visible */}
      <section
        aria-label="Store assurances"
        className="bg-[#FFF7F4] border border-[#EFE7E2] rounded-2xl px-4 py-3 sm:px-6 sm:py-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-xl font-bold text-[#43423E] tracking-tight leading-snug">
              Gentle Care &amp; Hygiene Essentials for Your Family
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-medium text-[#43423E]">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <ShieldCheck className="w-4 h-4 text-[#F46353] shrink-0" />
              <span>100% Authentic</span>
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <Banknote className="w-4 h-4 text-[#F46353] shrink-0" />
              <span>Cash on Delivery</span>
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <Truck className="w-4 h-4 text-[#F46353] shrink-0" />
              <span>Fast Delivery</span>
            </span>
            {meta?.phone && (
              <a
                href={`tel:${meta.phone.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-1.5 whitespace-nowrap hover:text-[#C93B2C] transition-colors"
              >
                <Phone className="w-4 h-4 text-[#F46353] shrink-0" />
                <span className="tabular-nums">{meta.phone}</span>
              </a>
            )}
          </div>
        </div>
      </section>

      {/* Filter Tabs & Category Bar */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#43423E] tracking-tight whitespace-nowrap truncate">
              {selectedCategory === 'All' ? 'Shop All' : selectedCategory}
            </h2>
            <span className="text-xs sm:text-sm text-[#6B6862] tabular-nums whitespace-nowrap">
              {filteredProducts.length} {filteredProducts.length === 1 ? 'item' : 'items'}
              {trimmedDisplayQuery ? ` for “${trimmedDisplayQuery}”` : ''}
            </span>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="text-xs font-semibold text-[#C93B2C] hover:text-[#B03022] whitespace-nowrap shrink-0 cursor-pointer focus:outline-hidden focus-visible:underline"
            >
              Reset filters
            </button>
          )}
        </div>

        {/* Horizontal Scrollable Category Filter Chips (>= 40px touch target) */}
        <div
          className="flex gap-2 overflow-x-auto pb-1 no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0"
          role="tablist"
          aria-label="Product categories"
        >
          {categories.map((cat) => {
            const isActive = selectedCategory === cat;
            const count = cat === 'All' ? indexedProducts.length : categoryCounts.get(cat) || 0;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  setSelectedCategory(cat);
                  setVisibleCount(PAGE_SIZE);
                  if (cat !== 'All' && selectedBrand !== 'All') {
                    const exists = indexedProducts.some(
                      (e) => e.product.category === cat && e.product.brand === selectedBrand
                    );
                    if (!exists) setSelectedBrand('All');
                  }
                }}
                className={`min-h-[40px] inline-flex items-center gap-1.5 text-sm px-4 py-2 rounded-full font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-1 ${
                  isActive
                    ? 'bg-[#43423E] text-white border border-[#43423E]'
                    : 'bg-white text-[#43423E] border border-[#EFE7E2] hover:bg-[#FFF7F4] hover:border-[#F46353]/50'
                }`}
              >
                <span>{cat}</span>
                <span
                  className={`text-[11px] font-medium tabular-nums ${
                    isActive ? 'text-[#FCECE5]' : 'text-[#6B6862]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Category-Synced Brand Filter Strip (>= 36px touch target) */}
        {brands.length > 2 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
            <span className="text-xs text-[#6B6862] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#F46353]" /> Brand:
            </span>
            {brands.map((b) => {
              const isActive = selectedBrand === b;
              const count = b === 'All' ? categoryTotal : brandCounts.get(b) || 0;
              return (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    setSelectedBrand(b);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`min-h-[36px] inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-full font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] ${
                    isActive
                      ? 'bg-[#FCECE5] text-[#C93B2C] border border-[#C93B2C]/40 font-semibold'
                      : 'bg-white text-[#6B6862] border border-[#EFE7E2] hover:text-[#43423E] hover:border-[#DFD2CA]'
                  }`}
                >
                  <span>{b}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      isActive ? 'text-[#C93B2C]/80' : 'text-[#6B6862]/80'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Product Grid */}
      {displayedProducts.length > 0 ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-5 lg:gap-6">
          {displayedProducts.map((p, idx) => (
            <ProductCard
              key={p.id}
              product={p}
              isAboveFold={idx < 4}
              onAddToCart={onAddToCart}
            />
          ))}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-[#EFE7E2] p-10 sm:p-12 text-center max-w-lg mx-auto space-y-4">
          <div className="w-14 h-14 bg-[#FCECE5] text-[#F46353] rounded-2xl flex items-center justify-center mx-auto">
            <Search className="w-7 h-7" />
          </div>
          <h3 className="font-display text-lg font-bold text-[#43423E]">No matching products</h3>
          <p className="text-[#6B6862] text-sm leading-relaxed">
            Try clearing your search or choosing another category to browse available items.
          </p>
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex items-center justify-center min-h-[42px] bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] text-white font-semibold px-5 py-2.5 rounded-xl text-sm transition-colors cursor-pointer"
          >
            Reset &amp; View All Products
          </button>
        </div>
      )}

      {/* Load More Button */}
      {hasMore && (
        <div className="text-center pt-2">
          <button
            type="button"
            onClick={() => setVisibleCount((c) => c + PAGE_SIZE * 2)}
            className="min-h-[44px] bg-white hover:bg-[#FFF7F4] text-[#43423E] font-semibold px-6 py-2.5 rounded-xl border border-[#EFE7E2] hover:border-[#F46353]/50 text-sm transition-colors cursor-pointer tabular-nums"
          >
            Load More Products ({filteredProducts.length - visibleCount} remaining)
          </button>
        </div>
      )}
    </div>
  );
};
