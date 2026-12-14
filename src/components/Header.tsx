import React from 'react';
import { ShoppingBag, Search, Phone, MapPin, Store } from 'lucide-react';
import type { StorefrontMeta } from '../types/storefront';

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
  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs">
      {/* Top Announcement Bar */}
      <div className="bg-emerald-900 text-emerald-50 text-xs py-1.5 px-4 font-medium flex items-center justify-between">
        <div className="flex items-center gap-4 overflow-hidden text-ellipsis whitespace-nowrap">
          <span className="flex items-center gap-1">
            <Store className="w-3.5 h-3.5 text-emerald-400" />
            {meta?.shopName || 'CareMart Superstore & Pharmacy'}
          </span>
          {meta?.phone && (
            <span className="hidden sm:flex items-center gap-1">
              <Phone className="w-3.5 h-3.5 text-emerald-400" />
              {meta.phone}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 text-emerald-200">
          <span className="bg-emerald-800 text-emerald-100 px-2 py-0.5 rounded-full text-[11px] font-semibold">
            Cash on Delivery Available
          </span>
        </div>
      </div>

      {/* Main Navigation Bar */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Brand Logo */}
        <div className="flex items-center gap-2.5 cursor-pointer" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
          <div className="w-10 h-10 rounded-xl bg-emerald-600 flex items-center justify-center text-white font-bold text-xl shadow-md shadow-emerald-600/20">
            CM
          </div>
          <div>
            <span className="font-bold text-lg text-slate-900 tracking-tight block leading-none">
              {meta?.shopName || 'CareMart'}
            </span>
            <span className="text-xs text-slate-500 font-medium">Online Storefront</span>
          </div>
        </div>

        {/* Search Bar */}
        <div className="flex-1 max-w-xl hidden md:block">
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search diapers, wipes, personal care, drinks..."
              className="w-full bg-slate-100/80 border border-slate-200 rounded-xl pl-10 pr-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 transition-all"
            />
          </div>
        </div>

        {/* Bag / Cart Trigger */}
        <div className="flex items-center gap-3">
          <button
            onClick={onOpenCart}
            className="relative flex items-center gap-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium px-4 py-2.5 rounded-xl shadow-sm shadow-emerald-600/20 transition-all active:scale-95"
            aria-label="Shopping Bag"
          >
            <ShoppingBag className="w-5 h-5" />
            <span className="hidden sm:inline text-sm">Bag</span>
            {cartCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 bg-amber-500 text-white text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center shadow-xs animate-pulse">
                {cartCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Mobile Search Bar */}
      <div className="px-4 pb-3 md:hidden">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search products..."
            className="w-full bg-slate-100 border border-slate-200 rounded-xl pl-10 pr-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
          />
        </div>
      </div>
    </header>
  );
};
