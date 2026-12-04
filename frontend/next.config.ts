import type { NextConfig } from "next";

// Все запросы /api/* проксируются на Django (по умолчанию http://127.0.0.1:8000)
const backend = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // отдельная папка сборки позволяет собрать проект, не останавливая next dev
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // загрузка больших DWG через прокси /api: по умолчанию Next обрезает тело запроса на 10 МБ
  experimental: { middlewareClientMaxBodySize: "300mb" },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
};

export default nextConfig;
