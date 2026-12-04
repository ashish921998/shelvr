import type { NextConfig } from "next";

import { PUBLIC_PATHS } from "./src/lib/publicPaths";

const legacyHost = {
  type: "host",
  value: String.raw`shelvr-web\.vercel\.app`,
} as const;

const nextConfig: NextConfig = {
  experimental: { globalNotFound: true },
  async redirects() {
    return PUBLIC_PATHS.map((source) => ({
      source,
      destination: `https://tryshelvr.app${source}`,
      permanent: true,
      has: [legacyHost],
    }));
  },
};

export default nextConfig;
