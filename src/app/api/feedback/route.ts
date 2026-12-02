import { NextResponse } from "next/server";

import {
  FEEDBACK_ATTACHMENTS_BUCKET,
  isAllowedAttachmentMimeType,
  isValidAttachmentPath,
  MAX_FEEDBACK_ATTACHMENT_BYTES,
  MAX_FEEDBACK_ATTACHMENTS,
  sanitizeAttachmentName,
} from "@/lib/feedback";
import { getUserFeedbackUsage } from "@/lib/feedback-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const ALLOWED_EMAIL_DOMAIN = "@ontariotechu.net";
const PRIVATE_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ALLOWED_AREAS = new Set([
  "General",
  "Home",
  "Course Scheduler",
  "Campus Map",
  "Degree Planner",
  "Settings / Account",
  "Other",
]);

interface FeedbackAttachmentPayload {
  path?: unknown;
  name?: unknown;
  mimeType?: unknown;
  sizeBytes?: unknown;
}

interface FeedbackPayload {
  type?: unknown;
  title?: unknown;
  description?: unknown;
  pageArea?: unknown;
  includeEmail?: unknown;
  contactEmail?: unknown;
  attachments?: unknown;
}

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: PRIVATE_NO_STORE_HEADERS,
  });
}

async function cleanupAttachments(
  admin: ReturnType<typeof createAdminClient>,
  attachments: Array<{ path: string }>,
) {
  if (attachments.length === 0) return;
  await admin.storage
    .from(FEEDBACK_ATTACHMENTS_BUCKET)
    .remove(attachments.map((item) => item.path))
    .catch(() => {});
}

export async function GET() {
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
    return jsonResponse({
      used: usage.used,
      limit: usage.limit,
      remaining: usage.remaining,
    });
  } catch (err) {
    console.error("Failed to check feedback submission usage:", err);
    return jsonResponse(
      { error: "Failed to check feedback submission limit." },
      500,
    );
  }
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

  let body: FeedbackPayload;
  try {
    body = (await request.json()) as FeedbackPayload;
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

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length === 0 || title.length > 200) {
    return jsonResponse(
      { error: "Title is required and must be 200 characters or fewer." },
      400,
    );
  }

  const description =
    typeof body.description === "string" ? body.description.trim() : "";
  if (description.length === 0 || description.length > 4000) {
    return jsonResponse(
      { error: "Details are required and must be 4000 characters or fewer." },
      400,
    );
  }

  let pageArea: string | null = null;
  if (typeof body.pageArea === "string" && body.pageArea.trim().length > 0) {
    const trimmedArea = body.pageArea.trim();
    if (!ALLOWED_AREAS.has(trimmedArea)) {
      return jsonResponse({ error: "Invalid page area selected." }, 400);
    }
    pageArea = trimmedArea;
  }

  const includeEmail = body.includeEmail === true;
  let contactEmail: string | null = null;
  if (includeEmail) {
    const rawEmail =
      typeof body.contactEmail === "string" ? body.contactEmail.trim() : "";
    if (
      rawEmail.length === 0 ||
      rawEmail.length > 320 ||
      !EMAIL_PATTERN.test(rawEmail)
    ) {
      return jsonResponse(
        { error: "Please enter a valid email address or submit anonymously." },
        400,
      );
    }
    contactEmail = rawEmail;
  }

  let attachments: Array<{
    path: string;
    name: string;
    mime_type: string;
    size_bytes: number;
  }> = [];

  if (body.attachments !== undefined && body.attachments !== null) {
    if (!Array.isArray(body.attachments)) {
      return jsonResponse({ error: "Invalid attachments payload." }, 400);
    }
    if (body.attachments.length > MAX_FEEDBACK_ATTACHMENTS) {
      return jsonResponse(
        {
          error:
            MAX_FEEDBACK_ATTACHMENTS === 1
              ? "Maximum of 1 screenshot allowed."
              : `Maximum of ${MAX_FEEDBACK_ATTACHMENTS} screenshots allowed.`,
        },
        400,
      );
    }

    const seenPaths = new Set<string>();
    const parsed: typeof attachments = [];
    for (const raw of body.attachments as FeedbackAttachmentPayload[]) {
      if (!raw || typeof raw !== "object") {
        return jsonResponse({ error: "Invalid attachment entry." }, 400);
      }
      const path = typeof raw.path === "string" ? raw.path.trim() : "";
      const mimeType =
        typeof raw.mimeType === "string" ? raw.mimeType.trim() : "";
      const sizeBytes = raw.sizeBytes;
      const rawName = typeof raw.name === "string" ? raw.name : "screenshot";

      if (
        !isValidAttachmentPath(path, type) ||
        seenPaths.has(path) ||
        !isAllowedAttachmentMimeType(mimeType) ||
        typeof sizeBytes !== "number" ||
        !Number.isInteger(sizeBytes) ||
        sizeBytes < 1 ||
        sizeBytes > MAX_FEEDBACK_ATTACHMENT_BYTES
      ) {
        return jsonResponse(
          { error: "Invalid screenshot attachment metadata." },
          400,
        );
      }

      seenPaths.add(path);
      parsed.push({
        path,
        name: sanitizeAttachmentName(rawName),
        mime_type: mimeType,
        size_bytes: sizeBytes,
      });
    }
    attachments = parsed;
  }

  const tableName = type === "bug" ? "bug_reports" : "feature_suggestions";
  const admin = createAdminClient();

  let usage;
  try {
    usage = await getUserFeedbackUsage(user.id);
  } catch (err) {
    console.error("Failed to check feedback submission usage:", err);
    await cleanupAttachments(admin, attachments);
    return jsonResponse(
      { error: "Failed to check feedback submission limit." },
      500,
    );
  }

  if (usage.used >= usage.limit) {
    await cleanupAttachments(admin, attachments);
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

  const { data, error: insertError } = await admin
    .from(tableName)
    .insert({
      title,
      description,
      page_area: pageArea,
      contact_email: contactEmail,
      is_anonymous: contactEmail === null,
      attachments,
      submitter_hash: usage.submitterHash,
    })
    .select("id")
    .single();

  if (insertError) {
    await cleanupAttachments(admin, attachments);
    if (insertError.code === "23514") {
      return jsonResponse(
        {
          error:
            "You have reached the limit of 5 open feedback submissions. Wait until an existing submission is resolved before submitting another.",
          used: usage.limit,
          limit: usage.limit,
          remaining: 0,
        },
        409,
      );
    }
    console.error(`Failed to insert into ${tableName}:`, insertError);
    return jsonResponse(
      { error: "Failed to submit feedback. Please try again later." },
      500,
    );
  }

  const nextUsed = usage.used + 1;

  return jsonResponse(
    {
      ok: true,
      id: data?.id ?? null,
      type,
      anonymous: contactEmail === null,
      attachmentCount: attachments.length,
      used: nextUsed,
      limit: usage.limit,
      remaining: Math.max(0, usage.limit - nextUsed),
    },
    201,
  );
}
