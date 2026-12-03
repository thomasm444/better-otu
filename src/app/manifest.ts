import type { MetadataRoute } from "next";

import { SITE_DESCRIPTION, SITE_NAME } from "@/lib/site";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_NAME,
    short_name: SITE_NAME,
    description: SITE_DESCRIPTION,
    start_url: "/",
    display: "standalone",
    background_color: "#090d16",
    theme_color: "#003c71",
    icons: [
      {
        src: "/images/better-otu-logo-light.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/images/better-otu-logo-light.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
