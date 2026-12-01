import { redirect } from 'next/navigation';

/** Stages are tracked on each case page; this page only showed mock data. */
export default function LegalStagesPage() {
  redirect('/legal/patents');
}
