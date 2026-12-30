export interface TutorialStep {
  id: string;
  title: string;
  description: string;
  selector: string;
  pathHint?: string;
}

export const TUTORIAL_STORAGE_KEY = 'ipr_portal_tutorial_completed_v1';

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    id: 'intro',
    title: 'Welcome to the IPR Cell Portal',
    description:
      'Welcome to the Parul University IPR & Patent Cell Portal. Submit Invention Disclosure Forms (IDFs), track patent filings, and collaborate with the IPR Cell.',
    selector: '[data-tutorial="brand-header"]',
    pathHint: '/'
  },
  {
    id: 'dashboard',
    title: 'Dashboard Overview',
    description:
      'Your workspace header and dashboard display your active disclosures, patent stage counts, recent submissions, and leaderboard standings.',
    selector: '[data-tutorial="page-header"]',
    pathHint: '/dashboard'
  },
  {
    id: 'navigation',
    title: 'Main Navigation Menu',
    description:
      'Use the left sidebar to access Dashboard, Disclosures, Create Disclosure, Tracking, Leaderboard, Notifications, Resources & Policies, Help & Support, and My Profile.',
    selector: '[data-tutorial="sidebar-nav"]'
  },
  {
    id: 'profile',
    title: 'User Profile & Account',
    description:
      'View your signed-in name, institutional email, and role badge here, or click Logout to end your session securely.',
    selector: '[data-tutorial="user-profile"]',
    pathHint: '/profile'
  },
  {
    id: 'new-disclosure',
    title: 'Start a New Disclosure',
    description:
      'Click Create Disclosure to launch the 4-step Invention Disclosure Form (IDF) wizard.',
    selector: '[data-tutorial="nav-create"]',
    pathHint: '/create'
  },
  {
    id: 'disclosure-wizard',
    title: '4-Step Disclosure Wizard',
    description:
      'The form is organized into 4 process steps: 1. First Inventor Details, 2. Details of the Invention, 3. Detailed Description of the Project, and 4. Review and Submit.',
    selector: '[data-tutorial="page-content"]',
    pathHint: '/create'
  },
  {
    id: 'step1-inventors',
    title: 'Step 1: First Inventor & Co-Inventors',
    description:
      'Enter Enrollment/Employee ID, Institute, Department, Mobile, Address, Nationality, and upload your Signature (PDF, PNG, or JPG). You can also add internal or external co-inventors.',
    selector: '[data-tutorial="nav-create"]',
    pathHint: '/create'
  },
  {
    id: 'step2-invention',
    title: 'Step 2: Details of the Invention',
    description:
      'Provide the invention title, abstract, novelty, problem solved, public disclosure status, and royalty information.',
    selector: '[data-tutorial="nav-create"]',
    pathHint: '/create'
  },
  {
    id: 'step3-description-docs',
    title: 'Step 3: Project Description & Files',
    description:
      'Enter the complete technical description of the project and attach supporting documents or prototype files.',
    selector: '[data-tutorial="nav-create"]',
    pathHint: '/create'
  },
  {
    id: 'save-draft',
    title: 'Save Drafts Anytime',
    description:
      'Save incomplete disclosures as a draft at any point and resume editing later from Manage Drafts or My Disclosures.',
    selector: '[data-tutorial="nav-drafts"]',
    pathHint: '/drafts'
  },
  {
    id: 'step4-review-submit',
    title: 'Step 4: Review & Submit',
    description:
      'Review sections A–E (Inventor Details, Invention Details, Project Description, Supporting Documents, Public Disclosure & Royalty) with Modify links before final submission.',
    selector: '[data-tutorial="nav-disclosures"]',
    pathHint: '/disclosures'
  },
  {
    id: 'my-disclosures',
    title: 'My Disclosures & Dossier',
    description:
      'View all submitted disclosures, download dossier documents, and respond to any revision requests from the IPR Cell.',
    selector: '[data-tutorial="nav-disclosures"]',
    pathHint: '/disclosures'
  },
  {
    id: 'track-status',
    title: 'Submission & Patent Tracking',
    description:
      'Track every stage of your patent journey: Cell Review, Drafting, Filing, Publication, First Examination Report (FER), Hearing, and Grant.',
    selector: '[data-tutorial="nav-tracking"]',
    pathHint: '/tracking'
  },
  {
    id: 'notifications',
    title: 'Notifications & Updates',
    description:
      'Check the notification bell for real-time alerts on stage transitions, reviewer remarks, and upcoming hearing reminders.',
    selector: '[data-tutorial="notifications-bell"]',
    pathHint: '/notifications'
  },
  {
    id: 'support',
    title: 'Resources, Policies & Support',
    description:
      'Browse IP policies and templates in Resources & Policies, or click Help & Support in the top bar to contact the Parul University IPR Cell.',
    selector: '[data-tutorial="support-link"]',
    pathHint: '/support'
  }
];
