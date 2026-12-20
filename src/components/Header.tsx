import React, { useState, useRef, useEffect, useMemo, useDeferredValue } from 'react';
import { ShoppingBag, Search, Phone, X, ShieldCheck, Tag, Sparkles, Package } from 'lucide-react';
import type { StorefrontCatalogItem, StorefrontMeta } from '../types/storefront';
import { computeStorefrontDeliverySummary } from './CheckoutModal';

interface HeaderProps {
  meta: StorefrontMeta | null;
  catalog: StorefrontCatalogItem[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  cartCount: number;
  onOpenCart: () => void;
  onOpenOrderTracker: () => void;
}

function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface SearchSuggestionItem {
  id: string;
  type: 'product' | 'brand' | 'category';
  title: string;
  subtitle?: string;
  price?: number;
  unit?: string;
  inStock: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  meta,
  catalog,
  searchQuery,
  onSearchChange,
  cartCount,
  onOpenCart,
  onOpenOrderTracker,
}) => {
  const [logoFailed, setLogoFailed] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [dropdownMaxHeight, setDropdownMaxHeight] = useState<number | null>(null);
  const desktopContainerRef = useRef<HTMLDivElement>(null);
  const mobileContainerRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const bodyScrollLockRef = useRef<{ overflow: string; overscrollBehaviorY: string } | null>(null);

  const deferredQuery = useDeferredValue(searchQuery);

  const { deliveryFeeSetting, freeThreshold } = computeStorefrontDeliverySummary(0, meta);
  const deliveryMessage =
    deliveryFeeSetting === 0
      ? 'Free delivery on all orders'
      : freeThreshold !== undefined
      ? `Free delivery over Rs. ${freeThreshold.toLocaleString()}`
      : `Delivery Rs. ${deliveryFeeSetting.toLocaleString()}`;

  const brandName = meta?.shopName || 'Hifazat Kids & Hygiene Care';

  const popularCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of catalog) {
      if (p.isActive && p.category) {
        counts.set(p.category, (counts.get(p.category) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([cat]) => cat);
  }, [catalog]);

  const suggestions = useMemo<SearchSuggestionItem[]>(() => {
    const trimmed = deferredQuery.trim();
    const normQ = normalizeSearchText(trimmed);
    const queryTokens = normQ ? normQ.split(' ') : [];

    const activeProducts = catalog.filter((p) => p.isActive);

    if (queryTokens.length === 0) {
      return activeProducts.slice(0, 6).map((p) => ({
        id: p.id,
        type: 'product' as const,
        title: p.name,
        subtitle: [p.brand, p.category].filter(Boolean).join(' · '),
        price: Number(p.salePrice) || 0,
        unit: p.baseUnit || p.unit || 'Piece',
        inStock: (Number(p.currentStock) || 0) > 0,
      }));
    }

    const matchingBrands = new Set<string>();
    const matchingCategories = new Set<string>();
    for (const p of activeProducts) {
      if (p.brand && normalizeSearchText(p.brand).includes(normQ)) {
        matchingBrands.add(p.brand);
      }
      if (p.category && normalizeSearchText(p.category).includes(normQ)) {
        matchingCategories.add(p.category);
      }
    }

    const brandCategoryItems: SearchSuggestionItem[] = [];
    for (const cat of matchingCategories) {
      if (brandCategoryItems.length < 2) {
        brandCategoryItems.push({
          id: `cat-${cat}`,
          type: 'category',
          title: cat,
          subtitle: 'Category',
          inStock: true,
        });
      }
    }
    for (const b of matchingBrands) {
      if (brandCategoryItems.length < 2) {
        brandCategoryItems.push({
          id: `brand-${b}`,
          type: 'brand',
          title: b,
          subtitle: 'Brand',
          inStock: true,
        });
      }
    }

    const scoredProducts: { product: StorefrontCatalogItem; score: number }[] = [];
    for (const p of activeProducts) {
      const normName = normalizeSearchText(p.name || '');
      const normBrand = normalizeSearchText(p.brand || '');
      const normCategory = normalizeSearchText(p.category || '');
      const combined = `${normName} ${normBrand} ${normCategory}`;

      let allMatch = true;
      let tokenScore = 0;
      for (const tok of queryTokens) {
        if (!combined.includes(tok)) {
          allMatch = false;
          break;
        }
        if (normName.includes(tok)) tokenScore += 25;
        else tokenScore += 10;
      }
      if (!allMatch) continue;

      let score = tokenScore;
      if (normName.includes(normQ)) score += 100;
      scoredProducts.push({ product: p, score });
    }

    scoredProducts.sort((a, b) => {
      const aStock = (Number(a.product.currentStock) || 0) > 0 ? 1 : 0;
      const bStock = (Number(b.product.currentStock) || 0) > 0 ? 1 : 0;
      if (aStock !== bStock) return bStock - aStock;
      return b.score - a.score;
    });

    const productItems: SearchSuggestionItem[] = scoredProducts.slice(0, 6).map(({ product: p }) => ({
      id: p.id,
      type: 'product',
      title: p.name,
      subtitle: [p.brand, p.category].filter(Boolean).join(' · '),
      price: Number(p.salePrice) || 0,
      unit: p.baseUnit || p.unit || 'Piece',
      inStock: (Number(p.currentStock) || 0) > 0,
    }));

    return [...brandCategoryItems, ...productItems].slice(0, 6);
  }, [catalog, deferredQuery]);

  const showPopularCategories = searchQuery.trim().length === 0 && popularCategories.length > 0;
  const isDropdownVisible = isFocused && (suggestions.length > 0 || showPopularCategories);

  const restoreBodyScroll = () => {
    if (!bodyScrollLockRef.current) return;
    document.body.style.overflow = bodyScrollLockRef.current.overflow;
    document.body.style.overscrollBehaviorY = bodyScrollLockRef.current.overscrollBehaviorY;
    bodyScrollLockRef.current = null;
  };

  useEffect(() => {
    if (!isDropdownVisible) {
      setDropdownMaxHeight(null);
      restoreBodyScroll();
      return;
    }

    const isMobileViewport = () =>
      typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;

    const updateDropdownLayout = () => {
      if (typeof window === 'undefined') return;
      const mobile = isMobileViewport();
      const activeContainer = mobile ? mobileContainerRef.current : desktopContainerRef.current;
      if (activeContainer) {
        const rect = activeContainer.getBoundingClientRect();
        const vv = window.visualViewport;
        const viewportBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
        const available = Math.floor(viewportBottom - rect.bottom - 12);
        const cap = mobile ? 360 : 320;
        setDropdownMaxHeight(Math.max(140, Math.min(cap, available)));
      }

      if (mobile && !bodyScrollLockRef.current) {
        bodyScrollLockRef.current = {
          overflow: document.body.style.overflow,
          overscrollBehaviorY: document.body.style.overscrollBehaviorY,
        };
        document.body.style.overflow = 'hidden';
        document.body.style.overscrollBehaviorY = 'contain';
      } else if (!mobile && bodyScrollLockRef.current) {
        restoreBodyScroll();
      }
    };

    updateDropdownLayout();
    window.addEventListener('resize', updateDropdownLayout);
    window.visualViewport?.addEventListener('resize', updateDropdownLayout);
    window.visualViewport?.addEventListener('scroll', updateDropdownLayout);

    return () => {
      window.removeEventListener('resize', updateDropdownLayout);
      window.visualViewport?.removeEventListener('resize', updateDropdownLayout);
      window.visualViewport?.removeEventListener('scroll', updateDropdownLayout);
      restoreBodyScroll();
    };
  }, [isDropdownVisible]);

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [searchQuery]);

  useEffect(() => {
    if (isDropdownVisible && highlightedIndex >= 0) {
      const mobile =
        typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
      const key = `${mobile ? 'mobile' : 'desktop'}-${highlightedIndex}`;
      optionRefs.current[key]?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [isDropdownVisible, highlightedIndex]);

  const scrollToResults = () => {
    restoreBodyScroll();
    (document.activeElement as HTMLElement | null)?.blur();
    requestAnimationFrame(() => {
      const resultsEl = document.getElementById('catalog-results');
      if (resultsEl) {
        resultsEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  const handleSelectSuggestion = (item: SearchSuggestionItem) => {
    onSearchChange(item.title);
    setIsFocused(false);
    setHighlightedIndex(-1);
    scrollToResults();
  };

  useEffect(() => {
    const handlePointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      const isInsideDesktop = desktopContainerRef.current?.contains(target);
      const isInsideMobile = mobileContainerRef.current?.contains(target);
      if (!isInsideDesktop && !isInsideMobile) {
        setIsFocused(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDownOutside);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside);
    };
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isFocused || suggestions.length === 0) {
      if (e.key === 'Enter') {
        setIsFocused(false);
        scrollToResults();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
        handleSelectSuggestion(suggestions[highlightedIndex]);
      } else {
        setIsFocused(false);
        scrollToResults();
      }
    } else if (e.key === 'Escape') {
      setIsFocused(false);
      setHighlightedIndex(-1);
    }
  };

  const renderDropdownContent = (variant: 'desktop' | 'mobile') => {
    if (!isDropdownVisible) return null;

    return (
      <div
        id={`search-suggestions-listbox-${variant}`}
        role="listbox"
        style={dropdownMaxHeight ? { maxHeight: `${dropdownMaxHeight}px` } : undefined}
        className="absolute left-0 right-0 top-full mt-2 bg-white border border-[#EFE7E2] rounded-2xl shadow-xl max-h-[min(22rem,calc(100dvh-13rem))] md:max-h-80 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y z-50 animate-in fade-in-50 duration-150"
      >
        {showPopularCategories && (
          <div className="p-3 bg-[#FFF7F4] border-b border-[#EFE7E2] space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#6B6862]">
              <Sparkles className="w-3.5 h-3.5 text-[#F46353]" /> Popular Categories
            </div>
            <div className="flex flex-wrap gap-1.5">
              {popularCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    handleSelectSuggestion({
                      id: `pop-${cat}`,
                      type: 'category',
                      title: cat,
                      inStock: true,
                    });
                  }}
                  className="min-h-[36px] text-xs font-semibold px-3 py-1.5 rounded-full bg-white text-[#43423E] border border-[#EFE7E2] hover:bg-[#FCECE5] hover:text-[#C93B2C] hover:border-[#C93B2C]/40 transition-colors cursor-pointer"
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>
        )}

        {suggestions.length > 0 && (
          <div className="py-1.5">
            {searchQuery.trim().length > 0 && (
              <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#6B6862]">
                Suggestions ({suggestions.length})
              </div>
            )}
            {suggestions.map((item, idx) => {
              const isSelected = idx === highlightedIndex;
              return (
                <div
                  key={item.id}
                  ref={(el) => {
                    optionRefs.current[`${variant}-${idx}`] = el;
                  }}
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => handleSelectSuggestion(item)}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  className={`min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    isSelected ? 'bg-[#FFF7F4] text-[#C93B2C]' : 'hover:bg-[#FFF7F4] text-[#43423E]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-[#FCECE5] text-[#F46353] flex items-center justify-center shrink-0">
                      {item.type === 'category' ? (
                        <Tag className="w-3.5 h-3.5" />
                      ) : item.type === 'brand' ? (
                        <ShieldCheck className="w-3.5 h-3.5" />
                      ) : (
                        <Search className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate leading-snug">{item.title}</p>
                      {item.subtitle && (
                        <p className="text-[11px] text-[#6B6862] truncate">{item.subtitle}</p>
                      )}
                    </div>
                  </div>

                  {item.price !== undefined && (
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span className="text-xs sm:text-sm font-bold text-[#43423E]">
                        Rs. {item.price.toLocaleString()}
                      </span>
                      {!item.inStock && (
                        <span className="text-[10px] bg-[#43423E] text-white font-medium px-1.5 py-0.5 rounded">
                          Sold Out
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-[#EFE7E2]">
      <div className="bg-[#43423E] text-white text-[11px] sm:text-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0 truncate font-medium">
            <span className="truncate">Cash on Delivery available</span>
            <span aria-hidden="true" className="text-[#F4A881] shrink-0">·</span>
            <span className="truncate text-[#FCECE5]">{deliveryMessage}</span>
          </div>
          {meta?.phone && (
            <div className="flex items-center gap-3 shrink-0">
              <a
                href={`tel:${meta.phone.replace(/\s+/g, '')}`}
                className="hidden sm:inline-flex items-center gap-1.5 text-white hover:text-[#FCECE5] transition-colors whitespace-nowrap font-medium"
              >
                <Phone className="w-3.5 h-3.5 text-[#F4A881]" />
                <span className="tabular-nums">{meta.phone}</span>
              </a>
            </div>
          )}
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 sm:gap-8">
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="flex items-center shrink-0 cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-2 rounded-lg"
          aria-label={brandName}
        >
          {!logoFailed ? (
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <span className="w-[42px] h-[42px] sm:w-[46px] sm:h-[46px] overflow-hidden shrink-0 block">
                <img
                  src="/Hifazat-Logo.svg"
                  alt=""
                  aria-hidden="true"
                  width={46}
                  height={63}
                  decoding="async"
                  onError={() => setLogoFailed(true)}
                  className="w-full h-full object-cover object-top block"
                />
              </span>
              <span className="flex flex-col items-start leading-none">
                <span className="font-display font-extrabold text-[20px] sm:text-[22px] tracking-tight text-[#43423E]">
                  Hifazat
                </span>
                <span className="text-[10px] sm:text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#6B6862] mt-1">
                  Kids &amp; Hygiene Care
                </span>
              </span>
            </span>
          ) : (
            <span className="flex items-center gap-2 whitespace-nowrap">
              <span className="w-9 h-9 rounded-xl bg-[#FCECE5] border border-[#F46353]/40 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-[#F46353]" />
              </span>
              <span className="font-display font-bold text-lg tracking-tight text-[#43423E]">
                {brandName}
              </span>
            </span>
          )}
        </button>

        <div ref={desktopContainerRef} className="flex-1 max-w-xl hidden md:block relative">
          <div className="relative">
            <Search
              className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6862] pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onFocus={() => setIsFocused(true)}
              onKeyDown={handleKeyDown}
              placeholder="Search diapers, wipes, baby care, hygiene..."
              aria-label="Search products"
              aria-expanded={isDropdownVisible}
              aria-controls="search-suggestions-listbox-desktop"
              className="w-full min-h-[42px] bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl pl-10 pr-10 py-2 text-sm text-[#43423E] placeholder:text-[#6B6862] focus:outline-hidden focus:bg-white focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  setHighlightedIndex(-1);
                }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#6B6862] hover:text-[#43423E] hover:bg-[#FCECE5] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          {renderDropdownContent('desktop')}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenOrderTracker}
            className="inline-flex items-center justify-center gap-1.5 w-[42px] h-[42px] sm:w-auto sm:px-3.5 bg-[#FFF7F4] hover:bg-[#FCECE5] text-[#43423E] border border-[#EFE7E2] text-xs font-semibold rounded-xl transition-colors shrink-0 cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-2"
            aria-label="Track orders and history"
          >
            <Package className="w-4 h-4 text-[#F46353] shrink-0" />
            <span className="hidden sm:inline">Orders</span>
          </button>

          <button
            type="button"
            onClick={onOpenCart}
            className="relative flex items-center justify-center gap-2 min-h-[42px] bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] text-white font-semibold px-4 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-2"
            aria-label={`View shopping bag (${cartCount} items)`}
          >
            <ShoppingBag className="w-[18px] h-[18px] shrink-0" />
            <span className="hidden sm:inline text-sm">Bag</span>
            <span
              className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold tabular-nums ${
                cartCount > 0 ? 'bg-white text-[#C93B2C]' : 'bg-white/20 text-white'
              }`}
            >
              {cartCount}
            </span>
          </button>
        </div>
      </div>

      <div ref={mobileContainerRef} className="px-4 pb-2.5 md:hidden space-y-2 relative">
        <div className="relative">
          <Search
            className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6862] pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            inputMode="search"
            enterKeyHint="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onFocus={() => setIsFocused(true)}
            onKeyDown={handleKeyDown}
            placeholder="Search baby care, diapers, wipes..."
            aria-label="Search products"
            aria-expanded={isDropdownVisible}
            aria-controls="search-suggestions-listbox-mobile"
            className="w-full min-h-[42px] bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl pl-10 pr-10 py-2 text-sm text-[#43423E] placeholder:text-[#6B6862] focus:outline-hidden focus:bg-white focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                setHighlightedIndex(-1);
              }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#6B6862] hover:text-[#43423E] hover:bg-[#FCECE5] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        {renderDropdownContent('mobile')}
      </div>
    </header>
  );
};

export default Header;
