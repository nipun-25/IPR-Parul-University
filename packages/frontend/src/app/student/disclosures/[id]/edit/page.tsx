'use client';

import { useParams } from 'next/navigation';
import StudentDisclosureForm from '../../../../../components/student/StudentDisclosureForm';

export default function StudentEditDisclosurePage() {
  const params = useParams();
  return <StudentDisclosureForm portalRole="Student" disclosureId={params?.id as string} />;
}
