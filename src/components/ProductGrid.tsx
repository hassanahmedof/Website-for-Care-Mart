import React, { useState, useMemo, useDeferredValue, useEffect, useCallback, useRef, memo } from 'react';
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
  ChevronDown,
  Check,
} from 'lucide-react';
import type { StorefrontCatalogItem, StorefrontMeta } from '../types/storefront';
import { ProductCard } from './ProductCard';

interface ProductGridProps {
  products: StorefrontCatalogItem[];
  meta?: StorefrontMeta | null;
  searchQuery: string;
  cartBaseQtyByProductId?: Map<string, number>;
  onClearSearch?: () => void;
  onAddToCart: (
    product: StorefrontCatalogItem,
    selectedUnit: string,
    conversionFactor: number,
    unitPrice: number,
    qty: number
  ) => boolean;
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
  stockQty: number;
  basePrice: number;
}

interface FilterOption {
  value: string;
  label: string;
  count: number;
}

interface SearchableFilterSelectProps {
  id: string;
  label: string;
  allLabel: string;
  searchPlaceholder: string;
  emptyMessage: string;
  value: string;
  options: FilterOption[];
  icon: 'category' | 'brand';
  onChange: (value: string) => void;
}

const SearchableFilterSelect: React.FC<SearchableFilterSelectProps> = ({
  id,
  label,
  allLabel,
  searchPlaceholder,
  emptyMessage,
  value,
  options,
  icon,
  onChange,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [alignRight, setAlignRight] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const listboxId = `${id}-listbox`;

  const selectedOption = useMemo(() => {
    const lower = value.toLowerCase();
    return options.find((opt) => opt.value.toLowerCase() === lower) || options[0];
  }, [options, value]);

  const filteredOptions = useMemo(() => {
    const normQ = normalizeSearchText(filterQuery);
    if (!normQ) return options;
    const tokens = normQ.split(' ');
    return options.filter((opt) => {
      const hay = normalizeSearchText(opt.label);
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [options, filterQuery]);

  const isFiltered = value !== 'All';

  const closePopover = useCallback((returnFocus = false) => {
    setIsOpen(false);
    setFilterQuery('');
    if (returnFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openPopover = useCallback(() => {
    if (triggerRef.current && typeof window !== 'undefined') {
      const rect = triggerRef.current.getBoundingClientRect();
      const popoverWidth = Math.min(288, window.innerWidth - 32);
      setAlignRight(rect.left + popoverWidth > window.innerWidth - 16);
    }
    const selectedIdx = options.findIndex(
      (opt) => opt.value.toLowerCase() === value.toLowerCase()
    );
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : 0);
    setFilterQuery('');
    setIsOpen(true);
  }, [options, value]);

  useEffect(() => {
    if (!isOpen) return;

    searchInputRef.current?.focus({ preventScroll: true });

    const handlePointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        closePopover(false);
      }
    };

    const handleResize = () => {
      if (!triggerRef.current || typeof window === 'undefined') return;
      const rect = triggerRef.current.getBoundingClientRect();
      const popoverWidth = Math.min(288, window.innerWidth - 32);
      setAlignRight(rect.left + popoverWidth > window.innerWidth - 16);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [isOpen, closePopover]);

  useEffect(() => {
    if (!isOpen) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [isOpen, highlightedIndex]);

  useEffect(() => {
    if (isOpen) {
      setHighlightedIndex(0);
    }
  }, [filterQuery, isOpen]);

  const handleSelectOption = (nextValue: string) => {
    onChange(nextValue);
    closePopover(true);
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (isOpen) {
        closePopover(true);
      } else {
        openPopover();
      }
    }
  };

  const handlePanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePopover(true);
      return;
    }

    if (filteredOptions.length === 0) {
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev < filteredOptions.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : filteredOptions.length - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setHighlightedIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setHighlightedIndex(filteredOptions.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = filteredOptions[highlightedIndex] || filteredOptions[0];
      if (chosen) {
        handleSelectOption(chosen.value);
      }
    }
  };

  const triggerText = selectedOption?.value === 'All' ? allLabel : selectedOption?.label || allLabel;
  const triggerCount = selectedOption?.count ?? 0;

  return (
    <div ref={containerRef} className="relative w-full sm:w-auto sm:min-w-[168px]">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        onClick={() => (isOpen ? closePopover(false) : openPopover())}
        onKeyDown={handleTriggerKeyDown}
        className={`w-full min-h-[42px] flex items-center justify-between gap-2 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C]/30 focus-visible:border-[#C93B2C] ${
          isFiltered
            ? 'bg-[#FFF7F4] border-[#C93B2C]/45 text-[#43423E]'
            : 'bg-white border-[#EFE7E2] hover:border-[#DFD2CA] text-[#43423E]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {icon === 'category' ? (
            <Tag
              className={`w-3.5 h-3.5 shrink-0 ${
                isFiltered ? 'text-[#C93B2C]' : 'text-[#F46353]'
              }`}
              aria-hidden="true"
            />
          ) : (
            <SlidersHorizontal
              className={`w-3.5 h-3.5 shrink-0 ${
                isFiltered ? 'text-[#C93B2C]' : 'text-[#6B6862]'
              }`}
              aria-hidden="true"
            />
          )}
          <span className="truncate">{triggerText}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          <span
            className={`text-[11px] font-medium tabular-nums px-1.5 py-0.5 rounded-md ${
              isFiltered ? 'bg-[#FCECE5] text-[#C93B2C]' : 'bg-[#FFF7F4] text-[#6B6862]'
            }`}
          >
            {triggerCount}
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#6B6862] transition-transform duration-150 ${
              isOpen ? 'rotate-180 text-[#C93B2C]' : ''
            }`}
            aria-hidden="true"
          />
        </span>
      </button>

      {isOpen && (
        <div
          onKeyDown={handlePanelKeyDown}
          className={`absolute top-full mt-2 z-40 w-[min(18rem,calc(100vw-2rem))] bg-white border border-[#EFE7E2] rounded-2xl shadow-xl overflow-hidden ${
            alignRight ? 'right-0' : 'left-0'
          }`}
        >
          <div className="p-2.5 bg-[#FFF7F4] border-b border-[#EFE7E2]">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-[#6B6862] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                inputMode="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                aria-controls={listboxId}
                className="w-full min-h-[38px] bg-white border border-[#EFE7E2] rounded-xl pl-8 pr-8 text-xs font-medium text-[#43423E] placeholder:text-[#6B6862] focus:outline-hidden focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20"
              />
              {filterQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterQuery('');
                    searchInputRef.current?.focus({ preventScroll: true });
                  }}
                  aria-label="Clear filter search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg text-[#6B6862] hover:text-[#43423E] hover:bg-[#FCECE5] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div
            id={listboxId}
            role="listbox"
            aria-label={label}
            className="max-h-60 overflow-y-auto overscroll-contain touch-pan-y p-1.5 space-y-0.5"
          >
            {filteredOptions.length > 0 ? (
              filteredOptions.map((opt, idx) => {
                const isSelected = opt.value.toLowerCase() === value.toLowerCase();
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={opt.value}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelectOption(opt.value)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#FCECE5] text-[#C93B2C] font-semibold'
                        : isHighlighted
                        ? 'bg-[#FFF7F4] text-[#43423E] font-medium'
                        : 'text-[#43423E] hover:bg-[#FFF7F4]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Check
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? 'text-[#C93B2C] opacity-100' : 'opacity-0'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{opt.label}</span>
                    </span>
                    <span
                      className={`text-[11px] tabular-nums shrink-0 ${
                        isSelected ? 'text-[#C93B2C] font-semibold' : 'text-[#6B6862]'
                      }`}
                    >
                      {opt.count}
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-6 text-center space-y-2">
                <p className="text-xs font-medium text-[#6B6862]">{emptyMessage}</p>
                <button
                  type="button"
                  onClick={() => {
                    setFilterQuery('');
                    searchInputRef.current?.focus({ preventScroll: true });
                  }}
                  className="text-xs font-semibold text-[#C93B2C] hover:text-[#B03022] underline cursor-pointer"
                >
                  Clear search
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const ProductGridComponent: React.FC<ProductGridProps> = ({
  products,
  meta,
  searchQuery,
  cartBaseQtyByProductId,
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
      const stockQty = Number.isFinite(Number(p.currentStock))
        ? Math.max(0, Number(p.currentStock))
        : 0;
      active.push({
        product: p,
        normName,
        nameTokens: normName ? normName.split(' ') : [],
        normBrand,
        normCategory,
        combined,
        inStock: stockQty > 0,
        stockQty,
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
      }

      // Default / featured and stock-first ranking (and tie-breaker for price sorts):
      // in-stock first, then stock quantity descending, then alphabetical
      if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
      if (b.stockQty !== a.stockQty) return b.stockQty - a.stockQty;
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

  const categoryOptions = useMemo<FilterOption[]>(
    () =>
      categories.map((cat) => ({
        value: cat,
        label: cat === 'All' ? 'All Categories' : cat,
        count: cat === 'All' ? indexedProducts.length : categoryCounts.get(cat) || 0,
      })),
    [categories, categoryCounts, indexedProducts.length]
  );

  const brandOptions = useMemo<FilterOption[]>(
    () =>
      brands.map((brand) => ({
        value: brand,
        label: brand === 'All' ? 'All Brands' : brand,
        count: brand === 'All' ? categoryTotal : brandCounts.get(brand) || 0,
      })),
    [brands, brandCounts, categoryTotal]
  );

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

        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#43423E] tracking-tight whitespace-nowrap truncate">
              {selectedCategory === 'All' ? 'Shop All' : selectedCategory}
            </h2>
            <span className="text-xs sm:text-sm text-[#6B6862] tabular-nums whitespace-nowrap">
              {filteredProducts.length} {filteredProducts.length === 1 ? 'item' : 'items'}
            </span>
          </div>

          {/* Searchable Category, Searchable Brand & Sort Toolbar */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 sm:gap-2.5">
            <SearchableFilterSelect
              id="category-filter"
              label="Filter by Category"
              allLabel="All Categories"
              searchPlaceholder="Search categories..."
              emptyMessage="No matching categories"
              value={selectedCategory}
              options={categoryOptions}
              icon="category"
              onChange={setSelectedCategory}
            />

            {brands.length > 2 && (
              <SearchableFilterSelect
                id="brand-filter"
                label="Filter by Brand"
                allLabel="All Brands"
                searchPlaceholder="Search brands..."
                emptyMessage="No matching brands"
                value={selectedBrand}
                options={brandOptions}
                icon="brand"
                onChange={setSelectedBrand}
              />
            )}

            {/* Sort Dropdown */}
            <div
              className={`relative sm:w-auto sm:min-w-[162px] ${
                brands.length > 2 ? 'col-span-2 sm:col-span-1' : ''
              }`}
            >
              <label htmlFor="sort-select" className="sr-only">
                Sort products
              </label>
              <select
                id="sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="w-full min-h-[42px] bg-white border border-[#EFE7E2] hover:border-[#DFD2CA] rounded-xl px-3 pr-8 text-xs font-semibold text-[#43423E] focus:outline-hidden focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors cursor-pointer appearance-none truncate"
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
          {displayedProducts.map((p, idx) => {
            const existingBaseInCart =
              (cartBaseQtyByProductId?.get(p.id) || 0) +
              (p.productId && p.productId !== p.id
                ? cartBaseQtyByProductId?.get(p.productId) || 0
                : 0);
            return (
              <ProductCard
                key={p.id}
                product={p}
                isAboveFold={idx < 4}
                existingBaseInCart={existingBaseInCart}
                onAddToCart={onAddToCart}
                onSelectProduct={onSelectProduct}
              />
            );
          })}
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
