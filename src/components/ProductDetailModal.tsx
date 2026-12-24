import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, Package, Plus, Minus, Check, Share2 } from 'lucide-react';
import type { StorefrontCatalogItem } from '../types/storefront';
import { buildProductUnitsList } from './ProductCard';
import { buildProductImageAlt } from '../lib/productImageAlt';
import { buildProductSlug } from '../lib/productSlug';

interface ProductDetailModalProps {
  isOpen: boolean;
  product: StorefrontCatalogItem | null;
  shareSlug?: string;
  existingBaseInCart: number;
  onClose: () => void;
  onAddToCart: (
    product: StorefrontCatalogItem,
    selectedUnit: string,
    conversionFactor: number,
    unitPrice: number,
    qty: number
  ) => boolean | void;
}

export const ProductDetailModal: React.FC<ProductDetailModalProps> = ({
  isOpen,
  product,
  shareSlug,
  existingBaseInCart,
  onClose,
  onAddToCart,
}) => {
  const [selectedUnitIdx, setSelectedUnitIdx] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [imgFailed, setImgFailed] = useState(false);
  const [addedFeedback, setAddedFeedback] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const addedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearAddedTimer = () => {
    if (addedTimerRef.current) {
      clearTimeout(addedTimerRef.current);
      addedTimerRef.current = null;
    }
  };

  const clearCopiedTimer = () => {
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };

  const productId = product?.id ?? null;

  useEffect(() => {
    return () => {
      clearAddedTimer();
      clearCopiedTimer();
    };
  }, []);

  useEffect(() => {
    clearAddedTimer();
    clearCopiedTimer();
    setSelectedUnitIdx(0);
    setQuantity(1);
    setImgFailed(false);
    setAddedFeedback(false);
    setCopiedLink(false);
  }, [productId, isOpen]);

  useEffect(() => {
    setImgFailed(false);
  }, [product?.image]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const unitsList = useMemo(() => {
    if (!product) return [];
    return buildProductUnitsList(product);
  }, [product]);

  if (!isOpen) return null;

  if (!product || !product.isActive) {
    return (
      <div
        className="fixed inset-0 z-50 overflow-y-auto px-4 py-6 flex items-center justify-center"
        role="dialog"
        aria-modal="true"
        aria-label="Product unavailable"
      >
        <div
          className="fixed inset-0 bg-[#43423E]/60 transition-opacity"
          onClick={onClose}
        />
        <div className="relative bg-white rounded-3xl max-w-md w-full shadow-2xl border border-[#EFE7E2] overflow-hidden z-10 my-auto p-6 sm:p-8 text-center space-y-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product details"
            className="absolute top-3.5 right-3.5 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#6B6862] hover:text-[#43423E] rounded-xl hover:bg-[#FFF7F4] transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C]"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="w-14 h-14 bg-[#FFF7F4] border border-[#EFE7E2] text-[#F46353] rounded-2xl flex items-center justify-center mx-auto">
            <Package className="w-7 h-7 stroke-[1.5]" />
          </div>
          <h2 className="font-display text-lg font-bold text-[#43423E]">
            Product unavailable
          </h2>
          <p className="text-sm text-[#6B6862] leading-relaxed">
            This item is no longer available in the catalog.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] text-white font-semibold px-5 py-2.5 rounded-xl text-sm transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-2"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  const safeUnitIdx = unitsList[selectedUnitIdx] ? selectedUnitIdx : 0;
  const activeUnit = unitsList[safeUnitIdx];
  const currentStock = Number(product.currentStock) || 0;
  const isOutOfStock = currentStock <= 0;
  const isLowStock = !isOutOfStock && currentStock <= 5;
  const baseUnitLabel = product.baseUnit || product.unit || 'units';

  const safeExistingBase = Math.max(0, Number(existingBaseInCart) || 0);
  const remainingBaseStock = Math.max(0, currentStock - safeExistingBase);
  const maxByTotalStock = Math.max(0, Math.floor(currentStock / activeUnit.conversionQty));
  const effectiveMax = Math.max(
    0,
    Math.min(maxByTotalStock, Math.floor(remainingBaseStock / activeUnit.conversionQty))
  );
  const clampedQuantity =
    effectiveMax > 0 ? Math.min(Math.max(1, quantity), effectiveMax) : 0;

  const metaParts = [product.brand, product.category].filter(Boolean);
  const imageAlt = buildProductImageAlt(product);

  const handleSelectUnit = (idx: number) => {
    clearAddedTimer();
    setSelectedUnitIdx(idx);
    setQuantity(1);
    setAddedFeedback(false);
  };

  const handleDecreaseQty = () => {
    clearAddedTimer();
    setQuantity((q) => Math.max(1, q - 1));
    setAddedFeedback(false);
  };

  const handleIncreaseQty = () => {
    clearAddedTimer();
    setQuantity((q) => Math.min(effectiveMax, Math.max(1, q) + 1));
    setAddedFeedback(false);
  };

  const handleAdd = () => {
    if (
      !product ||
      !product.isActive ||
      !activeUnit ||
      isOutOfStock ||
      effectiveMax <= 0 ||
      clampedQuantity <= 0
    ) {
      clearAddedTimer();
      setAddedFeedback(false);
      return;
    }
    const accepted = onAddToCart(
      product,
      activeUnit.unitName,
      activeUnit.conversionQty,
      activeUnit.salePrice,
      clampedQuantity
    );
    clearAddedTimer();
    if (accepted === true) {
      setQuantity(1);
      setAddedFeedback(true);
      addedTimerRef.current = setTimeout(() => {
        setAddedFeedback(false);
        addedTimerRef.current = null;
      }, 1200);
    } else {
      clearAddedTimer();
      setAddedFeedback(false);
    }
  };

  const handleCopyProductLink = async () => {
    if (typeof window === 'undefined') return;
    const key = shareSlug || buildProductSlug(product);
    const url = new URL(window.location.href);
    url.searchParams.set('product', key);
    const shareUrl = url.toString();

    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const temp = document.createElement('textarea');
        temp.value = shareUrl;
        temp.setAttribute('readonly', '');
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        copied = document.execCommand('copy');
        document.body.removeChild(temp);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      clearCopiedTimer();
      setCopiedLink(true);
      copiedTimerRef.current = setTimeout(() => {
        setCopiedLink(false);
        copiedTimerRef.current = null;
      }, 1600);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto px-4 py-6 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
    >
      <div
        className="fixed inset-0 bg-[#43423E]/60 transition-opacity"
        onClick={onClose}
      />

      <div className="relative bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-[#EFE7E2] overflow-hidden z-10 my-auto max-h-[90vh] flex flex-col">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close product details"
          className="absolute top-3.5 right-3.5 z-20 min-w-[40px] min-h-[40px] flex items-center justify-center bg-white/90 text-[#43423E] hover:bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C]"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="overflow-y-auto grid grid-cols-1 md:grid-cols-2">
          {/* Large square product image */}
          <div className="relative aspect-square w-full bg-[#FFF7F4] flex items-center justify-center border-b md:border-b-0 md:border-r border-[#EFE7E2]">
            {product.image && !imgFailed ? (
              <img
                src={product.image}
                alt={imageAlt}
                width={1200}
                height={1200}
                fetchPriority="high"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className={`w-full h-full object-contain p-5 sm:p-6 ${
                  isOutOfStock ? 'opacity-60' : ''
                }`}
              />
            ) : (
              <div className="flex flex-col items-center justify-center text-[#6B6862] p-6 text-center">
                <Package className="w-16 h-16 stroke-[1.5] mb-2 text-[#F46353]/65" />
                <span className="text-xs font-medium text-[#6B6862]">
                  {product.brand || 'Hifazat Care'}
                </span>
              </div>
            )}
          </div>

          {/* Product Details */}
          <div className="p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="space-y-1.5 pr-8 md:pr-9">
                {metaParts.length > 0 && (
                  <p className="text-xs font-medium text-[#6B6862]">
                    {metaParts.join(' · ')}
                  </p>
                )}
                <h2 className="font-display text-lg sm:text-xl font-bold text-[#43423E] leading-snug">
                  {product.name}
                </h2>
              </div>

              {/* Accurate stock status */}
              <div className="flex flex-wrap items-center gap-2">
                {isOutOfStock ? (
                  <span className="inline-flex items-center bg-[#43423E] text-white text-xs font-semibold px-2.5 py-1 rounded-md">
                    Out of stock
                  </span>
                ) : isLowStock ? (
                  <span className="inline-flex items-center bg-[#FEF3C7] text-[#8A4B08] border border-[#F59E0B]/30 text-xs font-semibold px-2.5 py-1 rounded-md tabular-nums">
                    Only {currentStock} left
                  </span>
                ) : (
                  <span className="inline-flex items-center bg-[#E6F4EC] text-[#1E7E4E] text-xs font-semibold px-2.5 py-1 rounded-md">
                    In stock
                  </span>
                )}
                {safeExistingBase > 0 && (
                  <span className="text-xs text-[#6B6862] tabular-nums">
                    {safeExistingBase} {baseUnitLabel} in bag
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleCopyProductLink}
                  className={`ml-auto inline-flex items-center gap-1 min-h-[28px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                    copiedLink
                      ? 'bg-[#E6F4EC] border-[#1E7E4E]/30 text-[#1E7E4E]'
                      : 'bg-white border-[#EFE7E2] text-[#6B6862] hover:text-[#43423E] hover:bg-[#FFF7F4]'
                  }`}
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3 h-3 stroke-[2.5]" />
                      <span>Link copied</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3 h-3" />
                      <span>Copy link</span>
                    </>
                  )}
                </button>
              </div>

              {/* Selected unit price */}
              <div className="flex items-baseline gap-2 flex-wrap pt-1">
                <span className="font-display text-2xl font-bold text-[#43423E] tabular-nums">
                  Rs. {activeUnit.salePrice.toLocaleString()}
                </span>
                <span className="text-xs sm:text-sm text-[#6B6862]">
                  / {activeUnit.unitName}
                </span>
              </div>

              {/* Selling unit selector pills */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#43423E]">
                  {unitsList.length > 1 ? 'Select Unit' : 'Selling Unit'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {unitsList.map((u, idx) => {
                    const isSelected = safeUnitIdx === idx;
                    return (
                      <button
                        key={`${u.unitName}-${u.conversionQty}-${idx}`}
                        type="button"
                        onClick={() => handleSelectUnit(idx)}
                        aria-pressed={isSelected}
                        className={`min-h-[38px] text-xs px-3 py-1.5 rounded-full font-medium transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-1 ${
                          isSelected
                            ? 'bg-[#FCECE5] text-[#C93B2C] border border-[#C93B2C]/50 font-semibold'
                            : 'bg-white text-[#43423E] border border-[#EFE7E2] hover:bg-[#FFF7F4]'
                        }`}
                      >
                        {u.unitName} · Rs. {u.salePrice.toLocaleString()}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* All selling units & prices summary */}
              {unitsList.length > 1 && (
                <div className="bg-[#FFF7F4] border border-[#EFE7E2] rounded-2xl p-3 space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6862]">
                    All Selling Units
                  </p>
                  <ul className="divide-y divide-[#EFE7E2]">
                    {unitsList.map((u, idx) => (
                      <li
                        key={`${u.unitName}-${u.conversionQty}-${idx}`}
                        className="flex items-center justify-between gap-2 py-1.5 text-xs text-[#43423E]"
                      >
                        <span className="font-medium truncate">
                          {u.unitName}
                          {u.conversionQty > 1 ? ` (${u.conversionQty} ${baseUnitLabel})` : ''}
                        </span>
                        <span className="font-bold tabular-nums shrink-0">
                          Rs. {u.salePrice.toLocaleString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Quantity Stepper & Add to Cart */}
            <div className="space-y-2.5 pt-2 border-t border-[#EFE7E2]">
              {!isOutOfStock && maxByTotalStock > 0 && effectiveMax <= 0 && (
                <p className="text-xs font-medium text-[#8A4B08]">
                  Maximum available stock is already in your bag.
                </p>
              )}

              <div className="flex items-center gap-2.5">
                {!isOutOfStock && effectiveMax > 1 && (
                  <div className="flex items-center justify-between border border-[#EFE7E2] rounded-xl bg-[#FFF7F4] overflow-hidden shrink-0">
                    <button
                      type="button"
                      onClick={handleDecreaseQty}
                      disabled={clampedQuantity <= 1}
                      aria-label="Decrease quantity"
                      className="w-10 h-[46px] flex items-center justify-center text-[#43423E] hover:bg-[#FCECE5] disabled:opacity-35 transition-colors cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-8 text-center text-sm font-bold text-[#43423E] tabular-nums">
                      {clampedQuantity}
                    </span>
                    <button
                      type="button"
                      onClick={handleIncreaseQty}
                      disabled={clampedQuantity >= effectiveMax}
                      aria-label="Increase quantity"
                      className="w-10 h-[46px] flex items-center justify-center text-[#43423E] hover:bg-[#FCECE5] disabled:opacity-35 transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleAdd}
                  disabled={isOutOfStock || effectiveMax <= 0}
                  className={`w-full flex-1 flex items-center justify-center gap-2 min-h-[46px] px-4 rounded-xl font-semibold text-sm transition-colors whitespace-nowrap ${
                    isOutOfStock || effectiveMax <= 0
                      ? 'bg-[#EFE7E2] text-[#6B6862] cursor-not-allowed'
                      : addedFeedback
                      ? 'bg-[#1E7E4E] text-white cursor-pointer'
                      : 'bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] text-white cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-2'
                  }`}
                >
                  {isOutOfStock || maxByTotalStock <= 0 ? (
                    <span>Sold Out</span>
                  ) : effectiveMax <= 0 ? (
                    <span>Max in Bag</span>
                  ) : addedFeedback ? (
                    <>
                      <Check className="w-4 h-4 stroke-[2.5]" />
                      <span>Added</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4 stroke-[2.5]" />
                      <span>Add to Cart</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ProductDetailModal;
