import type { NextConfig } from "next";

// Bake one revision into the client and both userscript routes. Build workers
// inherit the same timestamp, and starting a server never advances the version.
if (process.env.NODE_ENV === "production") {
  process.env.GEOSTATS_HELPER_REVISION ??= String(Math.floor(Date.now() / 1000));
}

const nextConfig: NextConfig = {
  env: { GEOSTATS_HELPER_REVISION: process.env.GEOSTATS_HELPER_REVISION || "0" },
  output: process.env.NEXT_STANDALONE === "true" ? "standalone" : undefined
};

export default nextConfig;
