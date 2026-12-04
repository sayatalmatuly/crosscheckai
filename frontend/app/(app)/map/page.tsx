"use client";
import { tr } from "@/lib/i18n";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Loading } from "@/components/ui";

const SiteMap = dynamic(() => import("@/components/SiteMap"), { ssr: false, loading: () => <Loading label={tr(tr("Загрузка карты…"))} /> });

function MapPage() {
  const project = useSearchParams().get("project");
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{tr("Карта участков · Кызылорда")}</h1>
        <p className="mt-1 text-sm text-muted">{tr("Здание из чертежа на реальном участке: перемещайте и поворачивайте — проверка границ и соседних зданий идёт сразу")}</p>
      </div>
      <SiteMap key={project ?? "all"} projectId={project ? Number(project) : undefined} />
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><MapPage /></Suspense>;
}
