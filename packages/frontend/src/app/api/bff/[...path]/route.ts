import { NextRequest, NextResponse } from 'next/server';
import { BffForwarder } from '../../../../server/bff-client/bff-forwarder';
import { CookieSessionProvider } from '../../../../server/session/cookie-session-provider';

function createConfiguredForwarder(): BffForwarder | null {
  const backendOrigin = process.env.BACKEND_INTERNAL_URL || 'http://localhost:4000';
  const sharedSecretHex = process.env.BFF_SHARED_SECRET;
  const csrfSecret = process.env.CSRF_SECRET;

  if (!sharedSecretHex || sharedSecretHex.trim().length < 64 || !csrfSecret || csrfSecret.trim().length < 32) {
    return null;
  }

  const sessionProvider = new CookieSessionProvider(backendOrigin);
  return new BffForwarder({
    backendOrigin,
    sharedSecretHex,
    csrfSecret,
    sessionProvider
  });
}

async function handleRequest(request: NextRequest, params: { path: string[] }): Promise<Response> {
  const forwarder = createConfiguredForwarder();
  if (!forwarder) {
    return NextResponse.json(
      {
        status: 503,
        code: 'CONFIGURATION_ERROR',
        title: 'Server Configuration Error',
        detail: 'BFF_SHARED_SECRET or CSRF_SECRET is missing or invalid.'
      },
      { status: 503 }
    );
  }

  const subpath = '/' + (params.path || []).join('/');
  return forwarder.forwardRequest(request, subpath);
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return handleRequest(request, await params);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return handleRequest(request, await params);
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return handleRequest(request, await params);
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return handleRequest(request, await params);
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return handleRequest(request, await params);
}

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
