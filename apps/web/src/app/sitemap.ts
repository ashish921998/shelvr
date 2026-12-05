import type { MetadataRoute } from "next";

import { PUBLIC_PATHS } from "@/lib/publicPaths";
import { SITE_ORIGIN } from "@/lib/siteMetadata";

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PATHS.map((path) => ({
    url: `${SITE_ORIGIN}${path === "/" ? "" : path}`,
  }));
}
