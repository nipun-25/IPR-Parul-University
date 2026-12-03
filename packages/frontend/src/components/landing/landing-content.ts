/**
 * Landing page copy. Text comes from the IPR Cell's supplied draft, corrected where it described features this
 * portal does not have (there is no Reviewer role, and inventor-consent verification and legal clearance are not
 * portal steps). Nothing here is invented: contact details come from the environment and are simply left out
 * until the IPR Cell supplies them.
 */
export const HOW_IT_WORKS = [
  { title: 'Create your account', text: 'Register as a student or faculty member, verify your e-mail and sign in to your portal.' },
  { title: 'Submit your disclosure', text: 'Fill out the invention disclosure form, add co-inventors and upload supporting documents.' },
  { title: 'Receive your tracking number', text: 'Get a unique case ID as soon as your disclosure is submitted.' },
  { title: 'IPR Cell review & legal filing', text: 'The IPR Cell reviews your disclosure. Legal officers then handle patent drafting and filing.' },
  { title: 'Track to patent grant', text: 'Follow your case across all seven stages right from your dashboard.' }
] as const;

export const PATENT_JOURNEY = [
  { title: 'Cell Review', text: 'The IPR Cell reviews your submitted disclosure. It can accept it, ask you to revise and resubmit it with remarks, or reject it.' },
  { title: 'Drafting', text: 'Patent specifications and statutory forms are prepared for your accepted invention.' },
  { title: 'Filing', text: 'Your patent application is filed with the patent office and its official application number is recorded in the portal.' },
  { title: 'Publication', text: 'Your patent application is published by the patent office.' },
  { title: 'First Examination Report (FER)', text: 'The Legal team reviews the objections raised by the patent examiner and prepares a formal response.' },
  { title: 'Hearing', text: 'If required, a hearing is held before the patent controller. The date is recorded in the portal and you see a countdown.' },
  { title: 'Grant', text: 'Once all examination requirements are satisfied, your patent is granted.' }
] as const;

/** General explanations supplied by the IPR Cell's draft; to be verified by the IPR Cell. */
export const IP_TYPES = [
  { title: 'Patent', text: 'Protects new and useful inventions, such as products, processes or technical improvements, for a limited period. In return for public disclosure, it gives the owner the legal right to stop others from making, using or selling the invention without permission.' },
  { title: 'Copyright', text: 'Protects original creative and academic works, including software code, research writings, books, videos and artistic designs. It gives creators control over how their work is copied, distributed or adapted.' },
  { title: 'Trademark', text: 'Protects brand names, logos, taglines and symbols that distinguish a product or service from others. It helps institutions, startups and researchers build a recognizable and legally protected brand identity.' },
  { title: 'Design', text: 'Protects the unique visual appearance, shape, pattern or configuration of a manufactured product. It covers how a product looks rather than the technical way it works.' }
] as const;

export const WHO_IT_IS_FOR = [
  { title: 'Students', text: 'Turn your academic projects, prototypes and capstone ideas into protected intellectual property. Submit disclosures easily and track your case at every stage.' },
  { title: 'Faculty', text: 'Disclose research outcomes, lab innovations and funded project inventions in one place. Add student researchers and external partners as co-inventors.' },
  { title: 'Legal officers', text: 'Manage assigned cases and guide patent applications through drafting, filing, FER responses, hearings and final grant.' },
  { title: 'Administrators', text: 'Oversee all university disclosures, assign legal officers, and monitor institutional IP metrics and audit logs.' }
] as const;

export const CONFIDENTIALITY_NOTE = 'All invention disclosures, attachments and case communications submitted through this portal are treated as strictly confidential and are accessible only to authorized personnel.';

export interface ContactDetails { email: string; phone: string; address: string; hours: string }

/** Contact details of the IPR Cell, from the environment; any that are not set are left out of the page. */
// Each variable is read literally so Next.js can inline it into client bundles as well as server renders.
const PUBLIC_ENV: Record<string, string | undefined> = {
  NEXT_PUBLIC_IPR_CELL_EMAIL: process.env.NEXT_PUBLIC_IPR_CELL_EMAIL,
  NEXT_PUBLIC_IPR_CELL_PHONE: process.env.NEXT_PUBLIC_IPR_CELL_PHONE,
  NEXT_PUBLIC_IPR_CELL_ADDRESS: process.env.NEXT_PUBLIC_IPR_CELL_ADDRESS,
  NEXT_PUBLIC_IPR_CELL_HOURS: process.env.NEXT_PUBLIC_IPR_CELL_HOURS
};

export function contactDetails(env: Record<string, string | undefined> = PUBLIC_ENV): ContactDetails {
  const v = (k: string) => (env[k] ?? '').trim();
  return {
    email: v('NEXT_PUBLIC_IPR_CELL_EMAIL'),
    phone: v('NEXT_PUBLIC_IPR_CELL_PHONE'),
    address: v('NEXT_PUBLIC_IPR_CELL_ADDRESS'),
    hours: v('NEXT_PUBLIC_IPR_CELL_HOURS')
  };
}
