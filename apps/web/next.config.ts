import type { NextConfig } from "next";

const config: NextConfig = {
  async redirects() {
    return [{ source: "/account", destination: "/login", permanent: true }];
  },
  async rewrites() {
    const origin = new URL(process.env.API_ORIGIN ?? "http://127.0.0.1:4000").origin;
    return [{ source: "/api/:path*", destination: origin + "/api/:path*" }];
  }
};

export default config;
