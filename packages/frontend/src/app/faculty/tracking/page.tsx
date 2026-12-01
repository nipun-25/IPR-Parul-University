'use client';

import React, { Suspense } from 'react';
import { MyTrackingView } from '../../../components/tracking/MyTrackingView';

export default function FacultyTrackingPage() {
  return (
    <Suspense fallback={null}>
      <MyTrackingView role="Faculty" />
    </Suspense>
  );
}
