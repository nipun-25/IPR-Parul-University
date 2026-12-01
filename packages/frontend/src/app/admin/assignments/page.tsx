import { redirect } from 'next/navigation';

/**
 * The old Reviewer assignment page is obsolete (no Reviewer role in the approved
 * four-portal architecture). Legal is assigned from the disclosure list/detail.
 */
export default function AdminAssignmentsPage() {
  redirect('/admin/disclosures');
}
