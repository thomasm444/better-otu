import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import {
  buildGoogleOAuthCookieOptions,
  getGoogleOAuthConfig,
  getRequestOrigin,
  GOOGLE_OAUTH_CALLBACK_PATH,
  GOOGLE_OAUTH_COOKIE_NAME,
  ONTARIO_TECH_DOMAIN,
  type GoogleOAuthCookiePayload,
} from "@/lib/google-oauth";
import {
  AUTH_NEXT_COOKIE_NAME,
  buildOnboardingCookieOptions,
  getSafeNextPath,
  hasResolvedOnboarding,
  ONBOARDING_COOKIE_NAME,
} from "@/lib/onboarding";
import { createClient } from "@/lib/supabase/server";

const ALLOWED_EMAIL_DOMAIN = `@${ONTARIO_TECH_DOMAIN}`;

interface GoogleIdTokenClaims {
  email?: unknown;
  email_verified?: unknown;
  hd?: unknown;
}

function decodeJwtPayload(token: string): GoogleIdTokenClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as GoogleIdTokenClaims;
  } catch {
    return null;
  }
}

function safeStringsEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function parseOAuthCookie(raw: string | undefined): GoogleOAuthCookiePayload | null {
  if (!raw) return null;
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as Partial<GoogleOAuthCookiePayload>;
    if (
      typeof parsed.state !== "string" ||
      !parsed.state ||
      typeof parsed.nonce !== "string" ||
      !parsed.nonce ||
      typeof parsed.codeVerifier !== "string" ||
      !parsed.codeVerifier
    ) {
      return null;
    }
    return {
      state: parsed.state,
      nonce: parsed.nonce,
      codeVerifier: parsed.codeVerifier,
      nextPath: getSafeNextPath(
        typeof parsed.nextPath === "string" ? parsed.nextPath : undefined,
      ),
    };
  } catch {
    return null;
  }
}

function clearOAuthCookie(response: NextResponse) {
  response.cookies.set(
    GOOGLE_OAUTH_COOKIE_NAME,
    "",
    buildGoogleOAuthCookieOptions(0),
  );
}

function buildLoginErrorRedirect(
  origin: string,
  message: string,
  nextPath: string,
) {
  const errorUrl = new URL("/login", origin);
  errorUrl.searchParams.set("auth_error", message);
  if (nextPath !== "/") {
    errorUrl.searchParams.set("next", nextPath);
  }
  const response = NextResponse.redirect(errorUrl);
  response.headers.set("Cache-Control", "private, no-store");
  clearOAuthCookie(response);
  response.cookies.delete(AUTH_NEXT_COOKIE_NAME);
  return response;
}

export async function GET(request: Request) {
  const origin = getRequestOrigin(request);
  const { searchParams } = new URL(request.url);
  const cookieStore = await cookies();
  const oauthCookie = parseOAuthCookie(
    cookieStore.get(GOOGLE_OAUTH_COOKIE_NAME)?.value,
  );
  const nextPath = oauthCookie?.nextPath ?? "/";

  const oauthError = searchParams.get("error");
  if (oauthError) {
    const message =
      oauthError === "access_denied"
        ? "Google sign-in was cancelled."
        : "Google sign-in failed. Please try again.";
    return buildLoginErrorRedirect(origin, message, nextPath);
  }

  const code = searchParams.get("code")?.trim() ?? "";
  const returnedState = searchParams.get("state")?.trim() ?? "";

  if (!oauthCookie || !code || !returnedState) {
    return buildLoginErrorRedirect(
      origin,
      "Your sign-in session expired. Please try again.",
      nextPath,
    );
  }

  if (!safeStringsEqual(oauthCookie.state, returnedState)) {
    return buildLoginErrorRedirect(
      origin,
      "Invalid sign-in state. Please try again.",
      nextPath,
    );
  }

  const config = getGoogleOAuthConfig();
  if (!config) {
    return buildLoginErrorRedirect(
      origin,
      "Google sign-in is not configured on the server.",
      nextPath,
    );
  }

  const redirectUri = `${origin}${GOOGLE_OAUTH_CALLBACK_PATH}`;
  let idToken: string | undefined;

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: oauthCookie.codeVerifier,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });

    const tokenPayload = (await tokenRes.json()) as {
      id_token?: unknown;
    };

    if (!tokenRes.ok || typeof tokenPayload.id_token !== "string") {
      return buildLoginErrorRedirect(
        origin,
        "Failed to complete Google sign-in. Please try again.",
        nextPath,
      );
    }

    idToken = tokenPayload.id_token;
  } catch {
    return buildLoginErrorRedirect(
      origin,
      "Could not reach Google to complete sign-in. Please try again.",
      nextPath,
    );
  }

  // Pre-check Google's ID token claims (received directly from Google's token
  // endpoint over TLS) before calling Supabase, so non-OTU or unverified
  // accounts are rejected before any user record is created.
  const tokenClaims = decodeJwtPayload(idToken);
  const tokenEmail =
    typeof tokenClaims?.email === "string"
      ? tokenClaims.email.toLowerCase().trim()
      : "";
  const tokenHd =
    typeof tokenClaims?.hd === "string"
      ? tokenClaims.hd.toLowerCase().trim()
      : "";
  if (
    tokenClaims?.email_verified !== true ||
    !tokenEmail.endsWith(ALLOWED_EMAIL_DOMAIN) ||
    tokenHd !== ONTARIO_TECH_DOMAIN
  ) {
    return buildLoginErrorRedirect(
      origin,
      "Only verified @ontariotechu.net Google accounts are permitted.",
      nextPath,
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: idToken,
    nonce: oauthCookie.nonce,
  });

  if (error) {
    return buildLoginErrorRedirect(origin, error.message, nextPath);
  }

  // Defense-in-depth check in case the Postgres Auth Hook is not enabled.
  const email = data.user?.email?.toLowerCase().trim() ?? "";
  if (!email.endsWith(ALLOWED_EMAIL_DOMAIN) || !data.user) {
    await supabase.auth.signOut();
    return buildLoginErrorRedirect(
      origin,
      "Only @ontariotechu.net Google accounts are permitted.",
      nextPath,
    );
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("onboarding_completed_at, onboarding_skipped_at")
    .eq("id", data.user.id)
    .maybeSingle();

  if (!profileError && !hasResolvedOnboarding(profile)) {
    const onboardingPath =
      nextPath !== "/"
        ? `/onboarding?next=${encodeURIComponent(nextPath)}`
        : "/onboarding";
    const response = NextResponse.redirect(new URL(onboardingPath, origin));
    response.headers.set("Cache-Control", "private, no-store");
    clearOAuthCookie(response);
    response.cookies.delete(ONBOARDING_COOKIE_NAME);
    response.cookies.delete(AUTH_NEXT_COOKIE_NAME);
    return response;
  }

  const response = NextResponse.redirect(new URL(nextPath, origin));
  response.headers.set("Cache-Control", "private, no-store");
  clearOAuthCookie(response);
  response.cookies.delete(AUTH_NEXT_COOKIE_NAME);
  if (!profileError) {
    response.cookies.set(
      ONBOARDING_COOKIE_NAME,
      data.user.id,
      buildOnboardingCookieOptions(),
    );
  }
  return response;
}
