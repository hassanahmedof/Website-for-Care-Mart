import React, { useState, useEffect } from 'react';
import { X, MapPin, Phone, User, FileText, CheckCircle2, AlertCircle, Loader2, ShieldCheck, Bookmark } from 'lucide-react';
import type { CartItem, StorefrontMeta } from '../types/storefront';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: CartItem[];
  meta: StorefrontMeta | null;
  shopId?: string | null;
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
  shopId,
  onSubmitOrder,
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [savedAddresses, setSavedAddresses] = useState<string[]>([]);
  const [hasSavedProfile, setHasSavedProfile] = useState(false);
  const [rememberDetails, setRememberDetails] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setRememberDetails(false);
    if (!shopId || !isOpen) return;
    let foundSaved = false;
    try {
      const savedProfileRaw = localStorage.getItem(`caremart_customer_profile_${shopId}`);
      if (savedProfileRaw) {
        const profile = JSON.parse(savedProfileRaw);
        if (profile && typeof profile === 'object') {
          if (typeof profile.name === 'string' && profile.name.trim()) {
            foundSaved = true;
            setName((prev) => prev || profile.name.trim());
          }
          if (typeof profile.phone === 'string' && profile.phone.trim()) {
            foundSaved = true;
            setPhone((prev) => prev || profile.phone.trim());
          }
          if (typeof profile.address === 'string' && profile.address.trim()) {
            foundSaved = true;
            setAddress((prev) => prev || profile.address.trim());
          }
        }
      }
      const saved = localStorage.getItem(`caremart_saved_addresses_${shopId}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setSavedAddresses(parsed);
          if (parsed.length > 0) {
            foundSaved = true;
            setAddress((prev) => prev || String(parsed[0] || ''));
          }
        }
      }
    } catch {
      // ignore
    }
    setHasSavedProfile(foundSaved);
  }, [shopId, isOpen]);

  const handleClearSavedDetails = () => {
    if (shopId) {
      try {
        localStorage.removeItem(`caremart_customer_profile_${shopId}`);
        localStorage.removeItem(`caremart_saved_addresses_${shopId}`);
      } catch {
        // ignore
      }
    }
    setSavedAddresses([]);
    setHasSavedProfile(false);
    setName('');
    setPhone('');
    setAddress('');
  };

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

    const phoneRegex = /^[0-9+\-() ]{7,24}$/;
    const phoneDigits = cleanPhone.replace(/\D/g, '');
    if (!phoneRegex.test(cleanPhone) || phoneDigits.length < 11 || phoneDigits.length > 15) {
      setErrorMsg('Please enter a valid phone or WhatsApp number (11–15 digits).');
      return;
    }

    if (cleanAddress.length < 5) {
      setErrorMsg('Please enter a complete delivery address (at least 5 characters).');
      return;
    }

    // Only save a reusable profile after a successful order and explicit consent.
    const saveProfile = () => {
      if (!shopId || !rememberDetails) return;
      try {
        localStorage.setItem(
          `caremart_customer_profile_${shopId}`,
          JSON.stringify({
            name: cleanName,
            phone: cleanPhone,
            address: cleanAddress,
          })
        );
        const current = new Set([cleanAddress, ...savedAddresses]);
        const updated = Array.from(current).slice(0, 5);
        localStorage.setItem(`caremart_saved_addresses_${shopId}`, JSON.stringify(updated));
        setSavedAddresses(updated);
        setHasSavedProfile(true);
      } catch {
        // ignore
      }
    };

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
      saveProfile();
      setRememberDetails(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit order. Please try again.');
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto px-4 py-6 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Cash on Delivery Checkout"
    >
      <div className="fixed inset-0 bg-[#43423E]/60 transition-opacity" onClick={() => { if (!isSubmitting) onClose(); }} />

      <div className="relative bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-[#EFE7E2] overflow-hidden z-10 my-auto">
        <div className="px-6 py-5 bg-[#43423E] text-white flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold">Cash on Delivery Checkout</h2>
            <p className="text-xs text-[#FCECE5] mt-0.5">No card needed · Pay upon delivery</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close checkout"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[#FCECE5] hover:text-white rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4">
          {errorMsg && (
            <div className="bg-[#FFF0EE] border border-[#C93B2C]/30 text-[#99261A] px-4 py-3 rounded-xl text-sm flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 text-[#C93B2C] shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {hasSavedProfile && (
            <div className="flex items-center justify-between gap-2 bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl px-3.5 py-2 text-[11px] text-[#6B6862]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#43423E]">
                <Bookmark className="w-3.5 h-3.5 text-[#F46353] shrink-0" />
                <span>Saved details filled from this device</span>
              </span>
              <button
                type="button"
                onClick={handleClearSavedDetails}
                className="font-semibold text-[#C93B2C] hover:underline shrink-0 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}

          <div className="space-y-3.5">
            <div>
              <label htmlFor="hz-checkout-name" className="block text-xs font-semibold text-[#43423E] mb-1">
                Full Name <span className="text-[#C93B2C]">*</span>
              </label>
              <div className="relative">
                <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6862] pointer-events-none" />
                <input
                  id="hz-checkout-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Muhammad Ali"
                  className="w-full min-h-[44px] bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl pl-10 pr-4 py-2.5 text-sm text-[#43423E] placeholder:text-[#6B6862] focus:outline-hidden focus:bg-white focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors"
                />
              </div>
            </div>

            <div>
              <label htmlFor="hz-checkout-phone" className="block text-xs font-semibold text-[#43423E] mb-1">
                Phone / WhatsApp Number <span className="text-[#C93B2C]">*</span>
              </label>
              <div className="relative">
                <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6862] pointer-events-none" />
                <input
                  id="hz-checkout-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 0300 1234567"
                  className="w-full min-h-[44px] bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl pl-10 pr-4 py-2.5 text-sm text-[#43423E] placeholder:text-[#6B6862] focus:outline-hidden focus:bg-white focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="hz-checkout-address" className="block text-xs font-semibold text-[#43423E]">
                  Delivery Address <span className="text-[#C93B2C]">*</span>
                </label>
                {savedAddresses.length > 0 && (
                  <span className="text-[11px] text-[#C93B2C] font-semibold flex items-center gap-1">
                    <Bookmark className="w-3 h-3" /> Saved Addresses Available
                  </span>
                )}
              </div>
              {savedAddresses.length > 0 && (
                <div className="mb-2">
                  <select
                    aria-label="Select saved delivery address"
                    onChange={(e) => {
                      if (e.target.value) setAddress(e.target.value);
                    }}
                    className="w-full min-h-[36px] bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl px-3 text-xs text-[#43423E] focus:outline-hidden focus:border-[#C93B2C]"
                  >
                    <option value="">Select a saved address...</option>
                    {savedAddresses.map((addr, idx) => (
                      <option key={idx} value={addr}>
                        {addr}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="relative">
                <MapPin className="absolute left-3.5 top-3 w-4 h-4 text-[#6B6862] pointer-events-none" />
                <textarea
                  id="hz-checkout-address"
                  required
                  rows={3}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="House #, Street name, Area, City"
                  className="w-full bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl pl-10 pr-4 py-2.5 text-sm text-[#43423E] placeholder:text-[#6B6862] focus:outline-hidden focus:bg-white focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 resize-none transition-colors"
                />
              </div>
            </div>

            <div>
              <label htmlFor="hz-checkout-notes" className="block text-xs font-semibold text-[#43423E] mb-1">
                Order Notes (Optional)
              </label>
              <div className="relative">
                <FileText className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6862] pointer-events-none" />
                <input
                  id="hz-checkout-notes"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Ring bell upon arrival"
                  className="w-full min-h-[44px] bg-[#FFF7F4] border border-[#EFE7E2] rounded-xl pl-10 pr-4 py-2.5 text-sm text-[#43423E] placeholder:text-[#6B6862] focus:outline-hidden focus:bg-white focus:border-[#C93B2C] focus:ring-2 focus:ring-[#C93B2C]/20 transition-colors"
                />
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-[#43423E]">
            <input type="checkbox" checked={rememberDetails} onChange={(e) => setRememberDetails(e.target.checked)} disabled={isSubmitting} />
            Save details on this device for future checkout
          </label>

          <div className="bg-[#FFF7F4] border border-[#EFE7E2] rounded-2xl p-4 space-y-2 text-sm">
            <h4 className="font-display font-bold text-[#43423E] text-xs mb-1.5">Order Summary</h4>
            <div className="flex justify-between text-[#6B6862]">
              <span>Items ({items.length})</span>
              <span className="font-medium text-[#43423E] tabular-nums">Rs. {subtotal.toLocaleString()}</span>
            </div>
            <div className="flex justify-between text-[#6B6862] items-center">
              <span>Delivery Fee</span>
              <span className="font-medium text-[#43423E] tabular-nums">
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
              <span className="font-display font-bold text-[#43423E] text-base">Total Payable</span>
              <span className="font-display font-bold text-[#C93B2C] tabular-nums text-lg">
                Rs. {grandTotal.toLocaleString()}
              </span>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full min-h-[46px] bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] text-white font-bold py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C93B2C] focus-visible:ring-offset-2"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Placing Order...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-5 h-5" />
                <span>Place COD Order</span>
              </>
            )}
          </button>

          <p className="flex items-center justify-center gap-1.5 text-[11px] text-[#6B6862]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#F46353]" />
            <span>100% Cash on Delivery · Genuine Products</span>
          </p>
        </form>
      </div>
    </div>
  );
};

export default CheckoutModal;
