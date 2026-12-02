import "server-only";

export const GOOGLE_OAUTH_COOKIE_NAME = "better_otu_google_oauth";
export const GOOGLE_OAUTH_CALLBACK_PATH = "/api/auth/google/callback";
export const ONTARIO_TECH_DOMAIN = "ontariotechu.net";

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
}

export interface GoogleOAuthCookiePayload {
  state: string;
  nonce: string;
  codeVerifier: string;
  nextPath: string;
}

export function getGoogleOAuthConfig(): GoogleOAuthConfig | null {
  const clientId = (
    process.env.GOOGLE_CLIENT_ID ??
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ??
    ""
  ).trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? "").trim();

  if (!clientId || !clientSecret) {
    return null;
  }

  return { clientId, clientSecret };
}

function isValidSingleHost(host: string): boolean {
  return Boolean(host) && !/[/\\\s,@]/.test(host);
}

function getAllowedHost(request: Request): string {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (siteUrl) {
    try {
      return new URL(siteUrl).host.toLowerCase();
    } catch {
      // Fall back to request URL host if NEXT_PUBLIC_SITE_URL is malformed.
    }
  }
  return new URL(request.url).host.toLowerCase();
}

export function getRequestOrigin(request: Request): string {
  const { origin } = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host");
  if (
    process.env.NODE_ENV !== "development" &&
    forwardedHost &&
    isValidSingleHost(forwardedHost) &&
    forwardedHost.toLowerCase() === getAllowedHost(request)
  ) {
    return `https://${forwardedHost}`;
  }
  return origin;
}

export function buildGoogleOAuthCookieOptions(maxAge = 600) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: GOOGLE_OAUTH_CALLBACK_PATH,
    maxAge,
    secure: process.env.NODE_ENV === "production",
  };
}
