export const SITE_NAME = "Better OTU";

export const SITE_DESCRIPTION =
  "Interactive campus room availability, course timetables, and degree planning built for Ontario Tech University students.";

export const CONTACT_EMAIL = "frankant36@gmail.com";

function resolveSiteUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "https://betterotu.ca");
  return raw.replace(/\/+$/, "");
}

export const SITE_URL = resolveSiteUrl();
