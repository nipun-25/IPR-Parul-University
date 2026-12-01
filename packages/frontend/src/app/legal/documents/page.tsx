import { redirect } from 'next/navigation';

/** Documents are listed on each case page; this page only showed mock data. */
export default function LegalDocumentsPage() {
  redirect('/legal/patents');
}
