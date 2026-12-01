'use client';

import React from 'react';
import { MyDisclosuresList } from '../../../components/disclosures/MyDisclosuresList';

export default function FacultyDisclosuresPage() {
  return (
    <MyDisclosuresList
      role="Faculty"
      title="My Research Disclosures"
      subtitle="Your saved drafts and submitted research disclosures"
      createLabel="Create Disclosure"
    />
  );
}
