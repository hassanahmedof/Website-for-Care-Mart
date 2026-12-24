import React, { useState, useEffect } from 'react';
import { X, Package, Clock, RefreshCcw, ShieldCheck, Phone, MessageCircle } from 'lucide-react';
import type { CartItem, StorefrontMeta } from '../types/storefront';
import { buildWhatsAppHref } from '../lib/whatsapp';

interface StoredOrder {
  orderId: string;
  orderNumber: string;
  date: string;
  items: CartItem[];
  totalAmount: number;
  customer: { name: string; phone: string; address: string; notes?: string };
  status?: string;
}

interface OrderStatusModalProps {
  isOpen: boolean;
  onClose: () => void;
  shopId: string | null;
  meta: StorefrontMeta | null;
  onReorder: (items: CartItem[]) => void;
}

export const OrderStatusModal: React.FC<OrderStatusModalProps> = ({
  isOpen,
  onClose,
  shopId,
  meta,
  onReorder,
}) => {
  const [orders, setOrders] = useState<StoredOrder[]>([]);

  useEffect(() => {
    if (!shopId || !isOpen) return;
    try {
      const saved = localStorage.getItem(`caremart_orders_${shopId}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setOrders(parsed);
        }
      } else {
        setOrders([]);
      }
    } catch {
      setOrders([]);
    }
  }, [shopId, isOpen]);

  if (!isOpen) return null;

  const storeName = meta?.shopName || 'Hifazat Kids & Hygiene Care';
  const supportWaHref = buildWhatsAppHref(
    meta?.phone,
    `Assalam-o-Alaikum, I would like an update on my order from ${storeName}.`
  );

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto px-4 py-6 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Recent Orders"
    >
      <div className="fixed inset-0 bg-[#43423E]/60 transition-opacity" onClick={onClose} />

      <div className="relative bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-[#EFE7E2] overflow-hidden z-10 my-auto">
        <div className="px-6 py-5 bg-[#43423E] text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-[#F4A881]">
              <Package className="w-5 h-5" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold">Recent Orders</h2>
              <p className="text-xs text-[#FCECE5] mt-0.5">Saved on this device · Quick reorder</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[#FCECE5] hover:text-white rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {meta?.phone && (
            <div className="bg-[#FFF7F4] border border-[#EFE7E2] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display font-bold text-sm text-[#43423E]">Need an order update?</h3>
                <p className="text-xs text-[#6B6862]">
                  Message or call us with your order number for dispatch updates.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {supportWaHref && (
                  <a
                    href={supportWaHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#1E7E4E] hover:bg-[#18683E] text-white text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </a>
                )}
                <a
                  href={`tel:${meta.phone.replace(/\s+/g, '')}`}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-white border border-[#EFE7E2] hover:bg-[#FCECE5] text-[#43423E] text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <Phone className="w-3.5 h-3.5 text-[#F46353]" />
                  <span>Call</span>
                </a>
              </div>
            </div>
          )}

          <div className="space-y-3">
            <h3 className="font-display font-bold text-xs text-[#6B6862] uppercase tracking-wider">
              Orders Placed on This Device
            </h3>

            {orders.length === 0 ? (
              <div className="text-center py-10 bg-[#FFFCFA] border border-[#EFE7E2] rounded-2xl p-6 space-y-2">
                <Package className="w-10 h-10 text-[#6B6862] mx-auto opacity-50" />
                <p className="text-sm font-semibold text-[#43423E]">No recent orders found</p>
                <p className="text-xs text-[#6B6862]">
                  Orders placed from this browser will appear here so you can easily check order numbers and reorder.
                </p>
              </div>
            ) : (
              orders.map((ord) => {
                const orderItems = Array.isArray(ord.items) ? ord.items : [];
                const previewItems = orderItems.slice(0, 3);
                const remainingCount = Math.max(0, orderItems.length - previewItems.length);
                const orderWaHref = buildWhatsAppHref(
                  meta?.phone,
                  `Assalam-o-Alaikum, I would like an update on my order ${ord.orderNumber} (Total Rs. ${Number(ord.totalAmount || 0).toLocaleString()}).`
                );

                return (
                  <div
                    key={ord.orderId}
                    className="bg-[#FFFCFA] border border-[#EFE7E2] rounded-2xl p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-sm font-bold text-[#C93B2C] tabular-nums block">
                          {ord.orderNumber}
                        </span>
                        <p className="text-[11px] text-[#6B6862]">
                          {new Date(ord.date).toLocaleString()}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1.5 bg-[#FFF7F4] text-[#43423E] border border-[#EFE7E2] px-2.5 py-1 rounded-md text-[11px] font-semibold shrink-0">
                        <Clock className="w-3 h-3 text-[#F46353]" />
                        <span>{ord.status || 'Order Placed'}</span>
                      </span>
                    </div>

                    {previewItems.length > 0 && (
                      <ul className="space-y-1 text-xs text-[#6B6862] border-t border-[#EFE7E2] pt-2.5">
                        {previewItems.map((item, idx) => (
                          <li
                            key={`${item.productId}-${item.unitName}-${idx}`}
                            className="flex items-baseline justify-between gap-2"
                          >
                            <span className="truncate text-[#43423E]">
                              {item.quantity} × {item.unitName} · {item.productName}
                            </span>
                            <span className="tabular-nums shrink-0">
                              Rs. {(Number(item.quantity) * Number(item.unitPrice)).toLocaleString()}
                            </span>
                          </li>
                        ))}
                        {remainingCount > 0 && (
                          <li className="text-[11px] text-[#6B6862]">
                            + {remainingCount} more {remainingCount === 1 ? 'item' : 'items'}
                          </li>
                        )}
                      </ul>
                    )}

                    <div className="border-t border-[#EFE7E2] pt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#43423E] tabular-nums">
                        {orderItems.length} {orderItems.length === 1 ? 'item' : 'items'} · Rs.{' '}
                        {Number(ord.totalAmount || 0).toLocaleString()}
                      </span>
                      <div className="flex items-center gap-2">
                        {orderWaHref && (
                          <a
                            href={orderWaHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl bg-white border border-[#EFE7E2] hover:bg-[#FFF7F4] text-[#43423E] font-semibold transition-colors text-xs"
                          >
                            <MessageCircle className="w-3 h-3 text-[#1E7E4E]" />
                            <span>Ask</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onReorder(orderItems);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 min-h-[34px] bg-[#C93B2C] hover:bg-[#B03022] text-white font-semibold px-3 rounded-xl transition-colors cursor-pointer text-xs"
                        >
                          <RefreshCcw className="w-3 h-3" />
                          <span>Reorder Items</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="px-6 py-4 bg-[#FFFCFA] border-t border-[#EFE7E2] flex items-center justify-between text-xs text-[#6B6862]">
          <p className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#F46353]" />
            <span>Prices &amp; stock re-checked on reorder</span>
          </p>
          <button
            type="button"
            onClick={onClose}
            className="font-semibold text-[#C93B2C] hover:underline cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
