export interface Countdown {
  state: 'upcoming' | 'today' | 'past';
  /** Whole days, hours and minutes left (zero once the time has passed). */
  days: number;
  hours: number;
  minutes: number;
  label: string;
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** Time left until `targetIso`, counted from `nowMs`. Never invents a date: a bad value reads as "past". */
export function describeCountdown(targetIso: string, nowMs: number): Countdown {
  const target = new Date(targetIso).getTime();
  if (Number.isNaN(target) || target <= nowMs) {
    return { state: 'past', days: 0, hours: 0, minutes: 0, label: 'The hearing time has passed' };
  }
  const totalMinutes = Math.floor((target - nowMs) / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days === 0) {
    const parts = [hours > 0 ? plural(hours, 'hour') : '', plural(minutes, 'minute')].filter(Boolean);
    return { state: 'today', days, hours, minutes, label: `${parts.join(' ')} left` };
  }
  return { state: 'upcoming', days, hours, minutes, label: `${plural(days, 'day')} ${plural(hours, 'hour')} left` };
}

export function formatHearing(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
}

/** Value for <input type="datetime-local"> (local time, minute precision). */
export function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
