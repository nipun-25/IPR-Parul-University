
import { NextRequest, NextResponse } from 'next/server';

export async function GET(request: NextRequest): Promise<Response> {
  const backendOrigin =
    process.env.BACKEND_INTERNAL_URL || 'http://localhost:4000';

  const cookie = request.headers.get('cookie');

  if (!cookie) {
    return NextResponse.json(
      {
        authenticated: false,
        code: 'UNAUTHENTICATED',
        message: 'No active session found.'
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const backendRes = await fetch(
      `${backendOrigin}/api/v1/auth/session`,
      {
        method: 'GET',
        headers: { Cookie: cookie },
        cache: 'no-store',
        redirect: 'manual'
      }
    );

    const responseHeaders = new Headers({
      'Cache-Control': 'no-store'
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

    const payload: unknown = await backendRes.json().catch(() => null);

    if (!backendRes.ok) {
      return NextResponse.json(payload ?? {
        authenticated: false,
        code: 'SESSION_ERROR',
        message: 'Unable to validate the session.'
      }, {
        status: backendRes.status,
        headers: responseHeaders
      });
    }

    if (!payload || typeof payload !== 'object' || !('authenticated' in payload)) {
      return NextResponse.json(
        { code: 'INVALID_SESSION_RESPONSE' },
        { status: 502, headers: responseHeaders }
      );
    }

    const raw = payload as Record<string, unknown>;
    if (!raw.authenticated || !raw.user || typeof raw.user !== 'object') {
      return NextResponse.json(
        { authenticated: false, user: null },
        { status: 200, headers: responseHeaders }
      );
    }

    const session = payload as {
      authenticated: boolean;
      csrfToken?: string;
      expiresAt?: string;
      user: {
        id: string;
        email: string;
        fullName: string;
        activeRoles: string[];
        legalClassification?: string | null;
        mustChangePassword?: boolean;
      };
    };

    if (typeof session.csrfToken !== 'string' || !Array.isArray(session.user.activeRoles)) {
      return NextResponse.json(
        { code: 'INVALID_SESSION_RESPONSE' },
        { status: 502, headers: responseHeaders }
      );
    }

    return NextResponse.json({
      authenticated: session.authenticated,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
      user: {
        id: session.user.id,
        email: session.user.email,
        fullName: session.user.fullName,
        activeRoles: session.user.activeRoles,
        legalClassification: session.user.legalClassification ?? null,
        mustChangePassword: Boolean(session.user.mustChangePassword)
      }
    }, {
      status: 200,
      headers: responseHeaders
    });
  } catch {
    return NextResponse.json(
      {
        code: 'SESSION_SERVICE_UNAVAILABLE',
        message: 'Unable to contact the authentication service.'
      },
      {
        status: 503,
        headers: { 'Cache-Control': 'no-store' }
      }
    );
  }
}
