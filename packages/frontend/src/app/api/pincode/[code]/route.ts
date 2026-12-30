import { NextResponse } from 'next/server';

export async function GET(
  _req: Request,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  const clean = (code || '').trim();
  if (!/^\d{6}$/.test(clean)) {
    return NextResponse.json({ error: 'Invalid pincode' }, { status: 400 });
  }
  try {
    const res = await fetch(`https://api.postalpincode.in/pincode/${clean}`, {
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) {
      return NextResponse.json({ error: 'Lookup failed' }, { status: 502 });
    }
    const data = await res.json();
    const entry = Array.isArray(data) ? data[0] : null;
    const po = entry?.Status === 'Success' && Array.isArray(entry.PostOffice) ? entry.PostOffice[0] : null;
    if (!po) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return NextResponse.json({
      city: String(po.District || po.Block || '').trim(),
      state: String(po.State || '').trim(),
      country: String(po.Country || 'India').trim()
    });
  } catch {
    return NextResponse.json({ error: 'Lookup failed' }, { status: 502 });
  }
}
