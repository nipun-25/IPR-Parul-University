'use client';

import React from 'react';
import { MyDisclosuresList } from '../../../components/disclosures/MyDisclosuresList';

export default function StudentDisclosuresPage() {
  return (
    <MyDisclosuresList
      role="Student"
      title="My Invention Disclosures"
      subtitle="Your saved drafts and submitted invention disclosures"
      createLabel="New Disclosure"
    />
  );
}
