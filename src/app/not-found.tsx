import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Page Not Found | Better OTU",
  description: "The requested Better OTU page could not be found.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center bg-canvas px-4 py-12 font-sans text-ink">
      <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-7 text-center shadow-[var(--shadow-sm)] sm:p-9">
        <p className="text-xs font-semibold tracking-wider text-accent-ink uppercase">
          404 &bull; Not Found
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          This page doesn&apos;t exist
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-ink-secondary">
          The link you followed may be outdated or the route moved. Jump back
          into one of Better OTU&apos;s tools below.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <Link
            href="/"
            className="inline-flex items-center rounded-xl bg-brand px-4 py-2 text-xs font-medium text-brand-fg transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
          >
            Go home
          </Link>
          <Link
            href="/degree-planner"
            className="inline-flex items-center rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            Degree Planner
          </Link>
          <Link
            href="/course-schedules"
            className="inline-flex items-center rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            Course Schedules
          </Link>
          <Link
            href="/campus-map"
            className="inline-flex items-center rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            Campus Map
          </Link>
        </div>
      </div>
    </main>
  );
}
