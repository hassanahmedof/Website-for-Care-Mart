import React from 'react';
import { X, ShoppingBag, Trash2, ArrowRight, ShieldCheck, Truck, Minus, Plus } from 'lucide-react';
import type { CartItem, StorefrontMeta } from '../types/storefront';
import { computeStorefrontDeliverySummary } from './CheckoutModal';

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  items: CartItem[];
  meta: StorefrontMeta | null;
  onUpdateQuantity: (productId: string, unitName: string, delta: number) => void;
  onRemoveItem: (productId: string, unitName: string) => void;
  onProceedToCheckout: () => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  isOpen,
  onClose,
  items,
  meta,
  onUpdateQuantity,
  onRemoveItem,
  onProceedToCheckout,
}) => {
  if (!isOpen) return null;

  const subtotal = items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
  const { freeThreshold, isFreeDelivery, deliveryFee, grandTotal } =
    computeStorefrontDeliverySummary(subtotal, meta);

  const freeDeliveryProgress =
    freeThreshold !== undefined && freeThreshold > 0
      ? Math.min(100, Math.round((subtotal / freeThreshold) * 100))
      : 0;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden" role="dialog" aria-modal="true" aria-label="Shopping bag">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-[#43423E]/55 transition-opacity"
        onClick={onClose}
      />

      <div className="absolute inset-y-0 right-0 max-w-full flex pl-8 sm:pl-10">
        <div className="w-screen max-w-md bg-[#FFFCFA] border-l border-[#EFE7E2] shadow-2xl flex flex-col">
          {/* Header */}
          <div className="px-5 py-4 bg-white border-b border-[#EFE7E2] flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FCECE5] text-[#C93B2C] flex items-center justify-center shrink-0">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-[#43423E] leading-tight">Your Bag</h2>
                <p className="text-xs text-[#6B6862] tabular-nums">
                  {items.length} {items.length === 1 ? 'item' : 'items'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close bag"
              className="min-w-[42px] min-h-[42px] flex items-center justify-center text-[#6B6862] hover:text-[#43423E] rounded-xl hover:bg-[#FFF7F4] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Free Delivery Progress Bar (only when positive threshold is configured and not yet reached) */}
          {items.length > 0 && !isFreeDelivery && freeThreshold !== undefined && freeThreshold > 0 && (
            <div className="px-5 py-3 bg-[#FFF7F4] border-b border-[#EFE7E2] space-y-2">
              <p className="text-xs text-[#43423E] font-medium flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-[#F46353] shrink-0" />
                <span>
                  Add <strong className="font-bold text-[#C93B2C] tabular-nums">Rs. {(freeThreshold - subtotal).toLocaleString()}</strong> more for <strong className="font-bold">FREE delivery</strong>
                </span>
              </p>
              <div className="h-1.5 w-full bg-[#FCECE5] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#F46353] rounded-full transition-[width] duration-200"
                  style={{ width: `${freeDeliveryProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* Items List */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
            {items.length > 0 ? (
              items.map((item) => (
                <div
                  key={`${item.productId}-${item.unitName}`}
                  className="flex gap-3.5 p-3.5 rounded-2xl border border-[#EFE7E2] bg-white"
                >
                  <div className="w-16 h-16 aspect-square rounded-xl bg-[#FFF7F4] border border-[#EFE7E2] overflow-hidden shrink-0 flex items-center justify-center">
                    {item.image ? (
                      <img
                        src={item.image}
                        alt={item.productName}
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain p-1.5"
                      />
                    ) : (
                      <ShoppingBag className="w-6 h-6 text-[#F46353]/50" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="font-display font-semibold text-[#43423E] text-sm leading-snug line-clamp-2">
                          {item.productName}
                        </h4>
                        <span className="text-xs text-[#6B6862] block mt-0.5 tabular-nums">
                          {item.unitName} · Rs. {item.unitPrice.toLocaleString()}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.productId, item.unitName)}
                        className="p-1.5 -m-1 text-[#6B6862] hover:text-[#C93B2C] rounded-lg hover:bg-[#FFF7F4] transition-colors shrink-0 cursor-pointer"
                        aria-label={`Remove ${item.productName}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between pt-0.5">
                      <div className="flex items-center border border-[#EFE7E2] rounded-lg bg-[#FFF7F4] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => onUpdateQuantity(item.productId, item.unitName, -1)}
                          aria-label="Decrease quantity"
                          className="w-8 h-8 flex items-center justify-center text-[#43423E] hover:bg-[#FCECE5] transition-colors cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-8 text-center text-xs font-bold text-[#43423E] tabular-nums">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdateQuantity(item.productId, item.unitName, 1)}
                          aria-label="Increase quantity"
                          className="w-8 h-8 flex items-center justify-center text-[#43423E] hover:bg-[#FCECE5] transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <span className="font-display font-bold text-[#43423E] text-sm tabular-nums">
                        Rs. {(item.quantity * item.unitPrice).toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-16 space-y-4">
                <div className="w-16 h-16 bg-[#FCECE5] text-[#F46353] rounded-2xl flex items-center justify-center mx-auto">
                  <ShoppingBag className="w-8 h-8" />
                </div>
                <h3 className="font-display text-base font-bold text-[#43423E]">Your bag is empty</h3>
                <p className="text-xs text-[#6B6862] max-w-xs mx-auto leading-relaxed">
                  Browse our baby care, hygiene, and everyday essentials to place a Cash on Delivery order.
                </p>
              </div>
            )}
          </div>

          {/* Footer & Checkout Summary */}
          {items.length > 0 && (
            <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] border-t border-[#EFE7E2] bg-white space-y-4">
              <div className="space-y-2 text-sm">
                <div className="flex justify-between text-[#6B6862]">
                  <span>Subtotal</span>
                  <span className="font-semibold text-[#43423E] tabular-nums">
                    Rs. {subtotal.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between text-[#6B6862] items-center">
                  <span className="flex items-center gap-1.5">
                    <Truck className="w-4 h-4 text-[#F46353]" /> Delivery Fee
                  </span>
                  <span className="font-semibold text-[#43423E] tabular-nums">
                    {isFreeDelivery ? (
                      <span className="text-white bg-[#1E7E4E] px-2 py-0.5 rounded-md text-[11px] font-bold">
                        FREE
                      </span>
                    ) : (
                      `Rs. ${deliveryFee.toLocaleString()}`
                    )}
                  </span>
                </div>
                <div className="border-t border-[#EFE7E2] pt-2.5 flex justify-between items-baseline">
                  <span className="font-display font-bold text-[#43423E] text-base">Total (COD)</span>
                  <span className="font-display font-bold tabular-nums text-[#C93B2C] text-xl">
                    Rs. {grandTotal.toLocaleString()}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={onProceedToCheckout}
                className="w-full min-h-[46px] bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] text-white font-bold py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-2"
              >
                <span>Proceed to Checkout</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <div className="flex items-center justify-center gap-1.5 text-xs text-[#6B6862]">
                <ShieldCheck className="w-4 h-4 text-[#F46353]" />
                <span>Pay with cash on arrival · No card required</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default CartDrawer;
