import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import AdminReportsPage from '../src/app/admin/reports/page';
import LegalReportsPage from '../src/app/legal/reports/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockRouter = {
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
  back: vi.fn()
};

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams()
}));

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('Phase 2 Step 5: Search & Reports Integration Tests', () => {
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

  describe('1. Institutional Reports & Analytics (/admin/reports & /legal/reports)', () => {
    it('Admin Reports renders live metrics from /api/bff/reports/summary', async () => {
      const mockAdminUser = {
        id: 'usr-admin-001',
        email: 'dean.rnd@paruluniversity.ac.in',
        fullName: 'Dr. Dean Research',
        activeRoles: ['Administrator'],
        isActive: true
      };

      const mockSummary = {
        totalDisclosures: 15,
        byStatus: { APPROVED: 8, SUBMITTED: 5, DRAFT: 2 },
        byReviewStatus: { UNASSIGNED: 2, ASSIGNED: 3, IN_PROGRESS: 2, COMPLETED: 8 },
        byLegalClearanceStatus: { NOT_STARTED: 4, PENDING: 3, CLEARED: 7, REJECTED: 1 },
        recentActivity: []
      };

      const fetchMock = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/v1/auth/session')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ authenticated: true, user: mockAdminUser })
          };
        }
        if (url.includes('/api/bff/reports/summary')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ success: true, summary: mockSummary })
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      });
      vi.stubGlobal('fetch', fetchMock);

      await act(async () => {
        root = createRoot(container);
        root.render(<AdminReportsPage />);
      });

      await act(async () => {
        await flushPromises();
        await flushPromises();
      });

      expect(container.textContent).toContain('Live Institutional Analytics Connected');
      expect(container.textContent).toContain('LIVE DATABASE METRICS');
      expect(container.textContent).toContain('15'); // Total Disclosures
      expect(container.textContent).toContain('8 filings'); // Approved filings
      expect(container.textContent).toContain('7'); // Cleared for IPO
    });

    it('Admin Reports falls back to UI Demonstration Analytics when unauthenticated', async () => {
      const fetchMock = vi.fn().mockRejectedValue(new Error('Unauthenticated'));
      vi.stubGlobal('fetch', fetchMock);

      await act(async () => {
        root = createRoot(container);
        root.render(<AdminReportsPage />);
      });

      await act(async () => {
        await flushPromises();
      });

      expect(container.textContent).toContain('UI Demonstration Analytics');
      expect(container.textContent).toContain('DEMO METRICS');
      expect(container.textContent).toContain('Export Authoritative CSV');
    });

    it('Legal Reports renders live statutory summary when Legal session is active', async () => {
      const mockLegalUser = {
        id: 'usr-legal-001',
        email: 'legal.officer@paruluniversity.ac.in',
        fullName: 'Adv. Rajesh Mehta',
        activeRoles: ['Legal'],
        isActive: true
      };

      const mockSummary = {
        totalDisclosures: 5,
        byStatus: { APPROVED: 5, SUBMITTED: 0, DRAFT: 0 },
        byReviewStatus: { UNASSIGNED: 0, ASSIGNED: 0, IN_PROGRESS: 0, COMPLETED: 5 },
        byLegalClearanceStatus: { NOT_STARTED: 0, PENDING: 2, CLEARED: 3, REJECTED: 0 },
        recentActivity: []
      };

      const fetchMock = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/v1/auth/session')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ authenticated: true, user: mockLegalUser })
          };
        }
        if (url.includes('/api/bff/reports/summary')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ success: true, summary: mockSummary })
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      });
      vi.stubGlobal('fetch', fetchMock);

      await act(async () => {
        root = createRoot(container);
        root.render(<LegalReportsPage />);
      });

      await act(async () => {
        await flushPromises();
        await flushPromises();
      });

      expect(container.textContent).toContain('Live Legal Analytics Connected');
      expect(container.textContent).toContain('LIVE GATEWAY DATA');
      expect(container.textContent).toContain('5'); // Total Inventions
      expect(container.textContent).toContain('3 cases'); // Cleared cases
    });

    it('triggers CSV download from authoritative /api/bff/reports/export/disclosures.csv', async () => {
      const mockBlob = new Blob(['ID,Tracking Number,Title\n1,PU-001,Drone\n'], { type: 'text/csv' });
      const fetchMock = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/bff/reports/export/disclosures.csv')) {
          return {
            ok: true,
            status: 200,
            blob: async () => mockBlob
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      });
      vi.stubGlobal('fetch', fetchMock);

      // Mock URL.createObjectURL and revokeObjectURL
      const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-url');
      const revokeObjectURLMock = vi.fn();
      window.URL.createObjectURL = createObjectURLMock;
      window.URL.revokeObjectURL = revokeObjectURLMock;

      await act(async () => {
        root = createRoot(container);
        root.render(<AdminReportsPage />);
      });

      await act(async () => {
        await flushPromises();
      });

      const exportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Export Authoritative CSV')
      );
      expect(exportBtn).toBeDefined();

      await act(async () => {
        exportBtn?.click();
        await flushPromises();
      });

      expect(fetchMock).toHaveBeenCalledWith('/api/bff/reports/export/disclosures.csv', expect.anything());
      expect(createObjectURLMock).toHaveBeenCalledWith(mockBlob);
      expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-url');
    });
  });
});
