'use client';

import React from 'react';
import { LeaderboardView } from '../../../components/insights/LeaderboardView';

export default function AdministratorLeaderboardPage() {
  return <LeaderboardView role="Administrator" currentPath="/admin/leaderboard" />;
}
