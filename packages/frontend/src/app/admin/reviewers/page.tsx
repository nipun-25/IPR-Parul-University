import { redirect } from 'next/navigation';

/** Obsolete Reviewer directory: Legal officers are managed under /admin/legal. */
export default function AdminReviewersPage() {
  redirect('/admin/legal');
}
