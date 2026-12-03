import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Thank You | Better OTU",
  description: "Your Better OTU feedback submission has been received.",
  alternates: {
    canonical: "/feedback/thank-you",
  },
  robots: {
    index: false,
    follow: false,
  },
};

export default function FeedbackThankYouPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center bg-canvas px-4 py-12 font-sans text-ink">
      <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-7 shadow-[var(--shadow-sm)] sm:p-9">
        <div
          role="status"
          className="inline-flex items-center rounded-full border border-positive-line bg-positive-soft px-3 py-1 text-xs font-medium text-positive"
        >
          Submission received
        </div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          Thank you for your feedback
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-ink-secondary">
          We&apos;ve saved your report and will use it to improve Better OTU for
          everyone at Ontario Tech.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line-subtle pt-5">
          <Link
            href="/"
            className="inline-flex items-center rounded-xl bg-brand px-4 py-2 text-xs font-medium text-brand-fg transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
          >
            Back to Home
          </Link>
          <Link
            href="/degree-planner"
            className="inline-flex items-center rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            Degree Planner
          </Link>
          <Link
            href="/feedback"
            className="inline-flex items-center rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            Submit another
          </Link>
        </div>
      </div>
    </main>
  );
}
