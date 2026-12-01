import { NextResponse } from "next/server";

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

interface FeedbackPayload {
  type?: unknown;
  title?: unknown;
  description?: unknown;
  pageArea?: unknown;
  includeEmail?: unknown;
  contactEmail?: unknown;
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

  const tableName = type === "bug" ? "bug_reports" : "feature_suggestions";
  const admin = createAdminClient();

  const { data, error: insertError } = await admin
    .from(tableName)
    .insert({
      title,
      description,
      page_area: pageArea,
      contact_email: contactEmail,
      is_anonymous: contactEmail === null,
    })
    .select("id")
    .single();

  if (insertError) {
    console.error(`Failed to insert into ${tableName}:`, insertError);
    return jsonResponse(
      { error: "Failed to submit feedback. Please try again later." },
      500,
    );
  }

  return jsonResponse(
    {
      ok: true,
      id: data?.id ?? null,
      type,
      anonymous: contactEmail === null,
    },
    201,
  );
}
