import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, afterEach, vi } from 'vitest';
import ForgotPasswordPage from '../src/app/forgot-password/page';
import ResetPasswordPage from '../src/app/reset-password/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Forgot and reset password pages', () => {
  let root: Root | null = null;
  let container: HTMLDivElement;

  afterEach(() => {
    if (root) act(() => root?.unmount());
    root = null;
    container?.remove();
    delete window.__PU_VERIFY_TOKEN__;
    vi.unstubAllGlobals();
  });

  const render = async (page: React.ReactElement) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container); root.render(page); });
  };
  const type = async (label: string, value: string) => {
    const el = container.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const submit = async () => {
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  };
  const stubApi = (ok: boolean, data: object) => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) =>
      url.endsWith('/csrf') ? { ok: true, json: async () => ({ csrfToken: 't' }) } : { ok, json: async () => data });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('asks the server for a link and only then says to check email', async () => {
    const fetchMock = stubApi(true, { message: 'sent' });
    await render(<ForgotPasswordPage />);
    await type('Email Address', 'Adviser@Firm.example');
    await submit();
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/api/v1/auth/forgot-password'))!;
    expect(JSON.parse(call[1].body)).toEqual({ email: 'adviser@firm.example' });
    expect(container.querySelector('[data-testid="forgot-success"]')).not.toBeNull();
  });

  it('shows the server error instead of claiming a link was sent', async () => {
    stubApi(false, { detail: 'Too many password reset requests.' });
    await render(<ForgotPasswordPage />);
    await type('Email Address', 'a@paruluniversity.ac.in');
    await submit();
    expect(container.textContent).toContain('Too many password reset requests.');
    expect(container.querySelector('[data-testid="forgot-success"]')).toBeNull();
  });

  it('has no form without a token from the email link', async () => {
    await render(<ResetPasswordPage />);
    expect(container.querySelector('[data-testid="reset-no-token"]')).not.toBeNull();
    expect(container.querySelector('form')).toBeNull();
  });

  it('sends the emailed token with the new password', async () => {
    window.__PU_VERIFY_TOKEN__ = 'ab'.repeat(32);
    const fetchMock = stubApi(true, { message: 'changed' });
    await render(<ResetPasswordPage />);
    await type('New password', 'NewPassw0rd!');
    await type('Confirm new password', 'NewPassw0rd!');
    await submit();
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/api/v1/auth/reset-password'))!;
    expect(JSON.parse(call[1].body)).toEqual({ token: 'ab'.repeat(32), newPassword: 'NewPassw0rd!' });
    expect(container.textContent).toContain('Password Reset Complete');
  });
});
