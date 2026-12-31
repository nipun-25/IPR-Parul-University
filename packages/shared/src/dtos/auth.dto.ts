import { z } from 'zod';
import { PortalRole } from '../constants/roles.constants.js';

export const STUDENT_EMAIL_REGEX = /^[^@]+@paruluniversity\.ac\.in$/;
export const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[\d\W]).{8,128}$/;

export const SELF_REGISTRATION_ROLES = ['Student', 'Faculty'] as const;
export type SelfRegistrationRole = (typeof SELF_REGISTRATION_ROLES)[number];

export const RegisterStudentSchema = z.object({
  email: z
    .string({ error: (iss) => (iss.input === undefined ? 'Email is required' : undefined) })
    .trim()
    .toLowerCase()
    .email('Invalid email address')
    .refine(
      (val) => STUDENT_EMAIL_REGEX.test(val),
      { message: 'Registration is restricted strictly to @paruluniversity.ac.in institutional emails' }
    ),
  fullName: z
    .string({ error: (iss) => (iss.input === undefined ? 'Full name is required' : undefined) })
    .trim()
    .min(2, 'Full name must be at least 2 characters long')
    .max(100, 'Full name cannot exceed 100 characters')
    .refine((val) => val.length > 0, { message: 'Full name cannot be empty' }),
  password: z
    .string({ error: (iss) => (iss.input === undefined ? 'Password is required' : undefined) })
    .min(8, 'Password must be at least 8 characters long')
    .max(128, 'Password cannot exceed 128 characters')
    .refine(
      (val) => PASSWORD_REGEX.test(val),
      { message: 'Password must contain at least one uppercase letter, one lowercase letter, and one number or symbol' }
    ),
  role: z.enum(SELF_REGISTRATION_ROLES, {
    error: () => 'Account type must be either Student or Faculty'
  }).default('Student')
}).strict();

export type RegisterStudentDto = z.infer<typeof RegisterStudentSchema>;

export interface RegisterStudentResponseDto {
  success: boolean;
  message: string;
  role?: SelfRegistrationRole;
  confirmationEmailSent?: boolean;
}

export const VerifyEmailSchema = z.object({
  token: z
    .string({ error: (iss) => (iss.input === undefined ? 'Verification token is required' : undefined) })
    .trim()
    .regex(/^[a-f0-9]{64}$/i, 'Verification token must be a 64-character hexadecimal string')
}).strict();

export type VerifyEmailDto = z.infer<typeof VerifyEmailSchema>;

export interface VerifyEmailResponseDto {
  success: boolean;
  message: string;
  userId: string;
}

export const LoginSchema = z.object({
  email: z
    .string({ error: (iss) => (iss.input === undefined ? 'Email is required' : undefined) })
    .trim()
    .toLowerCase()
    .email('Invalid email address'),
  password: z
    .string({ error: (iss) => (iss.input === undefined ? 'Password is required' : undefined) })
    .min(1, 'Password is required')
    .max(128, 'Password cannot exceed 128 characters')
}).strict();

export type LoginDto = z.infer<typeof LoginSchema>;

export const LEGAL_CLASSIFICATIONS = ['INTERNAL', 'EXTERNAL', 'INTERN'] as const;
export type LegalClassification = (typeof LEGAL_CLASSIFICATIONS)[number];

export const ADMIN_PROVISIONABLE_ROLES = ['Student', 'Faculty', 'Legal', 'Administrator'] as const;
export type AdminProvisionableRole = (typeof ADMIN_PROVISIONABLE_ROLES)[number];

export const ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export interface SessionResponseDto {
  authenticated: boolean;
  sessionId: string;
  expiresAt: string;
  csrfToken: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    activeRoles: PortalRole[];
    legalClassification?: LegalClassification | null;
    mustChangePassword?: boolean;
  };
}

export interface LogoutResponseDto {
  success: boolean;
  message: string;
}

export const ResendVerificationEmailSchema = z.object({
  email: z
    .string({ error: (iss) => (iss.input === undefined ? 'Email is required' : undefined) })
    .trim()
    .toLowerCase()
    .email('Invalid email address')
    .refine(
      (val) => STUDENT_EMAIL_REGEX.test(val),
      { message: 'Verification email resend is restricted strictly to @paruluniversity.ac.in student emails' }
    )
}).strict();

export type ResendVerificationEmailDto = z.infer<typeof ResendVerificationEmailSchema>;

export interface ResendVerificationEmailResponseDto {
  success: boolean;
  message: string;
}

/** Any valid address: external accounts may reset too. The answer never says whether the account exists. */
export const ForgotPasswordSchema = z.object({
  email: z
    .string({ error: (iss) => (iss.input === undefined ? 'Email is required' : undefined) })
    .trim()
    .toLowerCase()
    .email('Invalid email address')
    .max(255, 'Email is too long')
}).strict();

export type ForgotPasswordDto = z.infer<typeof ForgotPasswordSchema>;

export const ResetPasswordSchema = z.object({
  token: z
    .string({ error: (iss) => (iss.input === undefined ? 'Reset token is required' : undefined) })
    .trim()
    .regex(/^[a-f0-9]{64}$/i, 'Reset token must be a 64-character hexadecimal string'),
  newPassword: z
    .string({ error: (iss) => (iss.input === undefined ? 'Password is required' : undefined) })
    .min(8, 'Password must be at least 8 characters long')
    .max(128, 'Password cannot exceed 128 characters')
    .refine(
      (val) => PASSWORD_REGEX.test(val),
      { message: 'Password must contain at least one uppercase letter, one lowercase letter, and one number or symbol' }
    )
}).strict();

export type ResetPasswordDto = z.infer<typeof ResetPasswordSchema>;

export interface PasswordResetResponseDto {
  success: boolean;
  message: string;
}

export interface CsrfBootstrapResponseDto {
  csrfToken: string;
}

export interface UserProfileDto {
  id: string;
  puUid: string;
  email: string;
  fullName: string;
  activeRoles: PortalRole[];
  legalClassification?: LegalClassification | null;
  mustChangePassword?: boolean;
  isActive: boolean;
}

export interface LoginResponseDto {
  user: UserProfileDto;
  csrfToken: string;
}

export interface RegisterUserDto {
  inviteToken: string;
  fullName: string;
}

export const AdminProvisionUserSchema = z.object({
  email: z
    .string({ error: (iss) => (iss.input === undefined ? 'Email is required' : undefined) })
    .trim()
    .toLowerCase()
    .email('Invalid email address')
    .max(255, 'Email cannot exceed 255 characters'),
  fullName: z
    .string({ error: (iss) => (iss.input === undefined ? 'Full name is required' : undefined) })
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(255, 'Full name cannot exceed 255 characters'),
  // No temporaryPassword: the server generates it and emails it to the new user
  // (owner decision 2026-12-01). The Administrator never sees it; .strict() rejects
  // a client-supplied password.
  roles: z
    .array(z.enum(ADMIN_PROVISIONABLE_ROLES))
    .min(1, 'At least one institutional role is required'),
  legalClassification: z.enum(LEGAL_CLASSIFICATIONS).nullable().optional()
}).strict().superRefine((data, ctx) => {
  const isLegal = data.roles.includes('Legal');
  if (isLegal) {
    if (!data.legalClassification) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Legal accounts require legalClassification (INTERNAL, EXTERNAL, or INTERN)',
        path: ['legalClassification']
      });
    }
  } else if (data.legalClassification !== undefined && data.legalClassification !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Non-Legal accounts must not specify legalClassification',
      path: ['legalClassification']
    });
  }

  const isExternalLegal = isLegal && data.legalClassification === 'EXTERNAL';
  if (!isExternalLegal && !STUDENT_EMAIL_REGEX.test(data.email)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Internal accounts require a valid @paruluniversity.ac.in email address',
      path: ['email']
    });
  }
});

export type AdminProvisionUserDto = z.infer<typeof AdminProvisionUserSchema>;

export const AdminUpdateUserSchema = z.object({
  roles: z
    .array(z.enum(ADMIN_PROVISIONABLE_ROLES))
    .min(1, 'At least one institutional role is required')
    .optional(),
  legalClassification: z.enum(LEGAL_CLASSIFICATIONS).nullable().optional(),
  status: z.enum(ACCOUNT_STATUSES).optional()
}).strict().superRefine((data, ctx) => {
  if (data.roles === undefined && data.legalClassification === undefined && data.status === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'At least one field (roles, legalClassification, or status) must be provided'
    });
    return;
  }

  if (data.roles !== undefined) {
    const isLegal = data.roles.includes('Legal');
    if (isLegal && data.legalClassification === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Legal accounts require INTERNAL, EXTERNAL, or INTERN legalClassification',
        path: ['legalClassification']
      });
    }
    if (!isLegal && data.legalClassification !== undefined && data.legalClassification !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Non-Legal accounts must not have a legalClassification',
        path: ['legalClassification']
      });
    }
  }
});

export type AdminUpdateUserDto = z.infer<typeof AdminUpdateUserSchema>;

export interface AdminUserListItemDto {
  id: string;
  email: string;
  fullName: string;
  roles: PortalRole[];
  legalClassification: LegalClassification | null;
  status: AccountStatus;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminProvisionUserResponseDto {
  success: boolean;
  userId: string;
  mustChangePassword: boolean;
  message: string;
}

export const ChangePasswordSchema = z.object({
  currentPassword: z
    .string({ error: (iss) => (iss.input === undefined ? 'Current password is required' : undefined) })
    .min(1, 'Current password is required')
    .max(128, 'Password cannot exceed 128 characters'),
  newPassword: z
    .string({ error: (iss) => (iss.input === undefined ? 'New password is required' : undefined) })
    .min(8, 'Password must be between 8 and 128 characters')
    .max(128, 'Password must be between 8 and 128 characters')
    .regex(
      PASSWORD_REGEX,
      'Password must include at least one uppercase letter, one lowercase letter, and one number or symbol'
    )
}).strict();

export type ChangePasswordDto = z.infer<typeof ChangePasswordSchema>;

export interface ChangePasswordResponseDto {
  success: boolean;
  message: string;
  user: UserProfileDto;
  csrfToken: string;
}
