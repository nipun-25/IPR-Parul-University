import { redirect } from 'next/navigation';

/** Patent cases are created automatically when the Administrator assigns Legal (migration 018). */
export default function LegalFilingPage() {
  redirect('/legal/patents');
}
