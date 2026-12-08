/** POST to a public sign-in endpoint: fetches the pre-auth CSRF token first, as the login page does. */
export async function postWithPreAuthCsrf(path: string, body: unknown): Promise<{ ok: boolean; data: { message?: string; detail?: string } }> {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';
  const csrfRes = await fetch(`${backendUrl}/api/v1/auth/csrf`, { credentials: 'include' });
  if (!csrfRes.ok) throw new Error('CSRF_BOOTSTRAP_FAILED');
  const { csrfToken } = await csrfRes.json();
  const res = await fetch(`${backendUrl}/api/v1/auth/${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(body)
  });
  return { ok: res.ok, data: await res.json() };
}
