"use client";

import { AUTH_NEXT_COOKIE_NAME, getSafeNextPath } from "@/lib/onboarding";
import { createClient } from "@/lib/supabase/client";

export const ONTARIO_TECH_DOMAIN = "ontariotechu.net";

export function isOntarioTechEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.toLowerCase().trim().endsWith(`@${ONTARIO_TECH_DOMAIN}`);
}

/**
 * Initiates Google OAuth in the same tab, restricting the Google account
 * chooser to @ontariotechu.net Workspace accounts via `hd: "ontariotechu.net"`.
 *
 * When NEXT_PUBLIC_GOOGLE_CLIENT_ID is configured, redirects directly through
 * `/api/auth/google` so Google's sign-in screen shows this app/domain instead
 * of `<project>.supabase.co`, without opening a popup.
 */
export async function signInWithOntarioTechGoogle(nextPath?: string) {
  const safeNext = getSafeNextPath(
    nextPath ??
      (typeof window !== "undefined"
        ? `${window.location.pathname}${window.location.search}`
        : "/"),
  );

  if (
    typeof window !== "undefined" &&
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim()
  ) {
    const startUrl = new URL("/api/auth/google", window.location.origin);
    if (safeNext !== "/") {
      startUrl.searchParams.set("next", safeNext);
    }
    window.location.assign(startUrl.toString());
    return;
  }

  const supabase = createClient();

  // Keep the OAuth redirectTo URL free of query parameters so exact-match
  // entries in Supabase's Redirect URLs allow-list (e.g. http://localhost:3000/auth/callback)
  // never fall back to the production Site URL.
  if (typeof document !== "undefined") {
    const secureFlag =
      window.location.protocol === "https:" ? "; Secure" : "";
    if (safeNext !== "/") {
      document.cookie = `${AUTH_NEXT_COOKIE_NAME}=${encodeURIComponent(safeNext)}; Path=/; Max-Age=600; SameSite=Lax${secureFlag}`;
    } else {
      document.cookie = `${AUTH_NEXT_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${secureFlag}`;
    }
  }

  const callbackUrl = new URL("/auth/callback", window.location.origin);

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: callbackUrl.toString(),
      queryParams: {
        hd: ONTARIO_TECH_DOMAIN,
        prompt: "select_account",
      },
    },
  });

  if (error) {
    throw error;
  }

  return data;
}

export async function signOut() {
  const supabase = createClient();
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw error;
  }
}
