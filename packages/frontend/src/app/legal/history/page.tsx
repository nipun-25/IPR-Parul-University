import { redirect } from 'next/navigation';

/** Closed cases are listed under My Patent Cases; this page only showed mock data. */
export default function LegalHistoryPage() {
  redirect('/legal/patents');
}
