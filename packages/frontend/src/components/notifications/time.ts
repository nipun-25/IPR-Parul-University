/** "just now", "5 min ago", "3 h ago", "2 d ago", or the date for anything older than a week. */
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';
  const seconds = Math.max(0, Math.round((now.getTime() - then.getTime()) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days <= 7) return `${days} d ago`;
  return then.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Only relative portal paths are followed; anything else is ignored. */
export function safePortalLink(link: string | null | undefined): string | null {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : null;
}

export const NOTIFICATIONS_PATH: Record<'Student' | 'Faculty' | 'Legal' | 'Administrator', string> = {
  Student: '/student/notifications',
  Faculty: '/faculty/notifications',
  Legal: '/legal/notifications',
  Administrator: '/admin/notifications'
};
