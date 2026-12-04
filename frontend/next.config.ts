import type { NextConfig } from "next";

// Все запросы /api/* проксируются на Django (по умолчанию http://127.0.0.1:8000)
const backend = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
};

export default nextConfig;
