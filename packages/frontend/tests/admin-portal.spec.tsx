import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import AdminAuditPage from '../src/app/admin/audit/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pushMock = vi.fn();
const mockRouter = {
  push: pushMock,
  replace: vi.fn(),
  prefetch: vi.fn(),
  back: vi.fn()
};

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useParams: () => ({ id: 'mock-disclosure-id' }),
  useSearchParams: () => new URLSearchParams()
}));

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('Administrator Portal Integration Tests', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    pushMock.mockClear();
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

  describe('Admin Pending Gateways Transparency', () => {
    it('Admin Audit page clearly displays pending database gateway status banner', async () => {
      await act(async () => {
        root = createRoot(container);
        root.render(<AdminAuditPage />);
      });

      expect(container.textContent).toContain('Gateway Status (Pending Migration)');
      expect(container.textContent).toContain('list_security_audit_events_v1');
      expect(container.textContent).toContain('PREVIEW / PENDING GATEWAY');
    });
  });
});
