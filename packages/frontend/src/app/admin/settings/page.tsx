import { redirect } from 'next/navigation';

/** The settings page only showed controls that saved nothing. Real settings return with the features they control. */
export default function AdminSettingsPage() {
  redirect('/admin/dashboard');
}
