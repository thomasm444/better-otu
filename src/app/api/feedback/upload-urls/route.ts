import { NextResponse } from "next/server";

import {
  FEEDBACK_ATTACHMENTS_BUCKET,
  isAllowedAttachmentMimeType,
  MAX_FEEDBACK_ATTACHMENT_BYTES,
  MAX_FEEDBACK_ATTACHMENTS,
  MIME_TO_EXTENSION,
  sanitizeAttachmentName,
} from "@/lib/feedback";
import { getUserFeedbackUsage } from "@/lib/feedback-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const ALLOWED_EMAIL_DOMAIN = "@ontariotechu.net";
const PRIVATE_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

interface UploadRequestFile {
  name?: unknown;
  type?: unknown;
  size?: unknown;
}

interface UploadUrlsPayload {
  type?: unknown;
  files?: unknown;
}

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: PRIVATE_NO_STORE_HEADERS,
  });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  const userEmail = user?.email?.toLowerCase().trim() ?? "";
  if (authError || !user || !userEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
    return jsonResponse({ error: "Authentication required." }, 401);
  }

  try {
    const usage = await getUserFeedbackUsage(user.id);
    if (usage.used >= usage.limit) {
      return jsonResponse(
        {
          error:
            "You have reached the limit of 5 open feedback submissions. Wait until an existing submission is resolved before submitting another.",
          used: usage.used,
          limit: usage.limit,
          remaining: 0,
        },
        409,
      );
    }
  } catch (err) {
    console.error("Failed to check feedback submission usage:", err);
    return jsonResponse(
      { error: "Failed to check feedback submission limit." },
      500,
    );
  }

  let body: UploadUrlsPayload;
  try {
    body = (await request.json()) as UploadUrlsPayload;
  } catch {
    return jsonResponse({ error: "Invalid JSON request body." }, 400);
  }

  const type = body.type;
  if (type !== "bug" && type !== "feature") {
    return jsonResponse(
      { error: "Feedback type must be 'bug' or 'feature'." },
      400,
    );
  }

  if (
    !Array.isArray(body.files) ||
    body.files.length === 0 ||
    body.files.length > MAX_FEEDBACK_ATTACHMENTS
  ) {
    return jsonResponse(
      {
        error:
          MAX_FEEDBACK_ATTACHMENTS === 1
            ? "You can attach up to 1 screenshot."
            : `Select between 1 and ${MAX_FEEDBACK_ATTACHMENTS} screenshot images.`,
      },
      400,
    );
  }

  const validatedFiles: Array<{
    name: string;
    mimeType: keyof typeof MIME_TO_EXTENSION;
    sizeBytes: number;
  }> = [];

  for (const entry of body.files as UploadRequestFile[]) {
    if (!entry || typeof entry !== "object") {
      return jsonResponse({ error: "Invalid file metadata entry." }, 400);
    }
    const mimeType = typeof entry.type === "string" ? entry.type.trim() : "";
    if (!isAllowedAttachmentMimeType(mimeType)) {
      return jsonResponse(
        {
          error:
            "Only PNG, JPEG, WebP, or GIF screenshot images are allowed.",
        },
        400,
      );
    }
    const sizeBytes = entry.size;
    if (
      typeof sizeBytes !== "number" ||
      !Number.isInteger(sizeBytes) ||
      sizeBytes < 1 ||
      sizeBytes > MAX_FEEDBACK_ATTACHMENT_BYTES
    ) {
      return jsonResponse(
        { error: "Each screenshot must be 5 MB or smaller." },
        400,
      );
    }
    const rawName = typeof entry.name === "string" ? entry.name : "screenshot";
    validatedFiles.push({
      name: sanitizeAttachmentName(rawName),
      mimeType,
      sizeBytes,
    });
  }

  const admin = createAdminClient();
  const dateFolder = new Date().toISOString().slice(0, 10);

  const uploads = await Promise.all(
    validatedFiles.map(async (file) => {
      const ext = MIME_TO_EXTENSION[file.mimeType];
      const path = `${type}/${dateFolder}/${crypto.randomUUID()}.${ext}`;
      const { data, error } = await admin.storage
        .from(FEEDBACK_ATTACHMENTS_BUCKET)
        .createSignedUploadUrl(path);

      if (error || !data?.token) {
        throw error ?? new Error("Missing signed upload token.");
      }

      return {
        path: data.path,
        token: data.token,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
      };
    }),
  ).catch((err) => {
    console.error("Failed to create feedback upload URLs:", err);
    return null;
  });

  if (!uploads) {
    return jsonResponse(
      { error: "Failed to prepare screenshot upload. Please try again." },
      500,
    );
  }

  return jsonResponse({ uploads }, 200);
}
