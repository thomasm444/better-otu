import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/auth/",
        "/profile",
        "/onboarding",
        "/feedback/thank-you",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
