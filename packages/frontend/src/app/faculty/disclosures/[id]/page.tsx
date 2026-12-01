import { redirect } from 'next/navigation';

/**
 * The previous page here fell back to MOCK_DISCLOSURES and filled real records
 * with placeholder inventor data, and checked the session by calling the
 * backend directly instead of through the BFF. Send users to the live
 * disclosure workspace, which loads the real record through the BFF.
 */
export default function FacultyDisclosureDetailPage({ params }: { params: { id: string } }) {
  redirect(`/disclosures/${encodeURIComponent(params.id)}`);
}
