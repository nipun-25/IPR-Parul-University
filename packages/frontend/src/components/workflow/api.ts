import type { PatentWorkflowDto } from '@ipr/shared';

type Json = Record<string, unknown>;

const errorText = (data: Json, fallback: string): string =>
  (typeof data.detail === 'string' && data.detail) || (typeof data.message === 'string' && data.message) || fallback;

/** POST JSON through the BFF with the CSRF token; throws a readable message when the server refuses. */
export async function postJson(path: string, body: unknown, csrf: string, fallback = 'That action could not be completed.'): Promise<Json> {
  const res = await fetch(`/api/bff${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    body: JSON.stringify(body)
  });
  const data = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok) throw new Error(errorText(data, fallback));
  return data;
}

/** The case's hearing date, Cell Review decisions and pending revision request. */
export async function fetchWorkflow(patentId: string): Promise<PatentWorkflowDto> {
  const res = await fetch(`/api/bff/patents/${encodeURIComponent(patentId)}/workflow`, { credentials: 'include', cache: 'no-store' });
  const data = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok || !data.workflow) throw new Error(errorText(data, 'Unable to load this case\'s workflow details.'));
  return data.workflow as PatentWorkflowDto;
}
