import React, { useState } from 'react';
import { ShoppingBag, Search, Phone, X, ShieldCheck } from 'lucide-react';
import type { StorefrontMeta } from '../types/storefront';
import { computeStorefrontDeliverySummary } from './CheckoutModal';

interface HeaderProps {
  meta: StorefrontMeta | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  cartCount: number;
  onOpenCart: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  meta,
  searchQuery,
  onSearchChange,
  cartCount,
  onOpenCart,
}) => {
  const [logoFailed, setLogoFailed] = useState(false);

  const { deliveryFeeSetting, freeThreshold } = computeStorefrontDeliverySummary(0, meta);
  const deliveryMessage =
    deliveryFeeSetting === 0
      ? 'Free delivery on all orders'
      : freeThreshold !== undefined
      ? `Free delivery over Rs. ${freeThreshold.toLocaleString()}`
      : `Delivery Rs. ${deliveryFeeSetting.toLocaleString()}`;

  const brandName = meta?.shopName || 'Hifazat Kids & Hygiene Care';

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-[#EFE7E2]">
      {/* Slim single-line Warm Charcoal announcement bar */}
      <div className="bg-[#43423E] text-white text-[11px] sm:text-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0 truncate font-medium">
            <span className="truncate">Cash on Delivery available</span>
            <span aria-hidden="true" className="text-[#F4A881] shrink-0">·</span>
            <span className="truncate text-[#FCECE5]">{deliveryMessage}</span>
          </div>
          {meta?.phone && (
            <a
              href={`tel:${meta.phone.replace(/\s+/g, '')}`}
              className="hidden sm:inline-flex items-center gap-1.5 text-white hover:text-[#FCECE5] transition-colors whitespace-nowrap shrink-0 font-medium"
            >
              <Phone className="w-3.5 h-3.5 text-[#F4A881]" />
              <span className="tabular-nums">{meta.phone}</span>
            </a>
          )}
        </div>
      </div>

      {/* Main Navigation Row */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 sm:gap-8">
        {/* Brand Logo */}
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

        {/* Desktop Search Bar */}
        <div className="flex-1 max-w-xl hidden md:block">
          <div className="relative">
            <Search
              className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6862] pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search diapers, wipes, baby care, hygiene..."
              aria-label="Search products"
              className="w-full min-h-[42px] bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl pl-10 pr-10 py-2 text-sm text-[#43423E] placeholder:text-[#6B6862] focus:outline-hidden focus:bg-white focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#6B6862] hover:text-[#43423E] hover:bg-[#FCECE5] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Cart / Bag Trigger */}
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

      {/* Compact Mobile Search Bar */}
      <div className="px-4 pb-2.5 md:hidden">
        <div className="relative">
          <Search
            className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6862] pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search baby care, diapers, wipes..."
            aria-label="Search products"
            className="w-full min-h-[42px] bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl pl-10 pr-10 py-2 text-sm text-[#43423E] placeholder:text-[#6B6862] focus:outline-hidden focus:bg-white focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#6B6862] hover:text-[#43423E] hover:bg-[#FCECE5] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
