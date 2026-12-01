'use client';

import { useParams } from 'next/navigation';
import StudentDisclosureForm from '../../../../../components/student/StudentDisclosureForm';

export default function FacultyEditDisclosurePage() {
  const params = useParams();
  return <StudentDisclosureForm portalRole="Faculty" disclosureId={params?.id as string} />;
}
