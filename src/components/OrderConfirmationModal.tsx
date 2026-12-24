import React from 'react';
import { CheckCircle2, ArrowRight, Phone, MessageCircle } from 'lucide-react';
import type { StorefrontMeta } from '../types/storefront';
import { buildWhatsAppHref } from '../lib/whatsapp';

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

  const storeName = meta?.shopName || 'Hifazat Kids & Hygiene Care';
  const waHref = buildWhatsAppHref(
    meta?.phone,
    `Assalam-o-Alaikum, I just placed order ${orderNumber} (Total Rs. ${totalAmount.toLocaleString()}) on ${storeName}. Please confirm dispatch.`
  );

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto px-4 py-6 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Order confirmed"
    >
      {/* Backdrop */}
      <div className="fixed inset-0 bg-[#43423E]/60 transition-opacity" onClick={onClose} />

      <div className="relative bg-white rounded-3xl max-w-md w-full shadow-2xl border border-[#EFE7E2] overflow-hidden z-10 p-6 sm:p-8 text-center space-y-5">
        <div className="w-16 h-16 bg-[#E6F4EC] text-[#1E7E4E] rounded-2xl flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-9 h-9 stroke-[2.25]" />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#1E7E4E]">Order placed successfully</p>
          <h2 className="font-display text-2xl font-bold text-[#43423E]">Thank you for your order</h2>
          <p className="text-[#6B6862] text-sm leading-relaxed">
            Your Cash on Delivery order is saved as <strong className="text-[#43423E] font-semibold">Pending Confirmation</strong>.
          </p>
        </div>

        {/* Order Details Card */}
        <div className="bg-[#FFF7F4] border border-[#EFE7E2] rounded-2xl p-4 text-left space-y-2.5">
          <div className="flex justify-between text-sm">
            <span className="text-[#6B6862]">Order Number</span>
            <span className="font-bold text-[#43423E] tabular-nums">{orderNumber}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-[#6B6862]">Payment</span>
            <span className="font-semibold text-[#1E7E4E]">Cash on Delivery</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-[#6B6862]">Total Payable</span>
            <span className="font-bold text-[#C93B2C] tabular-nums">Rs. {totalAmount.toLocaleString()}</span>
          </div>
          {meta?.phone && (
            <div className="flex justify-between text-sm pt-2.5 border-t border-[#EFE7E2]">
              <span className="text-[#6B6862]">Store Support</span>
              <a
                href={`tel:${meta.phone.replace(/\s+/g, '')}`}
                className="font-semibold text-[#43423E] hover:text-[#C93B2C] inline-flex items-center gap-1 tabular-nums"
              >
                <Phone className="w-3.5 h-3.5 text-[#F46353]" />
                <span>{meta.phone}</span>
              </a>
            </div>
          )}
        </div>

        <p className="text-xs text-[#6B6862] leading-relaxed">
          {storeName} will call or WhatsApp you shortly to confirm your order before dispatch.
        </p>

        <div className="space-y-2.5">
          {waHref && (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] bg-[#1E7E4E] hover:bg-[#18683E] text-white font-semibold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors text-sm"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Confirm or Ask on WhatsApp</span>
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[46px] bg-[#43423E] hover:bg-[#2E2D2A] text-white font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Continue Shopping</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default OrderConfirmationModal;
