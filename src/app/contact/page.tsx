import type { Metadata } from "next";
import Link from "next/link";

import { CONTACT_EMAIL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Contact | Better OTU",
  description:
    "Get in touch with Better OTU for general inquiries, course or degree data corrections, privacy requests, or account deletion.",
  alternates: {
    canonical: "/contact",
  },
};

export default function ContactPage() {
  return (
    <div className="flex-1 bg-canvas font-sans text-ink">
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <article className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-sm)]">
          <div className="border-b border-line-subtle bg-surface-subtle/50 px-6 py-6 sm:px-8">
            <p className="text-xs font-medium text-accent-ink">
              Support &amp; Inquiries
            </p>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Contact
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-ink-muted">
              Reach out about Better OTU, data accuracy, or privacy and account
              requests.
            </p>
          </div>

          <div className="space-y-8 px-6 py-7 text-sm leading-relaxed text-ink-secondary sm:px-8 sm:py-8">
            <section
              aria-labelledby="direct-email"
              className="rounded-xl border border-line bg-surface-subtle/60 p-5"
            >
              <h2
                id="direct-email"
                className="text-base font-semibold text-ink"
              >
                Direct Email
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                For general questions, course or degree requirement corrections,
                or privacy and account deletion requests, email{" "}
                <a
                  href={`mailto:${CONTACT_EMAIL}`}
                  className="font-medium text-accent-ink underline decoration-accent-line underline-offset-2 transition-colors hover:text-ink"
                >
                  {CONTACT_EMAIL}
                </a>
                .
              </p>
              <p className="mt-2 text-xs text-ink-muted">
                When requesting account deletion, please send the message from
                your{" "}
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-ink">
                  @ontariotechu.net
                </code>{" "}
                email address so we can verify account ownership.
              </p>
            </section>

            <section aria-labelledby="bugs-and-features">
              <h2
                id="bugs-and-features"
                className="text-base font-semibold text-ink"
              >
                Bug Reports &amp; Feature Ideas
              </h2>
              <p className="mt-2">
                Signed-in students can also submit bug reports (with optional
                screenshots) or suggest new features directly through our{" "}
                <Link
                  href="/feedback"
                  className="font-medium text-accent-ink underline decoration-accent-line underline-offset-2 transition-colors hover:text-ink"
                >
                  Feedback form
                </Link>
                .
              </p>
            </section>

            <section aria-labelledby="contact-disclaimer">
              <h2
                id="contact-disclaimer"
                className="text-base font-semibold text-ink"
              >
                University Affiliation Notice
              </h2>
              <p className="mt-2">
                Better OTU is an independent student-built project and is not
                affiliated with, sponsored by, or operated by Ontario Tech
                University IT Services or the Office of the Registrar.
              </p>
            </section>

            <div className="flex flex-wrap items-center gap-3 border-t border-line-subtle pt-5">
              <Link
                href="/"
                className="inline-flex items-center rounded-lg border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
              >
                &larr; Back to Home
              </Link>
              <Link
                href="/privacy-policy"
                className="inline-flex items-center rounded-lg border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
              >
                Privacy Policy
              </Link>
              <Link
                href="/terms"
                className="inline-flex items-center rounded-lg border border-line bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
              >
                Terms of Service
              </Link>
            </div>
          </div>
        </article>
      </main>
    </div>
  );
}
