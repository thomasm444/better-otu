import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Geist, Geist_Mono, Outfit } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/components/auth-provider";
import { CookieBanner } from "@/components/cookie-banner";
import { HelpTutorialButton } from "@/components/help-tutorial-button";
import {
  FeedbackFooterTrigger,
  FeedbackProvider,
} from "@/components/feedback-provider";
import { SiteNav, SiteNavFallback } from "@/components/site-nav";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const outfit = Outfit({
  variable: "--font-course-code",
  subsets: ["latin"],
  weight: ["600", "700", "800", "900"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_NAME,
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "en_CA",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: `${SITE_NAME} | Ontario Tech University Student Portal`,
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME} | Ontario Tech University Student Portal`,
    description: SITE_DESCRIPTION,
  },
  icons: {
    icon: [
      {
        url: "/favicon.ico",
        sizes: "any",
      },
      {
        url: "/images/better-otu-logo-light.svg",
        type: "image/svg+xml",
        media: "(prefers-color-scheme: light)",
      },
      {
        url: "/images/better-otu-logo-dark.svg",
        type: "image/svg+xml",
        media: "(prefers-color-scheme: dark)",
      },
      {
        url: "/images/better-otu-logo-light.png",
        type: "image/png",
        sizes: "512x512",
      },
    ],
    shortcut: "/favicon.ico",
    apple: "/images/better-otu-logo-light.png",
  },
};

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      inLanguage: "en-CA",
    },
    {
      "@type": "WebApplication",
      name: SITE_NAME,
      url: SITE_URL,
      applicationCategory: "EducationalApplication",
      operatingSystem: "All",
      description: SITE_DESCRIPTION,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "CAD",
      },
    },
  ],
};

const THEME_INIT_SCRIPT = `(function(){try{var k="better-otu:theme:v1";var v=localStorage.getItem(k);var d=v==="dark"||(v!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${outfit.variable} antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
        />
      </head>
      <body className="flex min-h-dvh flex-col font-sans">
        <AuthProvider>
          <FeedbackProvider>
            <Suspense fallback={<SiteNavFallback />}>
              <SiteNav />
            </Suspense>
            <div className="flex min-h-0 flex-1 flex-col pb-[var(--site-footer-height,2.5rem)]">
              {children}
            </div>
            <CookieBanner />
            <HelpTutorialButton />
            <footer className="fixed inset-x-0 bottom-0 z-30 flex h-[var(--site-footer-height,2.5rem)] items-center justify-between gap-3 border-t border-line-subtle bg-surface px-3 py-1 text-[10.5px] leading-tight text-ink-muted sm:justify-center sm:gap-4 sm:px-4 sm:text-[11px]">
              <span className="truncate">
                Unofficial student project &mdash; not affiliated with Ontario Tech
                University
              </span>
              <nav
                aria-label="Legal and contact links"
                className="flex shrink-0 items-center gap-2.5 sm:gap-3"
              >
                <Link
                  href="/privacy-policy"
                  className="transition-colors hover:text-ink"
                >
                  Privacy
                </Link>
                <Link href="/terms" className="transition-colors hover:text-ink">
                  Terms
                </Link>
                <FeedbackFooterTrigger />
                <Link href="/contact" className="transition-colors hover:text-ink">
                  Contact
                </Link>
              </nav>
            </footer>
          </FeedbackProvider>
        </AuthProvider>
      </body>
    </html>
  );
  // go
}
