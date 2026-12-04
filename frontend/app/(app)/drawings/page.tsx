"use client";
import { tr } from "@/lib/i18n";
import { usePoll, type DrawingRow } from "@/lib/api";
import { DrawingsTable } from "@/components/DrawingsTable";
import { Loading, Offline } from "@/components/ui";

export default function DrawingsPage() {
  const { data, error } = usePoll<{ drawings: DrawingRow[] }>("/api/drawings", 4000);
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <div><h1 className="text-3xl font-semibold tracking-tight">{tr("Чертежи")}</h1>
        <p className="mt-1 text-sm text-muted">{tr("Все чертежи бюро с результатом последней проверки")}</p></div>
      <section className="card pt-2">{data ? <DrawingsTable rows={data.drawings} /> : <Loading />}</section>
    </div>
  );
}
