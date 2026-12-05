"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { fmtDate, fmtPct, send, STATUS, type ProjectRow } from "@/lib/api";
import { Badge, Chips, DemoExample, Empty, Progress, Thumb } from "./ui";
import { DeleteProjectDialog } from "./DeleteProject";

const TABS = [
  { key: "all", label: tr("Все") },
  { key: "work", label: tr("В работе") },
  { key: "review", label: tr("На проверке") },
  { key: "done", label: tr("Завершены") },
] as const;

export function ProjectsTable({ projects, limit, footer, onChanged }:
  { projects: ProjectRow[]; limit?: number; footer?: React.ReactNode; onChanged?: () => void }) {
  const router = useRouter();
  const [del, setDel] = useState<ProjectRow | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("all");
  const count = (k: string) => (k === "all" ? projects.length : projects.filter((p) => p.phase === k).length);
  const rows = projects.filter((p) => tab === "all" || p.phase === tab).slice(0, limit);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
        <h2 className="text-[15px] font-semibold">{tr("Проекты")}</h2>
        <div className="flex items-center gap-1 rounded-xl border border-line bg-panel2 p-1 text-xs">
          {TABS.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 leading-none transition ${tab === t.key ? "bg-accent/20 text-fg" : "text-muted hover:text-fg"}`}>
              {tr(t.label)}
              <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded bg-line px-1 tabular-nums">{count(t.key)}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] table-fixed">
          <colgroup>
            <col />
            <col className="w-[112px] 2xl:w-[150px]" />
            <col className="w-[120px] 2xl:w-[180px]" />
            <col className="w-[86px] 2xl:w-[110px]" />
            <col className="w-[66px] 2xl:w-[90px]" />
            <col className="w-[128px] 2xl:w-[150px]" />
            <col className="w-[44px]" />
          </colgroup>
          <thead>
            <tr><th className="th pl-5">{tr("Проект")}</th><th className="th">{tr("Разделы")}</th><th className="th">{tr("Соответствие")}</th>
              <th className="th">{tr("Проверка")}</th><th className="th">{tr("Срок")}</th><th className="th">{tr("Статус")}</th><th className="th pr-3" aria-label={tr("Действия")} /></tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} onClick={() => router.push(`/projects/${p.id}`)} className="cursor-pointer transition hover:bg-panel2/60">
                <td className="td pl-5 align-middle">
                  <div className="flex min-w-0 items-center gap-3">
                    <Thumb seed={p.id} className="hidden h-9 w-14 shrink-0 2xl:block" />
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-semibold" title={p.name}>{p.name}</span>
                        {p.illustrative && <DemoExample />}
                      </div>
                      <div className="truncate text-xs text-muted">{p.city || "—"}</div>
                    </div>
                  </div>
                </td>
                <td className="td align-middle"><Chips items={p.sections} max={2} /></td>
                <td className="td align-middle">
                  <div className="text-sm font-semibold">{fmtPct(p.compliance)}</div>
                  <Progress value={p.compliance} className="mt-1.5" />
                </td>
                <td className="td whitespace-nowrap align-middle tabular-nums text-muted">{p.elements_total ? `${p.elements_ok} / ${p.elements_total}` : "—"}</td>
                <td className={`td ${p.days_left !== null && p.days_left <= 14 && p.phase !== "done" ? "text-warn" : "text-muted"} whitespace-nowrap align-middle`}>{fmtDate(p.deadline)}</td>
                <td className="td align-middle"><Badge tone={STATUS[p.status].tone}>{tr(STATUS[p.status].label)}</Badge></td>
                <td className="td pr-3 text-right align-middle">
                  {p.can_delete && (
                    <button onClick={(e) => { e.stopPropagation(); setDel(p); }} title={tr("Удалить проект")} aria-label={tr("Удалить проект")}
                      className="rounded-md p-1.5 text-muted opacity-60 transition hover:bg-crit/10 hover:text-crit hover:opacity-100"><Trash2 size={15} /></button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>{tr("Нет проектов в этой категории")}</Empty>}
      </div>
      {del && <DeleteProjectDialog project={del} onClose={() => setDel(null)}
        onDeleted={() => { setDel(null); if (onChanged) onChanged(); else router.refresh(); }} />}
      {footer && <div className="flex items-center justify-between border-t border-line px-5 py-3">{footer}</div>}
    </div>
  );
}

export function CreateProjectButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [form, setForm] = useState({ name: "", city: tr("Кызылорда"), sections: tr("КЖ"), deadline: "" });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      const r = await send<{ id: number }>("/api/projects", "POST", form);
      router.push(`/projects/${r.id}`);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}><Plus size={16} /> {tr("Создать проект")}</button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setOpen(false)}>
          <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="card w-full max-w-md space-y-3 bg-bg p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{tr("Новый проект")}</h3>
              <button type="button" onClick={() => setOpen(false)} className="text-muted hover:text-fg"><X size={18} /></button>
            </div>
            <label className="block text-xs text-muted">{tr("Название")}
              <input className="input mt-1" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={tr(tr("ЖК Нурлы Жол"))} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs text-muted">{tr("Город")}
                <input className="input mt-1" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder={tr(tr("Кызылорда"))} />
              </label>
              <label className="block text-xs text-muted">{tr("Срок")}
                <input type="date" className="input mt-1" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} />
              </label>
            </div>
            <label className="block text-xs text-muted">{tr("Разделы (через запятую)")}
              <input className="input mt-1" value={form.sections} onChange={(e) => setForm({ ...form, sections: e.target.value })} />
            </label>
            <p className="text-xs text-muted">{tr("Для проекта будет создана папка в projects/ — чертежи можно загрузить на странице проекта или просто сохранить в эту папку.")}</p>
            {err && <p className="text-sm text-crit">{err}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn" onClick={() => setOpen(false)}>{tr("Отмена")}</button>
              <button className="btn-primary" disabled={busy}>{tr("Создать")}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

export function ProjectsFooter() {
  return (
    <>
      <CreateProjectButton />
      <Link href="/projects" className="text-xs text-muted hover:text-fg">{tr("Все проекты →")}</Link>
    </>
  );
}
