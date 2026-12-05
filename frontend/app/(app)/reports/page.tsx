"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Download, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { apiFetch, downloadFile, fmtPct, fmtTime, LEVEL, send, usePoll, type IssueRow, type ProjectRow } from "@/lib/api";
import { getLang, LANGS, tr, trServer, type Lang } from "@/lib/i18n";
import { Badge, Card, Empty, Loading, Offline } from "@/components/ui";

interface Preview {
  compliance: number | null; ok: number; total: number; levels: { critical: number; important: number; medium: number };
  notes: string[]; drawings: { id: number; name: string }[]; issues: (IssueRow & { drawing: { id: number; name: string } })[];
}
interface ReportItem {
  id: number; project: { id: number; name: string }; drawing: { id: number; name: string } | null; fmt: string; lang: string;
  issues: number; created_at: string; author: string; name: string; url: string;
}

const FORMATS = [
  { fmt: "pdf", label: "PDF", icon: FileText, hint: "Сводка, план с отметками и таблица расхождений" },
  { fmt: "xlsx", label: "Excel", icon: FileSpreadsheet, hint: "Сводка и все расхождения на отдельных листах" },
  { fmt: "csv", label: "CSV", icon: FileSpreadsheet, hint: "Таблица расхождений для других программ" },
] as const;

export default function ReportsPage() {
  const { data: projects } = usePoll<{ projects: ProjectRow[] }>("/api/projects", 15000);
  const { data: history, error, reload } = usePoll<{ reports: ReportItem[] }>("/api/reports", 8000);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [drawingId, setDrawingId] = useState<number | "">("");
  const [lang, setLang] = useState<Lang>(getLang());
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (projectId === null && projects?.projects.length) {
      const real = projects.projects.find((p) => !p.is_demo && p.drawings) ?? projects.projects[0];
      setProjectId(real.id);
    }
  }, [projects, projectId]);
  const { data: preview } = usePoll<Preview>(projectId ? `/api/reports/preview?project=${projectId}${drawingId ? `&drawing=${drawingId}` : ""}` : null, 10000);

  const generate = async (fmt: string) => {
    if (!projectId) return;
    setBusy(fmt); setErr("");
    try {
      const r = await send<{ id: number; url: string }>("/api/reports", "POST", { project_id: projectId, drawing_id: drawingId || null, format: fmt, lang });
      reload();
      const list = await (await apiFetch("/api/reports")).json() as { reports: ReportItem[] };
      await downloadFile(r.url, list.reports.find((x) => x.id === r.id)?.name ?? `report.${fmt}`);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-5">
      <Offline message={error} />
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{tr("Отчёты")}</h1>
        <p className="mt-1 text-sm text-muted">{tr("Отчёт о проверке по проекту или отдельному чертежу — для ГИПа, заказчика и экспертизы")}</p>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card title={tr("Новый отчёт")}>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-xs font-medium text-muted">{tr("Проект")}
              <select className="input mt-1" value={projectId ?? ""} onChange={(e) => { setProjectId(Number(e.target.value)); setDrawingId(""); }}>
                {projects?.projects.map((p) => <option key={p.id} value={p.id} className="bg-bg">{p.name}{p.is_demo ? ` (${tr("демо")})` : ""}</option>)}
              </select>
            </label>
            <label className="block text-xs font-medium text-muted">{tr("Чертёж")}
              <select className="input mt-1" value={drawingId} onChange={(e) => setDrawingId(e.target.value ? Number(e.target.value) : "")}>
                <option value="" className="bg-bg">{tr("Все чертежи проекта")}</option>
                {preview?.drawings.map((d) => <option key={d.id} value={d.id} className="bg-bg">{d.name}</option>)}
              </select>
            </label>
            <label className="block text-xs font-medium text-muted">{tr("Язык отчёта")}
              <select className="input mt-1" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
                {LANGS.map((l) => <option key={l.code} value={l.code} className="bg-bg">{{ ru: "Русский", kk: "Қазақша", en: "English" }[l.code]}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {FORMATS.map((f) => (
              <button key={f.fmt} disabled={!!busy || !projectId} onClick={() => generate(f.fmt)}
                className="card flex items-start gap-3 p-4 text-left transition hover:border-accent/50 disabled:opacity-60">
                {busy === f.fmt ? <Loader2 size={20} className="mt-0.5 animate-spin text-accent2" /> : <f.icon size={20} className="mt-0.5 text-accent2" />}
                <span><span className="block font-semibold">{tr("Скачать")} {f.label}</span><span className="text-xs text-muted">{tr(f.hint)}</span></span>
              </button>
            ))}
          </div>
          {err && <p className="mt-3 text-sm text-crit">{err}</p>}
        </Card>

        <Card title={tr("Что войдёт в отчёт")}>
          {!preview ? <Loading /> : (
            <div className="space-y-3 text-sm">
              <div className="flex items-baseline justify-between"><span className="text-muted">{tr("Соответствие расчёту")}</span>
                <span className="text-2xl font-bold">{fmtPct(preview.compliance, 1)}</span></div>
              <div className="flex justify-between"><span className="text-muted">{tr("Элементов без ошибок")}</span><span className="font-semibold">{preview.ok} / {preview.total}</span></div>
              <div className="flex flex-wrap gap-2">
                {(["critical", "important", "medium"] as const).map((k) => <Badge key={k} tone={LEVEL[k].tone}>{tr(LEVEL[k].label)}: {preview.levels[k]}</Badge>)}
              </div>
              {!!preview.notes.length && <p className="text-xs text-warn">{tr("Без сверки")}: {preview.notes.join(", ")}</p>}
              <div className="divide-y divide-line">
                {preview.issues.slice(0, 6).map((i) => (
                  <Link key={i.id} href={`/drawings/${i.drawing.id}?issue=${i.number}`} className="block py-1.5 hover:text-accent2">
                    <span className="font-bold">{i.element}</span> · {trServer(i.title)}
                    <span className="block text-xs text-muted">{i.drawing.name}</span>
                  </Link>
                ))}
                {preview.issues.length > 6 && <p className="pt-2 text-xs text-muted">{tr("и ещё {n}", { n: preview.issues.length - 6 })}</p>}
                {!preview.issues.length && <Empty>{tr("Расхождений нет")}</Empty>}
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card title={tr("История отчётов")} bodyClass="pb-2">
        {!history ? <Loading /> : !history.reports.length ? <Empty>{tr("Отчётов пока нет — сформируйте первый выше")}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead><tr>
                <th className="th">{tr("Когда")}</th><th className="th">{tr("Проект")}</th><th className="th">{tr("Чертёж")}</th>
                <th className="th">{tr("Формат")}</th><th className="th">{tr("Язык")}</th><th className="th">{tr("Расхождений")}</th>
                <th className="th">{tr("Автор")}</th><th className="th" />
              </tr></thead>
              <tbody>
                {history.reports.map((r) => (
                  <tr key={r.id}>
                    <td className="td whitespace-nowrap text-muted">{fmtTime(r.created_at)}</td>
                    <td className="td font-medium">{r.project.name}</td>
                    <td className="td text-muted">{r.drawing?.name ?? tr("все чертежи")}</td>
                    <td className="td"><span className="rounded border border-line-strong px-1.5 py-0.5 text-[11px] font-semibold uppercase">{r.fmt}</span></td>
                    <td className="td uppercase text-muted">{r.lang === "kk" ? "KZ" : r.lang}</td>
                    <td className="td">{r.issues}</td>
                    <td className="td text-muted">{r.author}</td>
                    <td className="td text-right">
                      <button className="btn px-2.5 py-1.5 text-xs" onClick={() => downloadFile(r.url, r.name)}><Download size={14} /> {tr("Скачать")}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
