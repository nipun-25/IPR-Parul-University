import { redirect } from 'next/navigation';

/** Legal clearance is no longer a separate step (Cell Review replaces it, migration 018). */
export default function LegalReviewedPage() {
  redirect('/legal/patents');
}
