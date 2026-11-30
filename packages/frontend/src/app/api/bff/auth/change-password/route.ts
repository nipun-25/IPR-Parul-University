import { NextRequest } from 'next/server';

export async function POST(request: NextRequest): Promise<Response> {
  const backendOrigin = process.env.BACKEND_INTERNAL_URL || 'http://localhost:4000';
  const targetUrl = `${backendOrigin}/api/v1/auth/change-password`;

  const forwardHeaders: Record<string, string> = {
    'Content-Type': request.headers.get('content-type') || 'application/json'
  };

  const cookie = request.headers.get('cookie');
  if (cookie) {
    forwardHeaders['Cookie'] = cookie;
  }

  const csrfToken = request.headers.get('x-csrf-token');
  if (csrfToken) {
    forwardHeaders['X-CSRF-Token'] = csrfToken;
  }

  const origin = request.headers.get('origin');
  if (origin) {
    forwardHeaders['Origin'] = origin;
  }

  const body = await request.arrayBuffer();
  const backendRes = await fetch(targetUrl, {
    method: 'POST',
    headers: forwardHeaders,
    body
  });

  const responseBody = await backendRes.arrayBuffer();
  const responseHeaders = new Headers();
  backendRes.headers.forEach((val, key) => {
    if (!key.toLowerCase().startsWith('x-bff-')) {
      responseHeaders.set(key, val);
    }
  });

  return new Response(responseBody, {
    status: backendRes.status,
    headers: responseHeaders
  });
}
