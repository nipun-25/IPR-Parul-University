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

  try {
    const body = await request.arrayBuffer();
    const backendRes = await fetch(targetUrl, {
      method: 'POST',
      headers: forwardHeaders,
      body,
      cache: 'no-store',
      redirect: 'manual'
    });

    const responseBody = await backendRes.arrayBuffer();
    const responseHeaders = new Headers({
      'Cache-Control': 'no-store'
    });
    backendRes.headers.forEach((val, key) => {
      const lower = key.toLowerCase();
      if (!lower.startsWith('x-bff-') && lower !== 'set-cookie') {
        responseHeaders.set(key, val);
      }
    });

    const getSetCookie = (backendRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies = typeof getSetCookie === 'function' ? getSetCookie.call(backendRes.headers) : [];
    if (setCookies.length > 0) {
      for (const c of setCookies) {
        responseHeaders.append('Set-Cookie', c);
      }
    } else {
      const setCookie = backendRes.headers.get('set-cookie');
      if (setCookie) {
        responseHeaders.set('Set-Cookie', setCookie);
      }
    }

    return new Response(responseBody, {
      status: backendRes.status,
      headers: responseHeaders
    });
  } catch {
    return new Response(
      JSON.stringify({
        code: 'AUTH_SERVICE_UNAVAILABLE',
        message: 'Unable to contact the authentication service.'
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store'
        }
      }
    );
  }
}
