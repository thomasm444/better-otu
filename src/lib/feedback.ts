export type FeedbackType = "bug" | "feature";

export interface FeedbackAttachment {
  path: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export const FEEDBACK_ATTACHMENTS_BUCKET = "feedback-attachments";
export const MAX_OPEN_FEEDBACK_SUBMISSIONS = 5;
export const MAX_FEEDBACK_ATTACHMENTS = 1;
export const MAX_FEEDBACK_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export type AllowedAttachmentMimeType =
  (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];

export const MIME_TO_EXTENSION: Record<AllowedAttachmentMimeType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

const ATTACHMENT_PATH_REGEX =
  /^(bug|feature)\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;

export function isAllowedAttachmentMimeType(
  mime: string,
): mime is AllowedAttachmentMimeType {
  return (ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(mime);
}

export function isValidAttachmentPath(
  path: string,
  type: FeedbackType,
): boolean {
  return ATTACHMENT_PATH_REGEX.test(path) && path.startsWith(`${type}/`);
}

export function sanitizeAttachmentName(name: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f\\/]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "screenshot";
  return cleaned.slice(0, 255);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
