/** Browser-safe support constants (no runtime dependencies): imported by client pages as `@ipr/shared/support`. */
export const SUPPORT_TOPICS = [
  'Disclosure Submission Help',
  'Tracking & Status Update',
  'Co-Inventor & Consent Issue',
  'Document Upload / Technical Issue',
  'Patent Stages & Legal Query',
  'Account & Password Support'
] as const;
export type SupportTopic = (typeof SUPPORT_TOPICS)[number];

export const ANNOUNCEMENT_AUDIENCES = ['Student', 'Faculty', 'Legal', 'Administrator'] as const;
