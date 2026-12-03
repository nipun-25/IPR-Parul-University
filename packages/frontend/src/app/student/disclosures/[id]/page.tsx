import { redirect } from 'next/navigation';

/** Submitted disclosures are followed on the tracking page; drafts are edited in the full form. */
export default function StudentDisclosureDetailPage() {
  redirect('/student/tracking');
}
