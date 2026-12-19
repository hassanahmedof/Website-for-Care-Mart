import React, { useState, useMemo } from 'react';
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

  // Extract unique categories and brands
  const categories = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return ['All', ...Array.from(set).sort()];
  }, [products]);

  const brands = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.brand) set.add(p.brand);
    });
    return ['All', ...Array.from(set).sort()];
  }, [products]);

  // Filter products client-side
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.isActive) return false;
      if (selectedCategory !== 'All' && p.category !== selectedCategory) return false;
      if (selectedBrand !== 'All' && p.brand !== selectedBrand) return false;

      if (q) {
        const nameMatch = (p.name || '').toLowerCase().includes(q);
        const catMatch = (p.category || '').toLowerCase().includes(q);
        const brandMatch = (p.brand || '').toLowerCase().includes(q);
        if (!nameMatch && !catMatch && !brandMatch) return false;
      }
      return true;
    });
  }, [products, searchQuery, selectedCategory, selectedBrand]);

  const displayedProducts = useMemo(() => {
    return filteredProducts.slice(0, visibleCount);
  }, [filteredProducts, visibleCount]);

  const hasMore = visibleCount < filteredProducts.length;
  const hasActiveFilters =
    selectedCategory !== 'All' || selectedBrand !== 'All' || searchQuery.trim().length > 0;

  const handleResetFilters = () => {
    setSelectedCategory('All');
    setSelectedBrand('All');
    setVisibleCount(PAGE_SIZE);
    if (onClearSearch) {
      onClearSearch();
    }
  };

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
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#43423E] tracking-tight whitespace-nowrap">
              {selectedCategory === 'All' ? 'Shop All' : selectedCategory}
            </h2>
            <span className="text-xs sm:text-sm text-[#6B6862] tabular-nums whitespace-nowrap">
              {filteredProducts.length} {filteredProducts.length === 1 ? 'item' : 'items'}
              {searchQuery.trim() ? ` matching “${searchQuery.trim()}”` : ''}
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

        {/* Horizontal Scrollable Category Filter Chips */}
        <div
          className="flex gap-2 overflow-x-auto pb-1 no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0"
          role="tablist"
          aria-label="Product categories"
        >
          {categories.map((cat) => {
            const isActive = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  setSelectedCategory(cat);
                  setVisibleCount(PAGE_SIZE);
                }}
                className={`min-h-[40px] text-sm px-4 py-2 rounded-full font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-1 ${
                  isActive
                    ? 'bg-[#43423E] text-white border border-[#43423E]'
                    : 'bg-white text-[#43423E] border border-[#EFE7E2] hover:bg-[#FFF7F4] hover:border-[#F46353]/50'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {/* Optional Brand Filter Strip */}
        {brands.length > 2 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
            <span className="text-xs text-[#6B6862] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#F46353]" /> Brand:
            </span>
            {brands.map((b) => {
              const isActive = selectedBrand === b;
              return (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    setSelectedBrand(b);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`min-h-[34px] text-xs px-3 py-1 rounded-full font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] ${
                    isActive
                      ? 'bg-[#FCECE5] text-[#C93B2C] border border-[#C93B2C]/40 font-semibold'
                      : 'bg-white text-[#6B6862] border border-[#EFE7E2] hover:text-[#43423E] hover:border-[#DFD2CA]'
                  }`}
                >
                  {b}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Product Grid */}
      {displayedProducts.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-5 lg:gap-6">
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
