import { redirect } from 'next/navigation';

/**
 * The previous page here rendered MOCK_DISCLOSURES (falling back to the first
 * mock record for any unknown ID), so real disclosures were shown with
 * fabricated content and tracking numbers. Send users to the live disclosure
 * workspace, which loads the real record through the BFF.
 */
export default function StudentDisclosureDetailPage({ params }: { params: { id: string } }) {
  redirect(`/disclosures/${encodeURIComponent(params.id)}`);
}
