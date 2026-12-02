'use client';

import React from 'react';

import type { InstituteDto } from '@ipr/shared';
import type { InstitutesState } from './useInstitutes';

/**
 * Dropdown of the university's institutes. A value saved earlier that is no longer in the list
 * (renamed or deactivated) stays selectable so an old draft is not silently changed.
 */
export function InstituteSelect({ id, value, onChange, state, onRetry, className, disabled }: {
  id?: string;
  value: string;
  onChange: (name: string) => void;
  state: InstitutesState;
  onRetry?: () => void;
  className?: string;
  disabled?: boolean;
}) {
  if (state.kind === 'error') {
    return <div className="flex items-center gap-2 text-xs text-rose-700" role="alert">{state.message}{onRetry && <button type="button" onClick={onRetry} className="font-semibold underline">Retry</button>}</div>;
  }
  const list: InstituteDto[] = state.kind === 'ready' ? state.institutes : [];
  const known = list.some((i) => i.name === value);
  return (
    <select id={id} className={className} value={value} disabled={disabled || state.kind === 'loading'} onChange={(e) => onChange(e.target.value)}>
      <option value="">{state.kind === 'loading' ? 'Loading institutes…' : 'Select institute'}</option>
      {value && !known && state.kind === 'ready' && <option value={value}>{value}</option>}
      {list.map((i) => <option key={i.id} value={i.name}>{i.name}</option>)}
    </select>
  );
}
