"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Analytics } from "@vercel/analytics/next";

const CONSENT_KEY = "better-otu:cookie-consent:v1";
const CONSENT_EVENT = "better-otu:cookie-consent-change";

type ConsentState = "loading" | "unset" | "accepted" | "essential";

function subscribe(callback: () => void): () => void {
  window.addEventListener(CONSENT_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(CONSENT_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

function getSnapshot(): ConsentState {
  try {
    const val = window.localStorage.getItem(CONSENT_KEY);
    if (val === "accepted" || val === "essential") return val;
    return "unset";
  } catch {
    return "essential";
  }
}

function getServerSnapshot(): ConsentState {
  return "loading";
}

function saveConsent(choice: "accepted" | "essential") {
  try {
    window.localStorage.setItem(CONSENT_KEY, choice);
  } catch {
    // Ignore storage quota / private mode failures
  }
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

export function CookieBanner() {
  const consent = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  return (
    <>
      {consent === "accepted" && <Analytics />}
      {consent === "unset" && (
        <aside
          aria-label="Cookie preferences"
          className="fixed right-3 bottom-[calc(var(--site-footer-height,2.5rem)+0.65rem)] left-3 z-40 mx-auto max-w-xl rounded-2xl border border-line bg-surface/95 px-4 py-3 text-xs text-ink-secondary shadow-[var(--shadow-lg)] backdrop-blur-md sm:left-auto sm:right-4"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <p className="leading-relaxed">
              Better OTU uses essential storage for sign-in and theme settings,
              plus optional anonymous analytics.{" "}
              <Link
                href="/privacy-policy"
                className="font-medium text-accent-ink underline decoration-accent-line underline-offset-2 hover:text-ink"
              >
                Privacy Policy
              </Link>
            </p>
            <div className="flex shrink-0 items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => saveConsent("essential")}
                className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11.5px] font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
              >
                Essential only
              </button>
              <button
                type="button"
                onClick={() => saveConsent("accepted")}
                className="rounded-lg bg-brand px-3 py-1.5 text-[11.5px] font-medium text-brand-fg transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
              >
                Accept
              </button>
            </div>
          </div>
        </aside>
      )}
    </>
  );
}
