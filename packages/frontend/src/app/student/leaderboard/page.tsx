'use client';

import React from 'react';
import { LeaderboardView } from '../../../components/insights/LeaderboardView';

export default function StudentLeaderboardPage() {
  return <LeaderboardView role="Student" currentPath="/student/leaderboard" />;
}
