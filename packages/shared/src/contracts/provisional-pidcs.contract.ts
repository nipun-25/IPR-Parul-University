export interface ProvisionalPIDCSInventor {
  readonly id: string;
  readonly portalUserId: string | null;
  readonly externalName: string | null;
  readonly externalEmail: string | null;
  readonly externalOrganization: string | null;
  readonly isPrimary: boolean;
  /** Legacy ownership metadata; not collected or required by the Student Disclosure Form. */
  readonly shareBasisPoints?: number;
}

export interface ProvisionalPIDCSAttachment {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: 'application/pdf' | 'image/png' | 'image/jpeg' | 'application/zip' | 'video/mp4' | 'video/webm' | 'video/quicktime';
  readonly fileSizeBytes: number;
  readonly sha256Checksum: string;
}

export interface ProvisionalPIDCSSnapshot {
  readonly title: string;
  readonly abstract: string;
  readonly fieldOfInvention: string;
  readonly detailedDescription: string;
  readonly commercialPotential: string;
  readonly priorArtDetails: string;
  readonly inventors: readonly ProvisionalPIDCSInventor[];
  readonly attachments: readonly ProvisionalPIDCSAttachment[];
}

export type ProvisionalPIDCSDraftSnapshot = ProvisionalPIDCSSnapshot;
export type ProvisionalPIDCSSubmissionSnapshot = ProvisionalPIDCSSnapshot;

export interface IProvisionalPIDCSSerializer {
  serialize(snapshot: ProvisionalPIDCSSnapshot): string;
  digest(snapshot: ProvisionalPIDCSSnapshot): Promise<string>;
}
