"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth-provider";

export type InfoPageKey = "privacy" | "terms" | "contact" | "feedback";

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

const INFO_PAGE_LINKS: ReadonlyArray<{
  key: InfoPageKey;
  href: string;
  label: string;
}> = [
  { key: "privacy", href: "/privacy-policy", label: "Privacy Policy" },
  { key: "terms", href: "/terms", label: "Terms of Service" },
  { key: "contact", href: "/contact", label: "Contact" },
  { key: "feedback", href: "/feedback", label: "Feedback" },
];

const BUTTON_CLASS =
  "inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none";

/**
 * Shared footer navigation bar for public info pages.
 * Renders an auth-aware home/sign-in link followed by the other three pages.
 */
export function InfoPageFooterLinks({
  currentPage,
}: {
  currentPage: InfoPageKey;
}) {
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  const { user } = useAuth();
  const signedIn = isHydrated && Boolean(user);

  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-line-subtle pt-5">
      <Link href={signedIn ? "/" : "/login"} className={BUTTON_CLASS}>
        <span aria-hidden="true">&larr;</span>
        <span>{signedIn ? "Back to Home" : "Sign in"}</span>
      </Link>

      {INFO_PAGE_LINKS.filter((item) => item.key !== currentPage).map(
        (item) => (
          <Link key={item.key} href={item.href} className={BUTTON_CLASS}>
            {item.label}
          </Link>
        ),
      )}
    </div>
  );
}
