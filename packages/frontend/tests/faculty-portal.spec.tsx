import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import FacultyDashboard from '../src/app/faculty/dashboard/page';
import FacultyDisclosuresPage from '../src/app/faculty/disclosures/page';
import FacultyCreateDisclosurePage from '../src/app/faculty/create/page';
import StudentCreateDisclosurePage from '../src/app/student/create/page';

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
  useParams: () => ({ id: 'mock-disclosure-id' })
}));

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('Faculty Portal Integration Tests', () => {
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

  it('Faculty Dashboard sends an unauthenticated visitor to sign in and shows no sample people or disclosures', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('Network error / unauthenticated'));
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<FacultyDashboard />);
    });

    await act(async () => {
      await flushPromises();
    });

    expect(container.textContent).toContain('Faculty Research & Innovation Portal');
    expect(container.textContent).not.toContain('UI Preview');
    expect(container.textContent).not.toContain('Dr. Ramesh Patel');
    expect(container.textContent).not.toContain('Renewable Energy');
    expect(pushMock).toHaveBeenCalledWith('/login');
  });

  it('Faculty Dashboard renders live disclosures when authenticated session exists', async () => {
    const mockFacultyUser = {
      id: 'fac-1111-2222-3333-4444',
      email: 'dr.ramesh.patel@paruluniversity.ac.in',
      fullName: 'Dr. Ramesh Patel',
      activeRoles: ['Faculty'],
      isActive: true
    };

    const mockLiveDisclosures = [
      {
        id: 'disc-fac-001',
        trackingNumber: 'PU-IPR-2026-0088',
        title: 'Nanomaterial Solid-State Battery Electrolyte',
        status: 'SUBMITTED',
        primaryInventorId: mockFacultyUser.id,
        assignedReviewerId: null,
        reviewStatus: 'UNASSIGNED',
        legalClearanceStatus: 'PENDING',
        createdAt: '2026-11-27T10:00:00.000Z',
        updatedAt: '2026-11-27T10:00:00.000Z'
      }
    ];

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/v1/auth/session')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            authenticated: true,
            user: mockFacultyUser,
            csrfToken: 'faculty-csrf-test-token'
          })
        };
      }
      if (url.includes('/api/bff/disclosures')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            disclosures: mockLiveDisclosures
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<FacultyDashboard />);
    });

    await act(async () => {
      await flushPromises();
    });

    expect(container.textContent).toContain('Faculty Research & Innovation Portal');
    expect(container.textContent).toContain('Dr. Ramesh Patel');
    expect(container.textContent).toContain('Nanomaterial Solid-State Battery Electrolyte');
    expect(container.textContent).toContain('PU-IPR-2026-0088');
    expect(container.textContent).toContain('SUBMITTED');
  });

  it('Faculty Disclosures Page shows an error state instead of mock rows when fetch fails', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('unauthenticated'));
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<FacultyDisclosuresPage />);
    });

    await act(async () => {
      await flushPromises();
    });

    expect(container.textContent).toContain('My Research Disclosures');
    expect(container.textContent).toContain('Network error while loading your disclosures');
    expect(container.textContent).not.toContain('Tracking No.');
  });

  it('Faculty Create Disclosure Page uses the shared four-step form without Enrollment Number', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        authenticated: true,
        user: { id: 'faculty-user-id', fullName: 'Dr. Ramesh Patel', email: 'dr.ramesh.patel@paruluniversity.ac.in', activeRoles: ['Faculty'] },
        csrfToken: 'test-csrf-123'
      })
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<FacultyCreateDisclosurePage />);
      await flushPromises();
    });

    expect(container.textContent).toContain('1. First Inventor Details');
    expect(container.textContent).toContain('Details of the Invention');
    expect(container.textContent).not.toContain('Enrollment Number');
    expect(container.querySelectorAll('button').length).toBeGreaterThan(4);
  });

  it('Student Create Disclosure Page still includes Enrollment Number', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ authenticated: true, user: { id: 'student-user-id', fullName: 'Student User', email: 'student@paruluniversity.ac.in' }, csrfToken: 'test-csrf-123' })
    }));

    await act(async () => {
      root?.unmount();
      root = createRoot(container);
      root.render(<StudentCreateDisclosurePage />);
      await flushPromises();
    });

    expect(container.textContent).toContain('Enrollment Number');
  });
});
