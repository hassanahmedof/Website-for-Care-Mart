import React, { useState, useEffect } from 'react';
import { X, Package, Clock, CheckCircle2, Truck, Bell, RefreshCcw, ShieldCheck } from 'lucide-react';
import type { CartItem, StorefrontMeta } from '../types/storefront';

interface StoredOrder {
  orderId: string;
  orderNumber: string;
  date: string;
  items: CartItem[];
  totalAmount: number;
  customer: { name: string; phone: string; address: string; notes?: string };
  status: 'Order Placed' | 'Packing' | 'Out for Delivery' | 'Delivered';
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
  meta: _meta,
  onReorder,
}) => {
  const [orders, setOrders] = useState<StoredOrder[]>([]);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!shopId) return;
    try {
      const saved = localStorage.getItem(`caremart_orders_${shopId}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setOrders(parsed);
        }
      }
    } catch {
      // ignore
    }
  }, [shopId, isOpen]);

  const handleTogglePush = async () => {
    if (!pushEnabled) {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          setPushEnabled(true);
          setToastMsg('Push notifications enabled for order status updates!');
          setTimeout(() => setToastMsg(null), 4000);
        } else {
          alert('Notification permission was denied.');
        }
      } else {
        setPushEnabled(true);
        setToastMsg('In-app order status updates enabled!');
        setTimeout(() => setToastMsg(null), 4000);
      }
    } else {
      setPushEnabled(false);
      setToastMsg('Notifications disabled.');
      setTimeout(() => setToastMsg(null), 3000);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto px-4 py-6 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Order Status & History"
    >
      <div className="fixed inset-0 bg-[#43423E]/60 transition-opacity" onClick={onClose} />

      <div className="relative bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-[#EFE7E2] overflow-hidden z-10 my-auto">
        <div className="px-6 py-5 bg-[#43423E] text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-[#F4A881]">
              <Package className="w-5 h-5" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold">Order Status &amp; History</h2>
              <p className="text-xs text-[#FCECE5] mt-0.5">Live tracking &amp; quick 1-click reorder</p>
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
          {toastMsg && (
            <div className="bg-[#FFF7F4] border border-[#F46353]/30 text-[#C93B2C] text-xs font-medium p-3 rounded-xl text-center">
              {toastMsg}
            </div>
          )}

          {/* Push notification banner */}
          <div className="bg-[#FFF7F4] border border-[#EFE7E2] rounded-2xl p-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-[#FCECE5] text-[#C93B2C] flex items-center justify-center shrink-0">
                <Bell className="w-5 h-5" />
              </span>
              <div>
                <h4 className="font-display font-bold text-sm text-[#43423E]">Live Order Status Updates</h4>
                <p className="text-xs text-[#6B6862]">Get notified when your order packs and dispatches.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleTogglePush}
              className={`min-h-[38px] px-4 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                pushEnabled
                  ? 'bg-[#1E7E4E] text-white hover:bg-[#18683E]'
                  : 'bg-[#C93B2C] text-white hover:bg-[#B03022]'
              }`}
            >
              {pushEnabled ? 'Enabled' : 'Enable Alerts'}
            </button>
          </div>

          {/* Orders list */}
          <div className="space-y-4">
            <h3 className="font-display font-bold text-sm text-[#43423E] uppercase tracking-wider">
              Recent Orders on this Device
            </h3>

            {orders.length === 0 ? (
              <div className="text-center py-10 bg-[#FFFCFA] border border-[#EFE7E2] rounded-2xl p-6 space-y-2">
                <Package className="w-10 h-10 text-[#6B6862] mx-auto opacity-50" />
                <p className="text-sm font-semibold text-[#43423E]">No recent orders found</p>
                <p className="text-xs text-[#6B6862]">
                  Orders placed on this device will appear here with live tracking status.
                </p>
              </div>
            ) : (
              orders.map((ord) => (
                <div key={ord.orderId} className="bg-[#FFFCFA] border border-[#EFE7E2] rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold text-[#C93B2C]">{ord.orderNumber}</span>
                      <p className="text-[11px] text-[#6B6862]">{new Date(ord.date).toLocaleString()}</p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 bg-[#FFF7F4] text-[#C93B2C] border border-[#F46353]/30 px-2.5 py-1 rounded-full text-xs font-bold">
                      <Clock className="w-3.5 h-3.5" />
                      <span>{ord.status || 'Order Placed'}</span>
                    </span>
                  </div>

                  {/* Status Timeline */}
                  <div className="grid grid-cols-3 gap-1 pt-1 text-center text-[10px] font-semibold text-[#6B6862]">
                    <div className="bg-[#C93B2C] text-white py-1.5 rounded-l-lg flex items-center justify-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Placed
                    </div>
                    <div className="bg-[#F4A881]/30 text-[#43423E] py-1.5 flex items-center justify-center gap-1">
                      <Package className="w-3 h-3 text-[#C93B2C]" /> Packing
                    </div>
                    <div className="bg-[#EFE7E2] text-[#43423E] py-1.5 rounded-r-lg flex items-center justify-center gap-1">
                      <Truck className="w-3 h-3 text-[#6B6862]" /> Out
                    </div>
                  </div>

                  <div className="border-t border-[#EFE7E2] pt-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-medium text-[#43423E]">
                        {ord.items.length} {ord.items.length === 1 ? 'item' : 'items'} · Rs. {ord.totalAmount.toLocaleString()}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onReorder(ord.items);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 bg-[#C93B2C] hover:bg-[#B03022] text-white font-semibold px-3 py-1.5 rounded-xl transition-colors cursor-pointer text-xs"
                    >
                      <RefreshCcw className="w-3 h-3" />
                      <span>Reorder in 1-Click</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="px-6 py-4 bg-[#FFFCFA] border-t border-[#EFE7E2] flex items-center justify-between text-xs text-[#6B6862]">
          <p className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#F46353]" />
            <span>Cash on Delivery Verified</span>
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
