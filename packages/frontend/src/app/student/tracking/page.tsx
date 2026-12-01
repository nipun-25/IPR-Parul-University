'use client';

import React, { Suspense } from 'react';
import { MyTrackingView } from '../../../components/tracking/MyTrackingView';

export default function StudentTrackingPage() {
  return (
    <Suspense fallback={null}>
      <MyTrackingView role="Student" />
    </Suspense>
  );
}
