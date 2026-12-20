import React, { useState, useEffect, useRef, useMemo, memo } from 'react';
import { Package, Plus, Check, Minus } from 'lucide-react';
import type { StorefrontCatalogItem, StorefrontPackagingOption } from '../types/storefront';

export interface ProductUnitOption {
  unitName: string;
  conversionQty: number;
  salePrice: number;
}

export function buildProductUnitsList(product: StorefrontCatalogItem): ProductUnitOption[] {
  const baseUnit = product.baseUnit || product.unit || 'Piece';
  const basePrice = Number(product.salePrice) || 0;
  const validPkgs: StorefrontPackagingOption[] = (product.packagingUnits || []).filter(
    (p) => p && p.unitName && Number(p.conversionQty) > 0 && p.allowSale !== false
  );
  return [
    {
      unitName: baseUnit,
      conversionQty: 1,
      salePrice: basePrice,
    },
    ...validPkgs.map((p) => ({
      unitName: p.unitName,
      conversionQty: Number(p.conversionQty),
      salePrice: Number(p.salePrice) > 0 ? Number(p.salePrice) : basePrice * Number(p.conversionQty),
    })),
  ];
}

interface ProductCardProps {
  product: StorefrontCatalogItem;
  isAboveFold?: boolean;
  onAddToCart: (
    product: StorefrontCatalogItem,
    selectedUnit: string,
    conversionFactor: number,
    unitPrice: number,
    qty: number
  ) => void;
  onSelectProduct?: (product: StorefrontCatalogItem) => void;
}

const ProductCardComponent: React.FC<ProductCardProps> = ({
  product,
  isAboveFold = false,
  onAddToCart,
  onSelectProduct,
}) => {

  const unitsList = useMemo(() => buildProductUnitsList(product), [product]);

  const [selectedUnitIdx, setSelectedUnitIdx] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [addedAnim, setAddedAnim] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const addedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setImgFailed(false);
  }, [product.image]);

  useEffect(() => {
    return () => {
      if (addedTimerRef.current) {
        clearTimeout(addedTimerRef.current);
      }
    };
  }, []);

  const activeUnit = unitsList[selectedUnitIdx] || unitsList[0];
  const currentStock = Number(product.currentStock) || 0;
  const isOutOfStock = currentStock <= 0;
  const isLowStock = !isOutOfStock && currentStock <= 5;

  const maxAllowedUnits = Math.floor(currentStock / activeUnit.conversionQty);
  const effectiveMax = Math.max(0, maxAllowedUnits);

  const handleAdd = () => {
    if (isOutOfStock || effectiveMax <= 0) return;
    const qtyToAdd = Math.min(Math.max(1, quantity), effectiveMax);
    onAddToCart(
      product,
      activeUnit.unitName,
      activeUnit.conversionQty,
      activeUnit.salePrice,
      qtyToAdd
    );
    setAddedAnim(true);
    if (addedTimerRef.current) clearTimeout(addedTimerRef.current);
    addedTimerRef.current = setTimeout(() => {
      setAddedAnim(false);
      addedTimerRef.current = null;
    }, 1200);
  };

  const metaParts = [product.brand, product.category].filter(Boolean);
  const imageAlt = product.brand ? `${product.name} by ${product.brand}` : product.name;

  return (
    <article
      className={`bg-white rounded-2xl border border-[#EFE7E2] hover:border-[#DFD2CA] transition-colors flex flex-col overflow-hidden h-full min-w-0 ${
        !isAboveFold ? 'product-card-deferred' : ''
      }`}
    >
      {/* Aspect-square image container (CLS = 0) */}
      <div className="relative aspect-square w-full bg-[#FFF7F4] overflow-hidden flex items-center justify-center">
        {onSelectProduct ? (
          <button
            type="button"
            onClick={() => onSelectProduct(product)}
            aria-label={`View details for ${product.name}`}
            className="w-full h-full flex items-center justify-center cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#C93B2C]"
          >
            {product.image && !imgFailed ? (
              <img
                src={product.image}
                alt={imageAlt}
                loading={isAboveFold ? 'eager' : 'lazy'}
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className={`w-full h-full object-contain p-3 sm:p-4 transition-transform duration-200 ${
                  isOutOfStock ? 'opacity-60' : 'hover:scale-[1.03]'
                }`}
              />
            ) : (
              <div className="flex flex-col items-center justify-center text-[#6B6862] p-4 text-center">
                <Package className="w-10 h-10 stroke-[1.5] mb-1.5 text-[#F46353]/65" />
                <span className="text-[11px] font-medium text-[#6B6862] line-clamp-1">
                  {product.brand || 'Hifazat Care'}
                </span>
              </div>
            )}
          </button>
        ) : product.image && !imgFailed ? (
          <img
            src={product.image}
            alt={imageAlt}
            loading={isAboveFold ? 'eager' : 'lazy'}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className={`w-full h-full object-contain p-3 sm:p-4 transition-transform duration-200 ${
              isOutOfStock ? 'opacity-60' : 'hover:scale-[1.03]'
            }`}
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-[#6B6862] p-4 text-center">
            <Package className="w-10 h-10 stroke-[1.5] mb-1.5 text-[#F46353]/65" />
            <span className="text-[11px] font-medium text-[#6B6862] line-clamp-1">
              {product.brand || 'Hifazat Care'}
            </span>
          </div>
        )}

        {/* Restrained urgency badge ONLY for low stock or out-of-stock */}
        {isOutOfStock ? (
          <span className="pointer-events-none absolute top-2.5 left-2.5 bg-[#43423E] text-white text-[11px] font-semibold px-2 py-0.5 rounded-md">
            Out of stock
          </span>
        ) : isLowStock ? (
          <span className="pointer-events-none absolute top-2.5 left-2.5 bg-[#FEF3C7] text-[#8A4B08] border border-[#F59E0B]/30 text-[11px] font-semibold px-2 py-0.5 rounded-md tabular-nums">
            Only {currentStock} left
          </span>
        ) : null}
      </div>

      {/* Product Body */}
      <div className="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-2.5 sm:gap-3">
        <div className="space-y-1">
          {metaParts.length > 0 && (
            <p className="text-[11px] sm:text-xs font-medium text-[#6B6862] truncate">
              {metaParts.join(' · ')}
            </p>
          )}
          <h3 className="font-display font-semibold text-[#43423E] text-sm sm:text-[15px] leading-snug line-clamp-2 min-h-[2.5em]">
            {onSelectProduct ? (
              <button
                type="button"
                onClick={() => onSelectProduct(product)}
                className="w-full text-left cursor-pointer hover:text-[#C93B2C] transition-colors rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-1"
              >
                {product.name}
              </button>
            ) : (
              product.name
            )}
          </h3>
        </div>

        {/* Price, Unit Selector & Primary CTA */}
        <div className="space-y-2.5 pt-1">
          <div className="flex items-baseline justify-between gap-2 flex-wrap">
            <span className="font-display text-base sm:text-lg font-bold text-[#43423E] tabular-nums">
              Rs. {activeUnit.salePrice.toLocaleString()}
            </span>
            <span className="text-[11px] sm:text-xs text-[#6B6862] truncate">
              / {activeUnit.unitName}
            </span>
          </div>

          {unitsList.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              {unitsList.map((u, idx) => {
                const isSelected = selectedUnitIdx === idx;
                return (
                  <button
                    key={u.unitName}
                    type="button"
                    onClick={() => {
                      setSelectedUnitIdx(idx);
                      setQuantity(1);
                    }}
                    className={`min-h-[30px] text-[11px] sm:text-xs px-2.5 py-1 rounded-full font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] ${
                      isSelected
                        ? 'bg-[#FCECE5] text-[#C93B2C] border border-[#C93B2C]/50 font-semibold'
                        : 'bg-white text-[#43423E] border border-[#EFE7E2] hover:bg-[#FFF7F4]'
                    }`}
                  >
                    {u.unitName}
                  </button>
                );
              })}
            </div>
          )}

          {/* Thumb-friendly Qty + Full-width #C93B2C Add CTA */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-0.5">
            {!isOutOfStock && effectiveMax > 1 && (
              <div className="flex items-center justify-between border border-[#EFE7E2] rounded-xl bg-[#FFF7F4] overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  disabled={quantity <= 1}
                  aria-label="Decrease quantity"
                  className="w-9 h-[42px] flex items-center justify-center text-[#43423E] hover:bg-[#FCECE5] disabled:opacity-35 transition-colors cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-7 text-center text-xs sm:text-sm font-bold text-[#43423E] tabular-nums">
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(effectiveMax, q + 1))}
                  disabled={quantity >= effectiveMax}
                  aria-label="Increase quantity"
                  className="w-9 h-[42px] flex items-center justify-center text-[#43423E] hover:bg-[#FCECE5] disabled:opacity-35 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleAdd}
              disabled={isOutOfStock || effectiveMax <= 0}
              className={`w-full flex-1 flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl font-semibold text-sm transition-colors whitespace-nowrap ${
                isOutOfStock || effectiveMax <= 0
                  ? 'bg-[#EFE7E2] text-[#6B6862] cursor-not-allowed'
                  : addedAnim
                  ? 'bg-[#1E7E4E] text-white cursor-pointer'
                  : 'bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] text-white cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-1'
              }`}
            >
              {isOutOfStock || effectiveMax <= 0 ? (
                <span>Sold Out</span>
              ) : addedAnim ? (
                <>
                  <Check className="w-4 h-4 stroke-[2.5]" />
                  <span>Added</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>Add</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
};

export const ProductCard = memo(ProductCardComponent);
