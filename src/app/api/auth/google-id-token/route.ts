import { NextResponse } from "next/server";

import {
  buildOnboardingCookieOptions,
  getSafeNextPath,
  hasResolvedOnboarding,
  ONBOARDING_COOKIE_NAME,
} from "@/lib/onboarding";
import { createClient } from "@/lib/supabase/server";

const ALLOWED_EMAIL_DOMAIN = "@ontariotechu.net";

export async function POST(request: Request) {
  let body: { token?: unknown; nonce?: unknown; next?: unknown };
  try {
    body = (await request.json()) as {
      token?: unknown;
      nonce?: unknown;
      next?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const token = typeof body.token === "string" ? body.token.trim() : "";
  const nonce = typeof body.nonce === "string" ? body.nonce.trim() : undefined;
  const nextPath = getSafeNextPath(
    typeof body.next === "string" ? body.next : undefined,
  );

  if (!token) {
    return NextResponse.json(
      { error: "Missing Google ID token." },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token,
    ...(nonce ? { nonce } : {}),
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }

  const email = data.user?.email?.toLowerCase().trim() ?? "";
  if (!email.endsWith(ALLOWED_EMAIL_DOMAIN) || !data.user) {
    await supabase.auth.signOut();
    return NextResponse.json(
      { error: "Only @ontariotechu.net Google accounts are permitted." },
      { status: 403 },
    );
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("onboarding_completed_at, onboarding_skipped_at")
    .eq("id", data.user.id)
    .maybeSingle();

  if (!profileError && !hasResolvedOnboarding(profile)) {
    const redirectTo =
      nextPath !== "/"
        ? `/onboarding?next=${encodeURIComponent(nextPath)}`
        : "/onboarding";
    const response = NextResponse.json({ redirectTo });
    response.cookies.delete(ONBOARDING_COOKIE_NAME);
    return response;
  }

  const response = NextResponse.json({ redirectTo: nextPath });
  if (!profileError) {
    response.cookies.set(
      ONBOARDING_COOKIE_NAME,
      data.user.id,
      buildOnboardingCookieOptions(),
    );
  }
  return response;
}
