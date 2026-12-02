'use client';

import React from 'react';
import { NotificationsInbox } from '../../../components/notifications/NotificationsInbox';

/** Real notifications from the database (migration 019); replaces the earlier mock page. */
export default function AdminNotificationsPage() {
  return <NotificationsInbox role="Administrator" />;
}
