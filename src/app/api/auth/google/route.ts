import { createHash, randomBytes } from "node:crypto";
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
import { getSafeNextPath } from "@/lib/onboarding";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

export async function GET(request: Request) {
  const origin = getRequestOrigin(request);
  const { searchParams } = new URL(request.url);
  const nextPath = getSafeNextPath(searchParams.get("next"));

  const config = getGoogleOAuthConfig();
  if (!config) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set(
      "auth_error",
      "Google sign-in is not configured on the server.",
    );
    if (nextPath !== "/") {
      loginUrl.searchParams.set("next", nextPath);
    }
    const errorResponse = NextResponse.redirect(loginUrl);
    errorResponse.headers.set("Cache-Control", "private, no-store");
    return errorResponse;
  }

  const state = randomBytes(32).toString("hex");
  const nonce = randomBytes(32).toString("hex");
  const codeVerifier = randomBytes(32).toString("base64url");

  const hashedNonce = sha256Hex(nonce);
  const codeChallenge = sha256Base64Url(codeVerifier);
  const redirectUri = `${origin}${GOOGLE_OAUTH_CALLBACK_PATH}`;

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", config.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("nonce", hashedNonce);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("hd", ONTARIO_TECH_DOMAIN);
  authUrl.searchParams.set("prompt", "select_account");

  const payload: GoogleOAuthCookiePayload = {
    state,
    nonce,
    codeVerifier,
    nextPath,
  };

  const response = NextResponse.redirect(authUrl);
  response.headers.set("Cache-Control", "private, no-store");
  response.cookies.set(
    GOOGLE_OAUTH_COOKIE_NAME,
    Buffer.from(JSON.stringify(payload), "utf8").toString("base64url"),
    buildGoogleOAuthCookieOptions(600),
  );
  return response;
}
