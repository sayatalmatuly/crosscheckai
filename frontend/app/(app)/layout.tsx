"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Shell } from "@/components/Shell";
import { Loading } from "@/components/ui";
import { useAuth } from "@/lib/auth";

/** Всё приложение — только после входа; без сессии — на страницу входа. */
export default function AppLayout({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (status === "out") router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [status, router, path]);
  if (status !== "in") return <div className="flex min-h-screen items-center justify-center"><Loading /></div>;
  return <Shell>{children}</Shell>;
}
