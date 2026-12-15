import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import {
  buildOnboardingCookieOptions,
  getSafeNextPath,
  hasResolvedOnboarding,
  ONBOARDING_COOKIE_NAME,
} from "@/lib/onboarding";

const ALLOWED_EMAIL_DOMAIN = "@ontariotechu.net";

const CSP_SHARED_DIRECTIVES = [
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: blob: https://*.supabase.co https://*.gstatic.com https://*.googleusercontent.com https://pbs.twimg.com https://shared.ontariotechu.ca https://tile.openstreetmap.org https://server.arcgisonline.com",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.github.com",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  ...(process.env.NODE_ENV === "production"
    ? ["upgrade-insecure-requests"]
    : []),
];

// Enforced CSP deliberately omits `default-src` and `script-src` so Next.js
// inline bootstrap/RSC scripts continue to work with `cacheComponents` /
// `'use cache'`, while locking down framing, objects, forms, images, and APIs.
const CSP_ENFORCED = CSP_SHARED_DIRECTIVES.join("; ");

// Report-Only CSP adds `default-src` and `script-src` so inline/eval script
// violations remain visible while evaluating nonce support.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self'",
  ...CSP_SHARED_DIRECTIVES,
].join("; ");

function withCspHeaders(res: NextResponse): NextResponse {
  res.headers.set("Content-Security-Policy", CSP_ENFORCED);
  res.headers.set("Content-Security-Policy-Report-Only", CSP_REPORT_ONLY);
  return res;
}

function isPublicAuthPath(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/privacy-policy" ||
    pathname.startsWith("/privacy-policy/") ||
    pathname === "/terms" ||
    pathname.startsWith("/terms/") ||
    pathname === "/contact" ||
    pathname.startsWith("/contact/") ||
    pathname === "/feedback" ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/api/auth/")
  );
}

function isOnboardingExemptPath(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/privacy-policy" ||
    pathname.startsWith("/privacy-policy/") ||
    pathname === "/terms" ||
    pathname.startsWith("/terms/") ||
    pathname === "/contact" ||
    pathname.startsWith("/contact/") ||
    pathname === "/feedback" ||
    pathname.startsWith("/feedback/") ||
    pathname === "/onboarding" ||
    pathname.startsWith("/onboarding/") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/api/")
  );
}

function redirectWithCookies(
  url: URL,
  sourceResponse: NextResponse,
): NextResponse {
  const redirectResponse = NextResponse.redirect(url);
  sourceResponse.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie);
  });
  return withCspHeaders(redirectResponse);
}

/**
 * Next.js 16 renamed Middleware to Proxy: the file is `proxy.ts`, not
 * `middleware.ts`. It refreshes expiring Supabase auth tokens and enforces
 * mandatory @ontariotechu.net authentication across the application.
 */
export default async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // INTENTIONALLY PUBLIC & UNAUTHENTICATED: Static campus floorplan GeoJSON
  // contains no user or private data and is also published directly at
  // `/data/campus-map.json` (rewritten at `/api/geodata/campus-map`). Bypass
  // the auth gate here so Vercel's Edge CDN and browsers can cache it cleanly;
  // do not gate this dataset behind auth or assume it is private.
  if (pathname === "/api/campus-map") {
    return withCspHeaders(NextResponse.next());
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: {
        path: "/",
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet, headers) => {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          response = NextResponse.next({ request });

          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });

          // Auth responses must never be cached by a CDN or proxy.
          Object.entries(headers).forEach(([key, value]) => {
            response.headers.set(key, value);
          });
        },
      },
    },
  );

  // Cryptographically verifies the JWT (via cached JWKS, or falls back to
  // Auth server for legacy HS256) and refreshes expiring sessions without
  // hitting /auth/v1/user on every request.
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  const userId = typeof claims?.sub === "string" ? claims.sub : null;
  const userEmail = typeof claims?.email === "string" ? claims.email : null;

  const isAuthorizedUser =
    Boolean(userId) &&
    Boolean(userEmail) &&
    userEmail!.toLowerCase().trim().endsWith(ALLOWED_EMAIL_DOMAIN);

  if (!isAuthorizedUser) {
    if (isPublicAuthPath(pathname)) {
      return withCspHeaders(response);
    }

    // Allow external calendar apps (Google Calendar / Apple iCal) to poll the
    // HMAC-signed .ics feed without session cookies.
    if (pathname === "/api/course-schedules/calendar") {
      return withCspHeaders(response);
    }

    if (pathname.startsWith("/api/")) {
      return withCspHeaders(
        NextResponse.json(
          { error: "Authentication required." },
          {
            status: 401,
            headers: {
              "Cache-Control": "private, no-store",
              Vary: "Cookie",
            },
          },
        ),
      );
    }

    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    if (pathname !== "/") {
      loginUrl.searchParams.set("next", `${pathname}${search}`);
    }

    return withCspHeaders(NextResponse.redirect(loginUrl));
  }

  // Signed-in users visiting /login are redirected to their destination or home.
  if (pathname === "/login") {
    const destination = getSafeNextPath(request.nextUrl.searchParams.get("next"));
    const targetUrl = new URL(destination, request.url);
    return redirectWithCookies(targetUrl, response);
  }

  const isPrefetch =
    Boolean(request.headers.get("next-router-prefetch")) ||
    request.headers.get("purpose") === "prefetch";

  if (
    request.method === "GET" &&
    !isPrefetch &&
    !isOnboardingExemptPath(pathname) &&
    request.cookies.get(ONBOARDING_COOKIE_NAME)?.value !== userId
  ) {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("onboarding_completed_at, onboarding_skipped_at")
      .eq("id", userId!)
      .maybeSingle();

    if (profileError) {
      return withCspHeaders(response);
    }

    if (hasResolvedOnboarding(profile)) {
      response.cookies.set(
        ONBOARDING_COOKIE_NAME,
        userId!,
        buildOnboardingCookieOptions(),
      );
      return withCspHeaders(response);
    }

    const onboardingUrl = request.nextUrl.clone();
    onboardingUrl.pathname = "/onboarding";
    onboardingUrl.search = "";
    if (pathname !== "/") {
      onboardingUrl.searchParams.set("next", `${pathname}${search}`);
    }
    return redirectWithCookies(onboardingUrl, response);
  }

  return withCspHeaders(response);
}

export const config = {
  // Everything except Next's static output, static campus map GeoJSON, and public assets.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots\\.txt|sitemap\\.xml|manifest\\.webmanifest|opengraph-image|llms\\.txt|api/geodata/campus-map(?:-scheduled)?|data/campus-map(?:-scheduled)?\\.json|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2?)$).*)",
  ],
};
