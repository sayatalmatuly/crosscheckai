"use client";
import { tr } from "@/lib/i18n";
import { useState } from "react";
import { usePoll, type DrawingRow } from "@/lib/api";
import { DrawingsTable } from "@/components/DrawingsTable";
import { Loading, Offline } from "@/components/ui";

export default function ChecksPage() {
  const [onlyIssues, setOnlyIssues] = useState(true);
  const { data, error } = usePoll<{ drawings: DrawingRow[] }>(`/api/drawings${onlyIssues ? "?issues=1" : ""}`, 3000);
  const rows = (data?.drawings ?? []).filter((d) => d.checked_at)
    .sort((a, b) => (b.critical - a.critical) || (b.checked_at! > a.checked_at! ? 1 : -1));
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-semibold tracking-tight">{tr("Проверки")}</h1>
          <p className="mt-1 text-sm text-muted">{tr("Последняя проверка каждого чертежа: сначала критичные")}</p></div>
        <div className="flex gap-1 rounded-xl border border-line bg-panel2 p-1 text-xs">
          {[[true, tr("С расхождениями")], [false, tr("Все")]].map(([v, l]) => (
            <button key={String(v)} onClick={() => setOnlyIssues(v as boolean)}
              className={`rounded-lg px-3 py-1.5 ${onlyIssues === v ? "bg-accent/20 text-fg" : "text-muted hover:text-fg"}`}>{l as string}</button>
          ))}
        </div>
      </div>
      <section className="card pt-2">{data ? <DrawingsTable rows={rows} /> : <Loading />}</section>
    </div>
  );
}
