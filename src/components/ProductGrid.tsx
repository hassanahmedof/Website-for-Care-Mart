import React, { useState, useMemo, useDeferredValue, useEffect, useCallback, memo } from 'react';
import {
  Search,
  ShieldCheck,
  Banknote,
  Truck,
  Phone,
  SlidersHorizontal,
  ArrowUpDown,
  X,
  Tag,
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
  onSelectProduct?: (product: StorefrontCatalogItem) => void;
}

type SortOption = 'featured' | 'price-low' | 'price-high' | 'stock-first';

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
  basePrice: number;
}

const ProductGridComponent: React.FC<ProductGridProps> = ({
  products,
  meta,
  searchQuery,
  onClearSearch,
  onAddToCart,
  onSelectProduct,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedBrand, setSelectedBrand] = useState<string>('All');
  const [sortBy, setSortBy] = useState<SortOption>('featured');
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
        basePrice: Number(p.salePrice) || 0,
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
    if (selectedCategory !== 'All') {
      const exists = categories.some(
        (c) => c.toLowerCase() === selectedCategory.toLowerCase()
      );
      if (!exists) {
        setSelectedCategory('All');
        setSelectedBrand('All');
      }
    }
  }, [selectedCategory, categories]);

  // Available brands strictly derived from active products matching selectedCategory (case-insensitive check)
  const { brands, brandCounts, categoryTotal } = useMemo(() => {
    const counts = new Map<string, number>();
    let total = 0;
    for (const entry of indexedProducts) {
      if (
        selectedCategory !== 'All' &&
        entry.product.category.trim().toLowerCase() !== selectedCategory.trim().toLowerCase()
      ) {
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
    if (selectedBrand !== 'All') {
      const exists = brands.some(
        (b) => b.toLowerCase() === selectedBrand.toLowerCase()
      );
      if (!exists) {
        setSelectedBrand('All');
      }
    }
  }, [selectedBrand, brands]);

  // Reset pagination when search query or filters change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [deferredQuery, selectedCategory, selectedBrand, sortBy]);

  // Filter and sort products client-side
  const filteredProducts = useMemo(() => {
    const normQuery = normalizeSearchText(deferredQuery);
    const queryTokens = normQuery ? normQuery.split(' ') : [];
    const normSelCat = selectedCategory === 'All' ? 'all' : selectedCategory.trim().toLowerCase();
    const normSelBrand = selectedBrand === 'All' ? 'all' : selectedBrand.trim().toLowerCase();

    const matched: IndexedProduct[] = [];

    for (const entry of indexedProducts) {
      if (normSelCat !== 'all' && entry.product.category.trim().toLowerCase() !== normSelCat) {
        continue;
      }
      if (normSelBrand !== 'all' && entry.product.brand.trim().toLowerCase() !== normSelBrand) {
        continue;
      }

      if (queryTokens.length > 0) {
        let allMatch = true;
        for (const tok of queryTokens) {
          if (!entry.combined.includes(tok)) {
            allMatch = false;
            break;
          }
        }
        if (!allMatch) continue;
      }

      matched.push(entry);
    }

    // Sort products
    matched.sort((a, b) => {
      if (sortBy === 'price-low') {
        if (a.basePrice !== b.basePrice) return a.basePrice - b.basePrice;
      } else if (sortBy === 'price-high') {
        if (a.basePrice !== b.basePrice) return b.basePrice - a.basePrice;
      } else if (sortBy === 'stock-first') {
        if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
      }

      // Default / featured ranking: in-stock first, then alphabetical
      if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
      return a.normName.localeCompare(b.normName);
    });

    return matched.map((e) => e.product);
  }, [indexedProducts, deferredQuery, selectedCategory, selectedBrand, sortBy]);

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
    setSortBy('featured');
    setVisibleCount(PAGE_SIZE);
    if (onClearSearch) {
      onClearSearch();
    }
  }, [onClearSearch]);

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Slim Trust Strip — hidden when searching or filtering so products jump above fold */}
      {!hasActiveFilters && (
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
      )}

      {/* Filter Toolbar & Category Bar with catalog-results anchor and scroll-mt-28 */}
      <div id="catalog-results" className="scroll-mt-36 md:scroll-mt-24 space-y-3.5">
        {hasActiveFilters && (
          <div className="bg-[#FFF7F4] border border-[#EFE7E2] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-[#C93B2C] shrink-0" />
              <p className="text-sm font-bold text-[#43423E] tracking-tight truncate">
                {filteredProducts.length} {filteredProducts.length === 1 ? 'result' : 'results'}
                {trimmedDisplayQuery ? <span className="text-[#C93B2C]"> for “{trimmedDisplayQuery}”</span> : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="text-xs font-semibold text-[#C93B2C] hover:text-[#B03022] underline cursor-pointer shrink-0"
            >
              Clear filters
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#43423E] tracking-tight whitespace-nowrap truncate">
              {selectedCategory === 'All' ? 'Shop All' : selectedCategory}
            </h2>
            <span className="text-xs sm:text-sm text-[#6B6862] tabular-nums whitespace-nowrap">
              {filteredProducts.length} {filteredProducts.length === 1 ? 'item' : 'items'}
            </span>
          </div>

          {/* Brand & Sort Select Dropdowns Toolbar */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Brand Dropdown */}
            {brands.length > 2 && (
              <div className="relative min-w-[130px]">
                <label htmlFor="brand-select" className="sr-only">
                  Filter by Brand
                </label>
                <select
                  id="brand-select"
                  value={selectedBrand}
                  onChange={(e) => setSelectedBrand(e.target.value)}
                  className="w-full min-h-[40px] bg-white border border-[#EFE7E2] hover:border-[#DFD2CA] rounded-xl px-3 pr-8 text-xs font-semibold text-[#43423E] focus:outline-hidden focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors cursor-pointer appearance-none truncate"
                >
                  <option value="All">All Brands ({categoryTotal})</option>
                  {brands
                    .filter((b) => b !== 'All')
                    .map((b) => (
                      <option key={b} value={b}>
                        {b} ({brandCounts.get(b) || 0})
                      </option>
                    ))}
                </select>
                <SlidersHorizontal className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#6B6862] pointer-events-none" />
              </div>
            )}

            {/* Sort Dropdown */}
            <div className="relative min-w-[150px]">
              <label htmlFor="sort-select" className="sr-only">
                Sort products
              </label>
              <select
                id="sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="w-full min-h-[40px] bg-white border border-[#EFE7E2] hover:border-[#DFD2CA] rounded-xl px-3 pr-8 text-xs font-semibold text-[#43423E] focus:outline-hidden focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors cursor-pointer appearance-none truncate"
              >
                <option value="featured">Featured / Default</option>
                <option value="price-low">Price: Low to High</option>
                <option value="price-high">Price: High to Low</option>
                <option value="stock-first">In Stock First</option>
              </select>
              <ArrowUpDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#6B6862] pointer-events-none" />
            </div>
          </div>
        </div>

        {/* Horizontal Scrollable Category Filter Chips OR Compact Select if categories > 7 */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          {categories.length > 7 ? (
            <div className="relative w-full sm:max-w-xs">
              <label htmlFor="category-select" className="sr-only">
                Filter by Category
              </label>
              <select
                id="category-select"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="w-full min-h-[42px] bg-white border border-[#EFE7E2] hover:border-[#DFD2CA] rounded-xl px-3.5 pr-9 text-sm font-semibold text-[#43423E] focus:outline-hidden focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors cursor-pointer appearance-none"
              >
                {categories.map((cat) => {
                  const count = cat === 'All' ? indexedProducts.length : categoryCounts.get(cat) || 0;
                  return (
                    <option key={cat} value={cat}>
                      Category: {cat} ({count})
                    </option>
                  );
                })}
              </select>
              <Tag className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#F46353] pointer-events-none" />
            </div>
          ) : (
            <div
              className="flex gap-2 overflow-x-auto pb-1 no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 flex-nowrap"
              role="tablist"
              aria-label="Product categories"
            >
              {categories.map((cat) => {
                const isActive = selectedCategory.toLowerCase() === cat.toLowerCase();
                const count = cat === 'All' ? indexedProducts.length : categoryCounts.get(cat) || 0;
                return (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setSelectedCategory(cat);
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
          )}
        </div>

        {/* Active Filter Removable Pills Bar */}
        {hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-[#6B6862] font-medium">Active filters:</span>
            {selectedCategory !== 'All' && (
              <span className="inline-flex items-center gap-1.5 bg-[#FFF7F4] border border-[#F46353]/30 text-[#43423E] font-semibold px-2.5 py-1 rounded-lg">
                Category: {selectedCategory}
                <button
                  type="button"
                  onClick={() => setSelectedCategory('All')}
                  aria-label="Remove category filter"
                  className="text-[#6B6862] hover:text-[#C93B2C] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            )}
            {selectedBrand !== 'All' && (
              <span className="inline-flex items-center gap-1.5 bg-[#FFF7F4] border border-[#F46353]/30 text-[#43423E] font-semibold px-2.5 py-1 rounded-lg">
                Brand: {selectedBrand}
                <button
                  type="button"
                  onClick={() => setSelectedBrand('All')}
                  aria-label="Remove brand filter"
                  className="text-[#6B6862] hover:text-[#C93B2C] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            )}
            {trimmedDisplayQuery && (
              <span className="inline-flex items-center gap-1.5 bg-[#FFF7F4] border border-[#F46353]/30 text-[#43423E] font-semibold px-2.5 py-1 rounded-lg">
                Search: “{trimmedDisplayQuery}”
                <button
                  type="button"
                  onClick={() => {
                    if (onClearSearch) onClearSearch();
                  }}
                  aria-label="Remove search filter"
                  className="text-[#6B6862] hover:text-[#C93B2C] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            )}
            <button
              type="button"
              onClick={handleResetFilters}
              className="font-semibold text-[#C93B2C] hover:text-[#B03022] underline cursor-pointer ml-1"
            >
              Reset all
            </button>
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
              onSelectProduct={onSelectProduct}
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
            Try clearing your search or choosing another category or brand to browse available items.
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

export const ProductGrid = memo(ProductGridComponent);
