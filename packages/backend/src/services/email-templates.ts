export interface RenderedEmail {
  readonly subject: string;
  readonly text: string;
}

export class UnknownEmailTemplateError extends Error {
  constructor(template: string) {
    super(`Unknown email template: ${template}`);
    this.name = 'UnknownEmailTemplateError';
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** Header values must be a single line. */
const oneLine = (v: string): string => v.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);

const SIGNATURE = ['', 'Regards,', 'IPR Cell, Parul University'].join('\n');

/**
 * Plain-text emails queued by the database (public.outbox_tasks, task_type SEND_EMAIL).
 * `data` is built by the database triggers; `baseUrl` is the public portal address.
 */
export function renderEmailTemplate(template: string, data: Record<string, unknown>, baseUrl: string): RenderedEmail {
  const title = str(data.title) || 'your disclosure';
  const trackingNumber = str(data.trackingNumber);
  const link = str(data.link);
  const where = link.startsWith('/') ? `${baseUrl}${link}` : `${baseUrl}/login`;

  switch (template) {
    case 'DISCLOSURE_SUBMITTED':
      return {
        subject: oneLine(`Disclosure submitted: ${trackingNumber || title}`),
        text: [
          'Dear Researcher,',
          '',
          `Your invention disclosure "${title}" has been submitted to the IPR Cell.`,
          trackingNumber ? `Tracking number: ${trackingNumber}` : '',
          '',
          `You can follow its progress at: ${where}`,
          SIGNATURE
        ].filter((line, i, all) => !(line === '' && all[i - 1] === '')).join('\n')
      };

    case 'STAGE_CHANGED': {
      const stageLabel = str(data.stageLabel) || str(data.stage);
      const closed = data.closed === true;
      const headline = closed
        ? `Your patent case was closed as ${stageLabel}.`
        : `Your project has reached the ${stageLabel} stage.`;
      return {
        subject: oneLine(closed
          ? `Patent case ${trackingNumber || title} closed as ${stageLabel}`
          : `Your project has reached ${stageLabel}${trackingNumber ? ` (${trackingNumber})` : ''}`),
        text: [
          'Dear Researcher,',
          '',
          headline,
          '',
          `Disclosure: ${title}`,
          trackingNumber ? `Tracking number: ${trackingNumber}` : '',
          `Stage: ${stageLabel}`,
          '',
          `Track it here: ${where}`,
          SIGNATURE
        ].filter((line, i, all) => !(line === '' && all[i - 1] === '')).join('\n')
      };
    }

    case 'REVISION_REQUESTED': {
      const remark = str(data.remark);
      return {
        subject: oneLine(`Revision requested: ${trackingNumber || title}`),
        text: [
          'Dear Researcher,',
          '',
          'The IPR Cell has reviewed your invention disclosure and asked you to revise it before it can proceed.',
          '',
          `Disclosure: ${title}`,
          trackingNumber ? `Tracking number: ${trackingNumber}` : '',
          remark ? `Remark from the IPR Cell: ${remark}` : '',
          '',
          `Your disclosure is open for editing again. Please update it and submit it once more: ${where}`,
          SIGNATURE
        ].filter((line, i, all) => !(line === '' && all[i - 1] === '')).join('\n')
      };
    }

    case 'HEARING_SCHEDULED': {
      const when = str(data.when);
      const notes = str(data.notes);
      return {
        subject: oneLine(`Hearing date set${trackingNumber ? ` (${trackingNumber})` : ''}${when ? `: ${when}` : ''}`),
        text: [
          'Dear Researcher,',
          '',
          `The hearing for your patent case has been scheduled${when ? ` for ${when}` : ''}.`,
          '',
          `Disclosure: ${title}`,
          trackingNumber ? `Tracking number: ${trackingNumber}` : '',
          notes ? `Notes: ${notes}` : '',
          '',
          `Details: ${where}`,
          SIGNATURE
        ].filter((line, i, all) => !(line === '' && all[i - 1] === '')).join('\n')
      };
    }

    default:
      throw new UnknownEmailTemplateError(template);
  }
}
