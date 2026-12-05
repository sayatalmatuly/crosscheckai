import type { NextConfig } from "next";

// Все запросы /api/* проксируются на Django (по умолчанию http://127.0.0.1:8000)
const backend = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // отдельная папка сборки позволяет собрать проект, не останавливая next dev
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // загрузка больших DWG через локальный прокси /api: по умолчанию Next обрезает тело запроса на 10 МБ.
  // На Vercel прокси не используется (rewrites из vercel.json), поэтому опция не нужна.
  ...(process.env.VERCEL ? {} : { experimental: { middlewareClientMaxBodySize: "300mb" } }),
  // Локально (./run.sh) Next.js сам проксирует /api на Django. На Vercel /api уходит в сервис backend
  // по rewrites из vercel.json ещё до Next.js, поэтому прокси здесь не нужен.
  async rewrites() {
    return process.env.VERCEL ? [] : [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
};

export default nextConfig;
