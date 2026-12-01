import { redirect } from 'next/navigation';

/** Profile showed mock data; it returns when a real profile page is built. */
export default function LegalProfilePage() {
  redirect('/legal/dashboard');
}
