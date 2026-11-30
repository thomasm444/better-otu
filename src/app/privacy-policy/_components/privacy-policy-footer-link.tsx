"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth-provider";

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

/**
 * Auth-aware footer action on the Privacy Policy page.
 * Unauthenticated visitors see "Sign in" linking to `/login`;
 * signed-in users see "Back to Home" linking to `/`.
 */
export function PrivacyPolicyFooterLink() {
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  const { user } = useAuth();
  const signedIn = isHydrated && Boolean(user);

  return (
    <Link
      href={signedIn ? "/" : "/login"}
      className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
    >
      <span aria-hidden="true">&larr;</span>
      <span>{signedIn ? "Back to Home" : "Sign in"}</span>
    </Link>
  );
}
