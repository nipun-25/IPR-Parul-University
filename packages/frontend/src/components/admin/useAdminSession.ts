'use client';

import { usePortalSession, type PortalSessionState, type PortalSessionUser } from '../session/usePortalSession';

export type AdminSessionUser = PortalSessionUser;
export type AdminSessionState = PortalSessionState;

/** Administrator session via the BFF; see usePortalSession. */
export function useAdminSession(): AdminSessionState {
  return usePortalSession('Administrator');
}
