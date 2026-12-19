import React, { useState } from 'react';
import { X, MapPin, Phone, User, FileText, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import type { CartItem, StorefrontMeta } from '../types/storefront';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: CartItem[];
  meta: StorefrontMeta | null;
  onSubmitOrder: (customer: { name: string; phone: string; address: string; notes?: string }, deliveryFee: number) => Promise<void>;
}

export function computeStorefrontDeliverySummary(
  subtotal: number,
  meta: Pick<StorefrontMeta, 'deliveryFee' | 'freeDeliveryThreshold'> | null | undefined
): {
  deliveryFeeSetting: number;
  freeThreshold: number | undefined;
  isFreeDelivery: boolean;
  deliveryFee: number;
  grandTotal: number;
} {
  const rawFee = meta?.deliveryFee;
  const deliveryFeeSetting =
    typeof rawFee === 'number' && Number.isFinite(rawFee)
      ? Math.max(0, Math.round(rawFee))
      : 0;

  const rawThreshold = meta?.freeDeliveryThreshold;
  const freeThreshold =
    typeof rawThreshold === 'number' && Number.isFinite(rawThreshold) && rawThreshold > 0
      ? rawThreshold
      : undefined;

  const qualifiesForFreeDelivery =
    freeThreshold !== undefined && subtotal >= freeThreshold;
  const deliveryFee = qualifiesForFreeDelivery ? 0 : deliveryFeeSetting;
  const isFreeDelivery = deliveryFee === 0;
  const grandTotal = subtotal + deliveryFee;

  return {
    deliveryFeeSetting,
    freeThreshold,
    isFreeDelivery,
    deliveryFee,
    grandTotal,
  };
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  items,
  meta,
  onSubmitOrder,
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const subtotal = items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
  const { isFreeDelivery, deliveryFee, grandTotal } =
    computeStorefrontDeliverySummary(subtotal, meta);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanName = name.trim();
    const cleanPhone = phone.trim();
    const cleanAddress = address.trim();

    if (cleanName.length < 2) {
      setErrorMsg('Please enter your full name (at least 2 characters).');
      return;
    }

    // Validate phone: 10 to 15 digits / characters matching basic phone pattern
    const phoneRegex = /^[0-9+\-() ]{7,24}$/;
    if (!phoneRegex.test(cleanPhone)) {
      setErrorMsg('Please enter a valid phone or WhatsApp number (10–15 digits).');
      return;
    }

    if (cleanAddress.length < 5) {
      setErrorMsg('Please enter a complete delivery address (at least 5 characters).');
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmitOrder(
        {
          name: cleanName,
          phone: cleanPhone,
          address: cleanAddress,
          notes: notes.trim(),
        },
        deliveryFee
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit order. Please try again.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto px-4 py-6 flex items-center justify-center">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs transition-opacity" onClick={onClose} />

      <div className="relative bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden z-10">
        {/* Header */}
        <div className="px-6 py-5 bg-emerald-900 text-white flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold">Cash on Delivery Checkout</h2>
            <p className="text-xs text-emerald-200 mt-0.5">No online payment required • Pay upon receipt</p>
          </div>
          <button
            onClick={onClose}
            disabled={isSubmitting}
            className="p-2 text-emerald-200 hover:text-white rounded-xl hover:bg-emerald-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {errorMsg && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-2xl text-sm flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Full Name <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Muhammad Ali"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:outline-hidden focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Phone / WhatsApp Number <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 0300 1234567"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:outline-hidden focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>
              <span className="text-[11px] text-slate-500 mt-1 block">
                We will call or WhatsApp you on this number to confirm your order before dispatch.
              </span>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Delivery Address <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <MapPin className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
                <textarea
                  required
                  rows={3}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="House #, Street name, Area, City"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:outline-hidden focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 resize-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Order Notes (Optional)
              </label>
              <div className="relative">
                <FileText className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Ring bell upon arrival, deliver after 4 PM"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:outline-hidden focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>
            </div>
          </div>

          {/* Order Summary Box */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2 text-sm">
            <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider mb-2">Order Summary</h4>
            <div className="flex justify-between text-slate-600">
              <span>Items ({items.length} types)</span>
              <span className="font-medium text-slate-900 tabular-nums">Rs. {subtotal.toLocaleString()}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Delivery Fee</span>
              <span className="font-medium text-slate-900 tabular-nums">
                {isFreeDelivery ? 'FREE' : `Rs. ${deliveryFee.toLocaleString()}`}
              </span>
            </div>
            <div className="border-t border-slate-200 pt-2 flex justify-between font-bold text-slate-900 text-base">
              <span>Total Payable</span>
              <span className="text-emerald-700 tabular-nums text-lg">Rs. {grandTotal.toLocaleString()}</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3.5 px-4 rounded-xl shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Placing Order...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-5 h-5" />
                <span>Place Order (Cash on Delivery)</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};

export default CheckoutModal;
