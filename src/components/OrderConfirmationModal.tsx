import React from 'react';
import { CheckCircle2, ShoppingBag, ArrowRight, Phone, Store } from 'lucide-react';
import type { StorefrontMeta } from '../types/storefront';

interface OrderConfirmationModalProps {
  isOpen: boolean;
  orderNumber: string;
  totalAmount: number;
  meta: StorefrontMeta | null;
  onClose: () => void;
}

export const OrderConfirmationModal: React.FC<OrderConfirmationModalProps> = ({
  isOpen,
  orderNumber,
  totalAmount,
  meta,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto px-4 py-6 flex items-center justify-center">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs transition-opacity" onClick={onClose} />

      <div className="relative bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden z-10 p-8 text-center space-y-6">
        <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-3xl flex items-center justify-center mx-auto shadow-inner">
          <CheckCircle2 className="w-10 h-10 stroke-[2.5]" />
        </div>

        <div className="space-y-2">
          <span className="bg-emerald-50 text-emerald-800 text-xs font-bold px-3 py-1 rounded-full uppercase tracking-wider">
            Order Placed Successfully
          </span>
          <h2 className="text-2xl font-extrabold text-slate-900">Thank You for Your Order!</h2>
          <p className="text-slate-500 text-sm">
            Your Cash on Delivery order has been registered as <strong className="text-slate-900 font-bold">Pending Confirmation</strong>.
          </p>
        </div>

        {/* Order Details Card */}
        <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 text-left space-y-3">
          <div className="flex justify-between text-sm">
            <span className="text-slate-500">Order Number:</span>
            <span className="font-mono font-bold text-slate-900">{orderNumber}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-slate-500">Payment Method:</span>
            <span className="font-semibold text-emerald-700">Cash on Delivery</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-slate-500">Total Payable:</span>
            <span className="font-bold text-slate-900 tabular-nums">Rs. {totalAmount.toLocaleString()}</span>
          </div>
          {meta?.phone && (
            <div className="flex justify-between text-sm pt-2 border-t border-slate-200">
              <span className="text-slate-500">Store Support:</span>
              <span className="font-medium text-slate-800 flex items-center gap-1">
                <Phone className="w-3.5 h-3.5 text-emerald-600" /> {meta.phone}
              </span>
            </div>
          )}
        </div>

        <p className="text-xs text-slate-500 leading-relaxed">
          {meta?.shopName || 'CareMart'} team will call or WhatsApp you shortly to confirm your order details before dispatch.
        </p>

        <button
          onClick={onClose}
          className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-3.5 px-4 rounded-xl shadow-md flex items-center justify-center gap-2 transition-all active:scale-95"
        >
          <span>Continue Shopping</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export default OrderConfirmationModal;
