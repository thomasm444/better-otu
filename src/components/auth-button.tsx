"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth-provider";
import { useFeedback } from "@/components/feedback-provider";
import { isAdminEmail } from "@/lib/admin-auth";
import { signInWithOntarioTechGoogle, signOut } from "@/lib/auth";
import { invalidateDegreePlansCache } from "@/lib/degree-plan-storage";
import { invalidateStudentProfileCache } from "@/lib/student-courses";

const ProfileDrawer = dynamic(
  () => import("@/components/profile-drawer").then((m) => m.ProfileDrawer),
  { ssr: false },
);

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function isPublicAuthRoute(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/privacy-policy" ||
    pathname.startsWith("/privacy-policy/") ||
    pathname === "/terms" ||
    pathname.startsWith("/terms/") ||
    pathname === "/contact" ||
    pathname.startsWith("/contact/") ||
    pathname === "/feedback"
  );
}

export function AuthButton({
  compact = false,
  isProfileActive = false,
  isFeedbackActive = false,
  isAdminActive = false,
  onAuthChange,
}: {
  compact?: boolean;
  isProfileActive?: boolean;
  isFeedbackActive?: boolean;
  isAdminActive?: boolean;
  onAuthChange?: (isSignedIn: boolean) => void;
} = {}) {
  const router = useRouter();
  const profileTriggerRef = useRef<HTMLButtonElement>(null);
  const onAuthChangeRef = useRef(onAuthChange);
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  const { user, authReady, lastEvent } = useAuth();
  const { isOpen: feedbackPopupOpen, openFeedback } = useFeedback();
  const prevLastEventRef = useRef(lastEvent);
  const loading = !isHydrated || !authReady;
  const [submitting, setSubmitting] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [hasOpenedProfile, setHasOpenedProfile] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    onAuthChangeRef.current = onAuthChange;
  }, [onAuthChange]);

  useEffect(() => {
    // Surface OAuth or domain-restriction errors redirected from /auth/callback.
    const url = new URL(window.location.href);
    const authError = url.searchParams.get("auth_error");
    if (authError) {
      queueMicrotask(() => setErrorMessage(authError));
      url.searchParams.delete("auth_error");
      window.history.replaceState({}, "", url.toString());
    }
  }, []);

  useEffect(() => {
    if (!authReady) return;
    onAuthChangeRef.current?.(Boolean(user));
  }, [authReady, user]);

  useEffect(() => {
    const prevEvent = prevLastEventRef.current;
    prevLastEventRef.current = lastEvent;
    if (
      lastEvent === "SIGNED_OUT" &&
      prevEvent !== "SIGNED_OUT" &&
      !isPublicAuthRoute(window.location.pathname)
    ) {
      router.replace("/login");
      router.refresh();
    }
  }, [lastEvent, router]);

  async function handleSignIn() {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      await signInWithOntarioTechGoogle();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to start Google sign-in.",
      );
      setSubmitting(false);
    }
  }

  async function handleSignOut() {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      invalidateStudentProfileCache();
      invalidateDegreePlansCache();
      await signOut();
      router.replace("/login");
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to sign out.",
      );
      setSubmitting(false);
    }
  }

  const displayName =
    (user?.user_metadata?.full_name as string | undefined) ??
    (user?.user_metadata?.name as string | undefined) ??
    user?.email ??
    "Student";

  if (compact) {
    return (
      <>
        <div className="flex items-center gap-2">
          {loading ? (
            <div className="h-7 w-24 rounded-md bg-surface-subtle" />
          ) : user ? (
            <div className="flex items-center gap-1.5">
              <span className="hidden max-w-[140px] truncate text-xs text-ink-secondary md:inline">
                {displayName}
              </span>
              <button
                ref={profileTriggerRef}
                type="button"
                onClick={() => {
                  setHasOpenedProfile(true);
                  setProfileOpen(true);
                }}
                aria-expanded={profileOpen}
                className={`inline-flex h-7 cursor-pointer items-center whitespace-nowrap rounded-md border px-2 text-xs font-medium leading-none transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
                  profileOpen || isProfileActive
                    ? "border-accent-line bg-accent-soft text-accent-ink"
                    : "border-line bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                }`}
              >
                Settings
              </button>
              <button
                type="button"
                onClick={openFeedback}
                aria-expanded={feedbackPopupOpen}
                className={`inline-flex h-7 cursor-pointer items-center whitespace-nowrap rounded-md border px-2 text-xs font-medium leading-none transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
                  feedbackPopupOpen || isFeedbackActive
                    ? "border-accent-line bg-accent-soft text-accent-ink"
                    : "border-line bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                }`}
              >
                Feedback
              </button>
              {isAdminEmail(user.email) && (
                <Link
                  href="/admin"
                  aria-current={isAdminActive ? "page" : undefined}
                  className={`inline-flex h-7 cursor-pointer items-center whitespace-nowrap rounded-md border px-2 text-xs font-medium leading-none transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
                    isAdminActive
                      ? "border-accent-line bg-accent-soft text-accent-ink"
                      : "border-line bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                  }`}
                >
                  Admin
                </Link>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={handleSignIn}
              disabled={submitting}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50"
            >
              {submitting ? (
                "Redirecting..."
              ) : (
                <>
                  <span className="sm:hidden">Sign in</span>
                  <span className="hidden sm:inline">
                    Sign in with @ontariotechu.net
                  </span>
                </>
              )}
            </button>
          )}
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="fixed top-12 right-3 z-[2000] flex items-center gap-2 rounded-lg border border-danger-line bg-danger-soft px-3 py-1.5 text-xs text-danger shadow-[var(--shadow-md)]"
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="font-medium hover:underline"
              aria-label="Dismiss error"
            >
              Dismiss
            </button>
          </div>
        )}
        {user && (profileOpen || hasOpenedProfile) && (
          <ProfileDrawer
            isOpen={profileOpen}
            onClose={() => setProfileOpen(false)}
            user={user}
            displayName={displayName}
            onSignOut={handleSignOut}
            signingOut={submitting}
            triggerRef={profileTriggerRef}
          />
        )}
      </>
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      {loading ? (
        <div className="h-9 w-48 rounded-lg bg-surface-subtle" />
      ) : user ? (
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-1.5 shadow-[var(--shadow-sm)]">
          <div className="text-right">
            <p className="text-xs font-medium text-ink">
              {displayName}
            </p>
            {user.email && (
              <p className="text-[11px] text-ink-muted">
                {user.email}
              </p>
            )}
          </div>
          <button
            ref={profileTriggerRef}
            type="button"
            onClick={() => {
              setHasOpenedProfile(true);
              setProfileOpen(true);
            }}
            aria-expanded={profileOpen}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            Settings
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={submitting}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
          >
            {submitting ? "Signing out..." : "Sign out"}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleSignIn}
          disabled={submitting}
          className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink shadow-[var(--shadow-sm)] transition-colors hover:bg-surface-subtle disabled:opacity-50"
        >
          {submitting ? "Redirecting..." : "Sign in with @ontariotechu.net"}
        </button>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-danger-line bg-danger-soft px-3 py-1.5 text-xs text-danger"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="font-medium hover:underline"
            aria-label="Dismiss error"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
