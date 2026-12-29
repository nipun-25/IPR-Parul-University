export interface PincodeLookupResult {
  city: string;
  state: string;
  country: string;
}

/**
 * Looks up City, State, and Country for a 6-digit Indian pincode using the India Post API.
 * Returns null if the pincode is not 6 digits or the lookup fails.
 */
export async function lookupPincode(pincode: string): Promise<PincodeLookupResult | null> {
  const clean = pincode.trim();
  if (!/^\d{6}$/.test(clean)) return null;
  try {
    const res = await fetch(`/api/pincode/${clean}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.city) return null;
    return {
      city: String(data.city || '').trim(),
      state: String(data.state || '').trim(),
      country: String(data.country || 'India').trim()
    };
  } catch {
    return null;
  }
}
