"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calculator, FileSpreadsheet } from "lucide-react";
import { fmtTime, usePoll } from "@/lib/api";
import { tr } from "@/lib/i18n";
import { Badge, Empty, Loading, Offline } from "@/components/ui";

interface CalcRow {
  project: { id: number; name: string; is_demo: boolean };
  calc: { file: string | null; fmt?: string; elements?: number; columns?: number; beams?: number; bad_rows?: number;
    updated_at?: string; error?: string; custom_mapping?: boolean };
  drawings: { id: number; name: string }[];
  issues: number; critical: number; checked: number;
}

export default function CalcsPage() {
  const router = useRouter();
  const { data, error } = usePoll<{ projects: CalcRow[] }>("/api/calcs", 5000);
  const rows = (data?.projects ?? []).slice().sort((a, b) => Number(Boolean(b.calc.file)) - Number(Boolean(a.calc.file)));
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{tr("Расчёты")}</h1>
        <p className="mt-1 text-sm text-muted">{tr("Файлы расчёта по проектам: из них берутся сечения и армирование для сверки с чертежами")}</p>
      </div>
      <section className="card pt-2">
        {!data ? <Loading /> : !rows.length ? <Empty>{tr("Проектов пока нет")}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr>
                <th className="th pl-5">{tr("Проект")}</th><th className="th">{tr("Файл расчёта")}</th><th className="th">{tr("Элементов")}</th>
                <th className="th">{tr("Обновлён")}</th><th className="th">{tr("Чертежи")}</th><th className="th pr-5">{tr("Сверка")}</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.project.id} onClick={() => router.push(`/calcs/${r.project.id}`)} className="cursor-pointer hover:bg-panel2/60">
                    <td className="td pl-5">
                      <div className="font-semibold">{r.project.name}</div>
                      {r.project.is_demo && <span className="text-xs text-muted">{tr("демо-данные")}</span>}
                    </td>
                    <td className="td">
                      {r.calc.file ? (
                        <span className="flex items-center gap-2"><FileSpreadsheet size={16} className="text-ok" />
                          <span className="font-medium">{r.calc.file}</span>
                          <span className="rounded border border-line-strong px-1 text-[10px] uppercase text-muted">{r.calc.fmt}</span>
                          {r.calc.custom_mapping && <span className="text-[11px] text-muted">{tr("свои столбцы")}</span>}
                        </span>
                      ) : <span className="text-muted">{tr("нет файла")}</span>}
                      {r.calc.error && <div className="mt-1 text-xs text-warn">{r.calc.error}</div>}
                    </td>
                    <td className="td">
                      {r.calc.file ? <><span className="font-semibold">{r.calc.elements}</span>
                        <span className="text-xs text-muted"> · {tr("колонн")} {r.calc.columns} · {tr("балок")} {r.calc.beams}</span>
                        {!!r.calc.bad_rows && <div className="text-xs text-warn">{tr("строк с ошибками")}: {r.calc.bad_rows}</div>}</> : "—"}
                    </td>
                    <td className="td whitespace-nowrap text-muted">{fmtTime(r.calc.updated_at)}</td>
                    <td className="td">
                      <div className="flex flex-col gap-0.5">
                        {r.drawings.slice(0, 3).map((d) => (
                          <Link key={d.id} href={`/drawings/${d.id}`} onClick={(e) => e.stopPropagation()} className="truncate text-xs text-accent2 hover:underline">{d.name}</Link>
                        ))}
                        {r.drawings.length > 3 && <span className="text-xs text-muted">+{r.drawings.length - 3}</span>}
                        {!r.drawings.length && <span className="text-xs text-muted">—</span>}
                      </div>
                    </td>
                    <td className="td pr-5">
                      {!r.calc.file ? <Badge tone="muted">{tr("Нет расчёта")}</Badge>
                        : !r.checked ? <Badge tone="muted">{tr("Без сверки")}</Badge>
                        : r.critical ? <Badge tone="crit">{tr("Критично")}: {r.critical}</Badge>
                        : r.issues ? <Badge tone="warn">{tr("Замечания")}: {r.issues}</Badge>
                        : <Badge tone="ok">{tr("Соответствует")}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="flex items-center gap-2 text-xs text-muted"><Calculator size={14} />
        {tr("Расчёт — таблица с колонками element, b, h, n_bars, d_bar (или любыми другими названиями — их можно сопоставить на странице расчёта).")}</p>
    </div>
  );
}
