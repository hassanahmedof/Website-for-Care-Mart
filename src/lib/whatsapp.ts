/**
 * Normalizes a configured phone number into a safe wa.me link with prefilled message.
 * Returns null when the phone number is missing or invalid.
 */
export function buildWhatsAppHref(
  phone: string | null | undefined,
  message: string
): string | null {
  if (typeof phone !== 'string') return null;

  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Convert standard 11-digit local Pakistan mobile numbers (03XXXXXXXXX) to 923XXXXXXXXX
  if (digits.startsWith('0') && digits.length === 11) {
    digits = `92${digits.slice(1)}`;
  }

  if (digits.length < 7 || digits.length > 15) {
    return null;
  }

  const textParam = message.trim() ? `?text=${encodeURIComponent(message.trim())}` : '';
  return `https://wa.me/${digits}${textParam}`;
}
