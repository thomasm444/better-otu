import type { Metadata } from "next";

import { InfoPageFooterLinks } from "@/components/info-page-footer-links";

import { FeedbackForm } from "./_components/feedback-form";

export const metadata: Metadata = {
  title: "Feedback | Better OTU",
  description:
    "Report a bug or suggest a new feature for Better OTU, anonymously or with a contact email.",
  alternates: {
    canonical: "/feedback",
  },
};

export default function FeedbackPage() {
  return (
    <div className="flex-1 bg-canvas font-sans text-ink">
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <article className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-sm)]">
          <div className="border-b border-line-subtle bg-surface-subtle/50 px-6 py-6 sm:px-8">
            <p className="text-xs font-medium text-accent-ink">
              Community &amp; Support
            </p>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Send Feedback
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-ink-muted">
              Spotted a bug or have an idea for a new feature? Let us know
              below. Submissions are anonymous unless you choose to include an
              email.
            </p>
          </div>

          <div className="space-y-6 px-6 py-7 sm:px-8 sm:py-8">
            <FeedbackForm />
            <InfoPageFooterLinks currentPage="feedback" />
          </div>
        </article>
      </main>
    </div>
  );
}
