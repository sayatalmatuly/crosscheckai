"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { fmtDate, fmtPct, send, STATUS, type ProjectRow } from "@/lib/api";
import { Badge, Chips, Empty, Progress, Thumb } from "./ui";

const TABS = [
  { key: "all", label: "Все" },
  { key: "work", label: "В работе" },
  { key: "review", label: "На проверке" },
  { key: "done", label: "Завершены" },
] as const;

export function ProjectsTable({ projects, limit, footer }: { projects: ProjectRow[]; limit?: number; footer?: React.ReactNode }) {
  const router = useRouter();
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("all");
  const count = (k: string) => (k === "all" ? projects.length : projects.filter((p) => p.phase === k).length);
  const rows = projects.filter((p) => tab === "all" || p.phase === tab).slice(0, limit);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
        <h2 className="text-[15px] font-semibold">Проекты</h2>
        <div className="flex gap-1 rounded-xl border border-line bg-panel2 p-1 text-xs">
          {TABS.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`rounded-lg px-2.5 py-1 transition ${tab === t.key ? "bg-accent/20 text-fg" : "text-muted hover:text-fg"}`}>
              {t.label} <span className="ml-1 rounded bg-line px-1">{count(t.key)}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[600px]">
          <thead>
            <tr><th className="th pl-5">Проект</th><th className="th">Разделы</th><th className="th">Соответствие</th>
              <th className="th">Проверка</th><th className="th">Срок</th><th className="th pr-5">Статус</th></tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} onClick={() => router.push(`/projects/${p.id}`)} className="cursor-pointer transition hover:bg-panel2/60">
                <td className="td pl-5">
                  <div className="flex items-center gap-3">
                    <Thumb seed={p.id} className="hidden h-9 w-14 2xl:block" />
                    <div className="min-w-0"><div className="whitespace-nowrap font-medium">{p.name}</div><div className="text-xs text-muted">{p.city || "—"}</div></div>
                  </div>
                </td>
                <td className="td"><Chips items={p.sections} max={2} /></td>
                <td className="td w-32 min-w-28">
                  <div className="text-sm font-medium">{fmtPct(p.compliance)}</div>
                  <Progress value={p.compliance} className="mt-1.5" />
                </td>
                <td className="td text-muted">{p.elements_total ? `${p.elements_ok} / ${p.elements_total}` : "—"}</td>
                <td className={`td ${p.days_left !== null && p.days_left <= 14 && p.phase !== "done" ? "text-warn" : "text-muted"} whitespace-nowrap`}>{fmtDate(p.deadline)}</td>
                <td className="td pr-5"><Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>Нет проектов в этой категории</Empty>}
      </div>
      {footer && <div className="flex items-center justify-between border-t border-line px-5 py-3">{footer}</div>}
    </div>
  );
}

export function CreateProjectButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [form, setForm] = useState({ name: "", city: "", sections: "КЖ", deadline: "" });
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
      <button className="btn" onClick={() => setOpen(true)}><Plus size={16} /> Создать проект</button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setOpen(false)}>
          <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="card w-full max-w-md space-y-3 bg-bg p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">Новый проект</h3>
              <button type="button" onClick={() => setOpen(false)} className="text-muted hover:text-fg"><X size={18} /></button>
            </div>
            <label className="block text-xs text-muted">Название
              <input className="input mt-1" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="ЖК Нурлы Жол" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs text-muted">Город
                <input className="input mt-1" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Астана" />
              </label>
              <label className="block text-xs text-muted">Срок
                <input type="date" className="input mt-1" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} />
              </label>
            </div>
            <label className="block text-xs text-muted">Разделы (через запятую)
              <input className="input mt-1" value={form.sections} onChange={(e) => setForm({ ...form, sections: e.target.value })} />
            </label>
            <p className="text-xs text-muted">Для проекта будет создана папка в projects/ — чертежи можно загрузить на странице проекта или просто сохранить в эту папку.</p>
            {err && <p className="text-sm text-crit">{err}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn" onClick={() => setOpen(false)}>Отмена</button>
              <button className="btn-primary" disabled={busy}>Создать</button>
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
      <Link href="/projects" className="text-xs text-muted hover:text-fg">Все проекты →</Link>
    </>
  );
}
