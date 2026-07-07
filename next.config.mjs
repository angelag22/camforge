/** @type {import('next').NextConfig} */
const nextConfig = {
  // Off deliberately: StrictMode double-invokes effects in dev, which makes
  // MapLibre create → destroy → recreate the map and abort a batch of tiles
  // (harmless AbortErrors). The map init is idempotent; no benefit to the churn.
  reactStrictMode: false,
  // Connectors and the AI relay run in Node route handlers, not the edge runtime.
  serverExternalPackages: ["postgres"],
  // Serve the SVG icon for the legacy /favicon.ico probe so it returns 200.
  async rewrites() {
    return [{ source: "/favicon.ico", destination: "/icon.svg" }];
  },
};

export default nextConfig;
