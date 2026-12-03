import type { Metadata } from "next";
import Link from "next/link";

import { CONTACT_EMAIL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Terms of Service | Better OTU",
  description:
    "Terms of Service for Better OTU, covering unofficial university status, academic schedule verification, acceptable use, and contact details.",
  alternates: {
    canonical: "/terms",
  },
};

const LAST_UPDATED_DATE = "December 2, 2026";

export default function TermsPage() {
  return (
    <div className="flex-1 bg-canvas font-sans text-ink">
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <article className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-sm)]">
          <div className="border-b border-line-subtle bg-surface-subtle/50 px-6 py-6 sm:px-8">
            <p className="text-xs font-medium text-accent-ink">
              Legal &amp; Usage Guidelines
            </p>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Terms of Service
            </h1>
            <p className="mt-2 text-xs text-ink-muted">
              Last updated: {LAST_UPDATED_DATE}
            </p>
          </div>

          <div className="space-y-8 px-6 py-7 text-sm leading-relaxed text-ink-secondary sm:px-8 sm:py-8">
            <section aria-labelledby="unofficial-status">
              <h2
                id="unofficial-status"
                className="text-base font-semibold text-ink"
              >
                1. Unofficial Student Project
              </h2>
              <p className="mt-2">
                <strong className="font-semibold text-ink">Better OTU</strong>{" "}
                is an independent student-built tool for Ontario Tech University
                students. It is not affiliated with, sponsored by, or endorsed
                by Ontario Tech University.
              </p>
            </section>

            <section aria-labelledby="academic-accuracy">
              <h2
                id="academic-accuracy"
                className="text-base font-semibold text-ink"
              >
                2. Academic &amp; Timetable Verification
              </h2>
              <p className="mt-2">
                Course offerings, prerequisites, degree requirements, room
                bookings, and timetable data are provided for planning
                convenience only and may lag behind official updates. Always
                confirm final course registration, degree audits, and exam
                schedules through official Ontario Tech systems (MyOntarioTech
                and the Academic Calendar) and your academic advisor.
              </p>
            </section>

            <section aria-labelledby="acceptable-use">
              <h2
                id="acceptable-use"
                className="text-base font-semibold text-ink"
              >
                3. Accounts &amp; Acceptable Use
              </h2>
              <ul className="mt-2 list-disc space-y-1.5 pl-5">
                <li>
                  Signed-in features require a valid{" "}
                  <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-xs text-ink">
                    @ontariotechu.net
                  </code>{" "}
                  account.
                </li>
                <li>
                  Do not abuse API endpoints, submit automated spam, or attempt
                  to access another user&apos;s data.
                </li>
                <li>
                  We reserve the right to update, suspend, or remove features
                  or accounts that violate these terms.
                </li>
              </ul>
            </section>

            <section aria-labelledby="liability">
              <h2
                id="liability"
                className="text-base font-semibold text-ink"
              >
                4. Disclaimer of Warranties
              </h2>
              <p className="mt-2">
                Better OTU is provided &ldquo;as is&rdquo; without warranties of
                any kind. We are not responsible for missed registrations,
                schedule conflicts, or academic decisions made based on
                information shown on the site.
              </p>
            </section>

            <section
              aria-labelledby="terms-contact"
              className="rounded-xl border border-line bg-surface-subtle/60 p-4"
            >
              <h2
                id="terms-contact"
                className="text-sm font-semibold text-ink"
              >
                Questions or Contact
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                Questions about these terms? Email{" "}
                <a
                  href={`mailto:${CONTACT_EMAIL}`}
                  className="font-medium text-accent-ink underline decoration-accent-line underline-offset-2 hover:text-ink"
                >
                  {CONTACT_EMAIL}
                </a>{" "}
                or review our{" "}
                <Link
                  href="/privacy-policy"
                  className="font-medium text-accent-ink underline decoration-accent-line underline-offset-2 hover:text-ink"
                >
                  Privacy Policy
                </Link>
                .
              </p>
            </section>

            <div className="flex flex-wrap items-center gap-3 border-t border-line-subtle pt-5">
              <Link
                href="/"
                className="inline-flex items-center rounded-lg border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
              >
                &larr; Back to Home
              </Link>
            </div>
          </div>
        </article>
      </main>
    </div>
  );
}
