import { AllRole } from '../constants/roles.constants.js';

export const OPERATION_SCOPES = [
  'OP_SUBMIT_DISCLOSURE',
  'OP_VIEW_DISCLOSURE',
  'OP_CREATE_DRAFT',
  'OP_UPDATE_DRAFT',
  'OP_UPLOAD_ATTACHMENT',
  'OP_CREATE_CONSENT',
  'OP_VERIFY_CONSENT',
  'OP_REVOKE_CONSENT',
  'OP_CANCEL_CONSENT_INVITATION',
  'OP_ABANDON_ATTACHMENT',
  'OP_ASSIGN_REVIEWER',
  'OP_REVIEW_EVALUATION',
  'OP_LEGAL_CLEARANCE',
  'OP_CREATE_PATENT_APPLICATION',
  'OP_ASSIGN_LEGAL_OFFICER',
  'OP_ADMIN_LEGAL_TAKEOVER',
  'OP_TRANSITION_PATENT_STAGE',
  'OP_ADMIN_MANAGE_USERS',
  'OP_VIEW_NOTIFICATIONS',
  'OP_MANAGE_NOTIFICATIONS',
  'OP_VIEW_AUDIT_LOG',
  'OP_DOWNLOAD_ATTACHMENT',
  'OP_DECIDE_CELL_REVIEW',
  'OP_SET_PATENT_HEARING',
  'OP_VIEW_PATENT_WORKFLOW',
  'OP_PATENT_CHAT',
  'OP_UPLOAD_CHAT_ATTACHMENT',
  'OP_VIEW_INSTITUTES',
  'OP_MANAGE_INSTITUTES',
  'OP_VIEW_AGENT_PROFILE',
  'OP_MANAGE_AGENT_PROFILE',
  'OP_SET_FILING_DETAILS',
  'OP_PATENT_REPORT',
  'OP_GENERATE_FORMS',
  'OP_DOWNLOAD_DOSSIER',
  'OP_VIEW_LEADERBOARD',
  'OP_VIEW_ANALYTICS',
  'OP_VIEW_CALENDAR',
  'OP_VIEW_SUPPORT',
  'OP_SEND_SUPPORT_MESSAGE',
  'OP_MANAGE_SUPPORT',
  'OP_VIEW_LIBRARY',
  'OP_MANAGE_LIBRARY',
  'OP_DELETE_DRAFT',
  'OP_WITHDRAW_DISCLOSURE'
] as const;

export type OperationScope = (typeof OPERATION_SCOPES)[number];

export interface ScopeDefinition {
  readonly scope: OperationScope;
  readonly permittedMethods: readonly ('GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE')[];
  readonly permittedRoles: readonly AllRole[];
  readonly description: string;
}

export const OPERATION_SCOPE_REGISTRY: Record<OperationScope, ScopeDefinition> = {
  OP_SUBMIT_DISCLOSURE: {
    scope: 'OP_SUBMIT_DISCLOSURE',
    permittedMethods: ['POST'],
    permittedRoles: ['Faculty', 'Student'],
    description: 'Final submission of invention disclosure snapshot by primary inventor'
  },
  OP_VIEW_DISCLOSURE: {
    scope: 'OP_VIEW_DISCLOSURE',
    permittedMethods: ['GET'],
    permittedRoles: ['Administrator', 'Reviewer', 'Legal', 'Faculty', 'Student'],
    description: 'Query disclosure details, evaluations, patent applications, and attachment metadata'
  },
  OP_CREATE_DRAFT: {
    scope: 'OP_CREATE_DRAFT',
    permittedMethods: ['POST'],
    permittedRoles: ['Faculty', 'Student'],
    description: 'Initialize a new invention disclosure draft by primary inventor'
  },
  OP_UPDATE_DRAFT: {
    scope: 'OP_UPDATE_DRAFT',
    permittedMethods: ['PUT', 'PATCH'],
    permittedRoles: ['Faculty', 'Student'],
    description: 'Update metadata or inventor roster in an existing draft by primary inventor'
  },
  OP_UPLOAD_ATTACHMENT: {
    scope: 'OP_UPLOAD_ATTACHMENT',
    permittedMethods: ['POST'],
    permittedRoles: ['Faculty', 'Student'],
    description: 'Initiate attachment upload to quarantine storage by primary inventor'
  },
  OP_CREATE_CONSENT: {
    scope: 'OP_CREATE_CONSENT',
    permittedMethods: ['POST'],
    permittedRoles: ['Faculty', 'Student'],
    description: 'Create consent token requests for co-inventors by primary inventor'
  },
  OP_VERIFY_CONSENT: {
    scope: 'OP_VERIFY_CONSENT',
    permittedMethods: ['POST'],
    permittedRoles: ['Administrator'],
    description: 'Administrative verification of submitted inventor signature evidence'
  },
  OP_REVOKE_CONSENT: {
    scope: 'OP_REVOKE_CONSENT',
    permittedMethods: ['POST'],
    permittedRoles: ['Faculty', 'Student'],
    description: 'Revoke previously granted inventor consent by consenting inventor'
  },
  OP_CANCEL_CONSENT_INVITATION: {
    scope: 'OP_CANCEL_CONSENT_INVITATION',
    permittedMethods: ['POST'],
    permittedRoles: ['Faculty', 'Student'],
    description: 'Cancel pending consent invitation for co-inventor by primary inventor'
  },
  OP_ABANDON_ATTACHMENT: {
    scope: 'OP_ABANDON_ATTACHMENT',
    permittedMethods: ['POST'],
    permittedRoles: ['Faculty', 'Student'],
    description: 'Abandon an uncompleted, failed, or infected attachment upload by primary inventor'
  },
  OP_ASSIGN_REVIEWER: {
    scope: 'OP_ASSIGN_REVIEWER',
    permittedMethods: ['POST'],
    permittedRoles: ['Administrator'],
    description: 'Institutional administrative assignment of peer reviewer to submitted disclosure'
  },
  OP_REVIEW_EVALUATION: {
    scope: 'OP_REVIEW_EVALUATION',
    permittedMethods: ['POST'],
    permittedRoles: ['Reviewer'],
    description: 'Submit peer or institutional review evaluation by assigned reviewer'
  },
  OP_LEGAL_CLEARANCE: {
    scope: 'OP_LEGAL_CLEARANCE',
    permittedMethods: ['POST'],
    permittedRoles: ['Legal', 'Administrator'],
    description: 'Submit legal search clearance and patentability assessment by assigned legal officer or institutional administrator'
  },
  OP_CREATE_PATENT_APPLICATION: {
    scope: 'OP_CREATE_PATENT_APPLICATION',
    permittedMethods: ['POST'],
    permittedRoles: ['Legal', 'Administrator'],
    description: 'Create formal patent application docket from cleared disclosure'
  },
  OP_ASSIGN_LEGAL_OFFICER: {
    scope: 'OP_ASSIGN_LEGAL_OFFICER',
    permittedMethods: ['POST'],
    permittedRoles: ['Administrator'],
    description: 'Institutional administrative assignment of legal officer to disclosure or patent application'
  },
  OP_ADMIN_LEGAL_TAKEOVER: {
    scope: 'OP_ADMIN_LEGAL_TAKEOVER',
    permittedMethods: ['POST'],
    permittedRoles: ['Administrator'],
    description: 'Institutional administrative legal takeover of a disclosure'
  },
  OP_TRANSITION_PATENT_STAGE: {
    scope: 'OP_TRANSITION_PATENT_STAGE',
    permittedMethods: ['POST'],
    permittedRoles: ['Legal', 'Administrator'],
    description: 'Transition patent application through formal prosecution lifecycle stages by assigned legal officer or institutional administrator'
  },
  OP_ADMIN_MANAGE_USERS: {
    scope: 'OP_ADMIN_MANAGE_USERS',
    permittedMethods: ['GET', 'POST', 'PATCH'],
    permittedRoles: ['Administrator'],
    description: 'Institutional administrative user directory listing, provisioning, role/classification updates, and account status management'
  },
  OP_VIEW_NOTIFICATIONS: {
    scope: 'OP_VIEW_NOTIFICATIONS',
    permittedMethods: ['GET'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'Read own in-app notifications and subscribe to the live notification stream'
  },
  OP_MANAGE_NOTIFICATIONS: {
    scope: 'OP_MANAGE_NOTIFICATIONS',
    permittedMethods: ['POST', 'DELETE'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'Mark own notifications read and delete own notifications'
  },
  OP_VIEW_AUDIT_LOG: {
    scope: 'OP_VIEW_AUDIT_LOG',
    permittedMethods: ['GET'],
    permittedRoles: ['Administrator'],
    description: 'Institutional audit log viewer'
  },
  OP_DOWNLOAD_ATTACHMENT: {
    scope: 'OP_DOWNLOAD_ATTACHMENT',
    permittedMethods: ['GET'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'Download a scanned-clean attachment the actor is authorized to read (filer, actively assigned Legal, Administrator)'
  },
  OP_DECIDE_CELL_REVIEW: {
    scope: 'OP_DECIDE_CELL_REVIEW',
    permittedMethods: ['POST'],
    permittedRoles: ['Legal', 'Administrator'],
    description: 'Accept, request a revision of, or reject a case at Cell Review (assigned Legal officer or Administrator)'
  },
  OP_SET_PATENT_HEARING: {
    scope: 'OP_SET_PATENT_HEARING',
    permittedMethods: ['POST'],
    permittedRoles: ['Legal', 'Administrator'],
    description: 'Set or change the hearing date of a case at FER or Hearing'
  },
  OP_VIEW_PATENT_WORKFLOW: {
    scope: 'OP_VIEW_PATENT_WORKFLOW',
    permittedMethods: ['GET'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'Read a case\'s hearing date, Cell Review decisions, pending revision request and chat thread'
  },
  OP_PATENT_CHAT: {
    scope: 'OP_PATENT_CHAT',
    permittedMethods: ['POST'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'Post a stage chat message and register a chat file (stage rules are enforced by the database)'
  },
  OP_UPLOAD_CHAT_ATTACHMENT: {
    scope: 'OP_UPLOAD_CHAT_ATTACHMENT',
    permittedMethods: ['POST'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'Upload the bytes of a chat file the actor registered'
  },
  OP_VIEW_INSTITUTES: {
    scope: 'OP_VIEW_INSTITUTES',
    permittedMethods: ['GET'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'Read the list of institutes offered in institute selections'
  },
  OP_MANAGE_INSTITUTES: {
    scope: 'OP_MANAGE_INSTITUTES',
    permittedMethods: ['POST'],
    permittedRoles: ['Administrator'],
    description: 'Add, edit or deactivate an institute'
  },
  OP_VIEW_AGENT_PROFILE: {
    scope: 'OP_VIEW_AGENT_PROFILE',
    permittedMethods: ['GET'],
    permittedRoles: ['Legal', 'Administrator'],
    description: 'Read the patent agent details and signature used on the forms'
  },
  OP_MANAGE_AGENT_PROFILE: {
    scope: 'OP_MANAGE_AGENT_PROFILE',
    permittedMethods: ['POST', 'PUT', 'DELETE'],
    permittedRoles: ['Administrator'],
    description: 'Edit the patent agent details and upload or remove the signature image'
  },
  OP_SET_FILING_DETAILS: {
    scope: 'OP_SET_FILING_DETAILS',
    permittedMethods: ['POST'],
    permittedRoles: ['Legal', 'Administrator'],
    description: 'Record the application number and filing date of a case'
  },
  OP_PATENT_REPORT: {
    scope: 'OP_PATENT_REPORT',
    permittedMethods: ['GET', 'POST'],
    permittedRoles: ['Administrator'],
    description: 'List patent cases and export the NAAC and NIRF reports'
  },
  OP_GENERATE_FORMS: {
    scope: 'OP_GENERATE_FORMS',
    permittedMethods: ['GET'],
    permittedRoles: ['Legal', 'Administrator'],
    description: 'Prepare and download the patent forms of a case'
  },
  OP_DOWNLOAD_DOSSIER: {
    scope: 'OP_DOWNLOAD_DOSSIER',
    permittedMethods: ['GET'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'Download the full disclosure dossier as PDF or Word'
  },
  OP_VIEW_LEADERBOARD: {
    scope: 'OP_VIEW_LEADERBOARD',
    permittedMethods: ['GET'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'View the inventor leaderboard'
  },
  OP_VIEW_ANALYTICS: {
    scope: 'OP_VIEW_ANALYTICS',
    permittedMethods: ['GET'],
    permittedRoles: ['Administrator'],
    description: 'View portal analytics and the annual patent performance tracker'
  },
  OP_VIEW_CALENDAR: {
    scope: 'OP_VIEW_CALENDAR',
    permittedMethods: ['GET'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'View the calendar of submissions, stage changes and hearings'
  },
  OP_VIEW_SUPPORT: {
    scope: 'OP_VIEW_SUPPORT',
    permittedMethods: ['GET'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'View the FAQ, announcements and my own support messages'
  },
  OP_SEND_SUPPORT_MESSAGE: {
    scope: 'OP_SEND_SUPPORT_MESSAGE',
    permittedMethods: ['POST'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'Send a message to the IPR Cell'
  },
  OP_MANAGE_SUPPORT: {
    scope: 'OP_MANAGE_SUPPORT',
    permittedMethods: ['GET', 'POST', 'PUT'],
    permittedRoles: ['Administrator'],
    description: 'Read support messages, reply, and manage announcements and the FAQ'
  },
  OP_VIEW_LIBRARY: {
    scope: 'OP_VIEW_LIBRARY',
    permittedMethods: ['GET'],
    permittedRoles: ['Student', 'Faculty', 'Legal', 'Administrator'],
    description: 'View and download published resources and policy documents'
  },
  OP_MANAGE_LIBRARY: {
    scope: 'OP_MANAGE_LIBRARY',
    permittedMethods: ['POST', 'DELETE'],
    permittedRoles: ['Administrator'],
    description: 'Add, publish, upload files for and delete resources and policy documents'
  },
  OP_DELETE_DRAFT: {
    scope: 'OP_DELETE_DRAFT',
    permittedMethods: ['DELETE'],
    permittedRoles: ['Student', 'Faculty'],
    description: 'Delete a draft that was never submitted, with its uploaded files'
  },
  OP_WITHDRAW_DISCLOSURE: {
    scope: 'OP_WITHDRAW_DISCLOSURE',
    permittedMethods: ['POST'],
    permittedRoles: ['Student', 'Faculty'],
    description: 'Withdraw a submitted disclosure before the IPR Cell has accepted it'
  }
};

export function isOperationScope(scope: string): scope is OperationScope {
  return (OPERATION_SCOPES as readonly string[]).includes(scope);
}

export function validateScopeAuthorization(
  scope: string,
  method: string,
  actorRoles: readonly string[]
): { valid: boolean; reason?: string; definition?: ScopeDefinition } {
  if (!isOperationScope(scope)) {
    return { valid: false, reason: `Unknown operation scope: '${scope}'` };
  }

  const def = OPERATION_SCOPE_REGISTRY[scope];
  const normalizedMethod = method.toUpperCase();

  if (!def.permittedMethods.includes(normalizedMethod as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE')) {
    return {
      valid: false,
      reason: `Method '${normalizedMethod}' is not permitted for scope '${scope}'. Permitted: [${def.permittedMethods.join(', ')}]`,
      definition: def
    };
  }

  const hasAuthorizedRole = actorRoles.some((r) => def.permittedRoles.includes(r as AllRole));
  if (!hasAuthorizedRole) {
    return {
      valid: false,
      reason: `None of actor roles [${actorRoles.join(', ')}] are authorized for scope '${scope}'. Permitted: [${def.permittedRoles.join(', ')}]`,
      definition: def
    };
  }

  return { valid: true, definition: def };
}
