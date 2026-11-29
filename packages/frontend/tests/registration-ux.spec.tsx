import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import LoginPage from '../src/app/login/page';
import RegisterPage from '../src/app/register/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn()
  })
}));

describe('Registration UX & Login Link Checks', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    vi.restoreAllMocks();
  });

  it('Login page displays Register and omits Create student account and Need to verify your email', async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<LoginPage />);
    });

    const registerLink = container.querySelector('[data-testid="register-link"]');
    expect(registerLink?.textContent).toBe('Register');
    expect(registerLink?.getAttribute('href')).toBe('/register');
    expect(container.textContent).not.toContain('Create student account');
    expect(container.textContent).not.toContain('Need to verify your email?');
  });

  it('Register page offers only Student and Faculty and submits selected role', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/v1/auth/csrf')) {
        return { ok: true, status: 200, json: async () => ({ csrfToken: 'csrf-reg' }) };
      }
      if (url.includes('/api/v1/auth/register')) {
        return { ok: true, status: 200, json: async () => ({ success: true, role: 'Faculty' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<RegisterPage />);
    });

    const roleSelect = container.querySelector('[data-testid="role-select"]') as HTMLSelectElement;
    const optionValues = Array.from(roleSelect.options).map((o) => o.value).filter(Boolean);
    expect(optionValues).toEqual(['Student', 'Faculty']);

    const fullNameEl = container.querySelector('[data-testid="fullname-input"]') as HTMLInputElement;
    const emailEl = container.querySelector('[data-testid="email-input"]') as HTMLInputElement;
    const pwdEl = container.querySelector('[data-testid="password-input"]') as HTMLInputElement;
    const confirmEl = container.querySelector('[data-testid="confirm-password-input"]') as HTMLInputElement;
    const termsEl = container.querySelector('[data-testid="terms-checkbox"]') as HTMLInputElement;
    const formEl = container.querySelector('[data-testid="register-form"]') as HTMLFormElement;

    const setVal = (el: HTMLInputElement | HTMLSelectElement, val: string) => {
      el.value = val;
      (el as unknown as { _valueTracker?: { setValue: (v: string) => void } })._valueTracker?.setValue('');
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };

    await act(async () => {
      setVal(roleSelect, 'Faculty');
      setVal(fullNameEl, 'Dr. Test Faculty');
      setVal(emailEl, 'faculty.test@paruluniversity.ac.in');
      setVal(pwdEl, 'StrongPass123!');
      setVal(confirmEl, 'StrongPass123!');
      termsEl.click();
    });

    await act(async () => {
      formEl.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/auth/register'),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          email: 'faculty.test@paruluniversity.ac.in',
          password: 'StrongPass123!',
          fullName: 'Dr. Test Faculty',
          role: 'Faculty'
        })
      })
    );
    expect(container.querySelector('[data-testid="registration-success"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="proceed-to-login"]')).not.toBeNull();
  });
});
