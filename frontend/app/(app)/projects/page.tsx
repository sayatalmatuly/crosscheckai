"use client";
import { tr } from "@/lib/i18n";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { usePoll, type ProjectRow } from "@/lib/api";
import { CreateProjectButton, ProjectsTable } from "@/components/ProjectsTable";
import { Loading, Offline } from "@/components/ui";

function Projects() {
  const q = useSearchParams().get("q") ?? "";
  const { data, error, reload } = usePoll<{ projects: ProjectRow[] }>(`/api/projects${q ? `?q=${encodeURIComponent(q)}` : ""}`, 4000);
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{tr("Проекты")}</h1>
          <p className="mt-1 text-sm text-muted">{q ? <>{tr("Поиск: «")}{q}»</> : tr("Все проекты бюро и статус их проверок")}</p>
        </div>
        <CreateProjectButton />
      </div>
      <section className="card">{data ? <ProjectsTable projects={data.projects} onChanged={reload} /> : <Loading />}</section>
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Projects /></Suspense>;
}
