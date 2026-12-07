import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * Supabase client for Server Components, Route Handlers and Server Actions.
 *
 * Create a new one per request: it carries the request's auth cookies, so a
 * shared module-level instance would leak one user's session into another
 * user's request.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: {
        path: "/",
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      },
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Server Components cannot write cookies. When that happens the
            // write is skipped here and the refresh is handled by src/proxy.ts
            // on the next request instead.
          }
        },
      },
    },
  );
}

/**
 * Cryptographically verifies the session JWT via `getClaims()` (cached JWKS,
 * avoiding a `/auth/v1/user` network round-trip) with a `getUser()` fallback.
 */
export async function getVerifiedServerUser(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<{
  id: string;
  email: string;
  user_metadata?: Record<string, unknown>;
} | null> {
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims as
    | {
        sub?: unknown;
        email?: unknown;
        user_metadata?: Record<string, unknown>;
      }
    | undefined;
  const sub = typeof claims?.sub === "string" ? claims.sub : null;
  const email =
    typeof claims?.email === "string" ? claims.email.toLowerCase().trim() : "";

  if (sub && email) {
    return {
      id: sub,
      email,
      user_metadata: claims?.user_metadata,
    };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const fallbackEmail = user?.email?.toLowerCase().trim() ?? "";
  if (!user || !fallbackEmail) return null;

  return {
    id: user.id,
    email: fallbackEmail,
    user_metadata: user.user_metadata,
  };
}
