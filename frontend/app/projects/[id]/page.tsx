"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useRef, useState } from "react";
import { CalendarClock, ChevronRight, FolderOpen, Info, Upload } from "lucide-react";
import { fmtDate, fmtPct, fmtTime, PHASE, send, STATUS, usePoll, type ActivityRow, type DrawingRow, type ProjectRow } from "@/lib/api";
import { DrawingsTable } from "@/components/DrawingsTable";
import { Avatar, Badge, Card, Chips, Loading, Offline, Ring, Thumb } from "@/components/ui";

interface Detail { project: ProjectRow; drawings: DrawingRow[]; calc: string | null; activity: ActivityRow[] }

function UploadCard({ project, calc, onDone }: { project: ProjectRow; calc: string | null; onDone: () => void }) {
  const drawing = useRef<HTMLInputElement>(null);
  const calcRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData();
    if (drawing.current?.files?.[0]) fd.append("drawing", drawing.current.files[0]);
    if (calcRef.current?.files?.[0]) fd.append("calc", calcRef.current.files[0]);
    if (![...fd.keys()].length) { setMsg({ ok: false, text: "Выберите чертёж и/или расчёт" }); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await send<{ saved: string[]; checks: { issues: number; error: string }[] }>(`/api/projects/${project.id}/upload`, "POST", fd);
      const found = r.checks.reduce((s, c) => s + c.issues, 0);
      const err = r.checks.find((c) => c.error)?.error;
      setMsg({ ok: !err, text: err ? err : r.checks.length ? `Сохранено: ${r.saved.join(", ")}. Проверено чертежей: ${r.checks.length}, расхождений: ${found}`
        : `Сохранено: ${r.saved.join(", ")}. Изменений для проверки нет` });
      if (drawing.current) drawing.current.value = "";
      if (calcRef.current) calcRef.current.value = "";
      onDone();
    } catch (x) { setMsg({ ok: false, text: (x as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Card title="Загрузить чертёж и расчёт">
      {project.is_demo ? (
        <p className="flex gap-2 text-sm text-muted"><Info size={16} className="mt-0.5 shrink-0" />Демонстрационный проект: данные заполнены командой seed_demo. Загрузка файлов создаст для него папку в projects/.</p>
      ) : (
        <p className="flex gap-2 text-sm text-muted"><FolderOpen size={16} className="mt-0.5 shrink-0" />
          <span>Папка проекта: <code className="whitespace-nowrap text-fg">projects/{project.folder}</code>. Сохранённые туда файлы проверяются автоматически.</span></p>
      )}
      <form onSubmit={submit} className="mt-3 space-y-3">
        <label className="block text-xs text-muted">Чертёж (.dxf, .dwg — нужен ODA File Converter)
          <input ref={drawing} type="file" accept=".dxf,.dwg" className="input mt-1 file:mr-3 file:rounded-lg file:border-0 file:bg-accent/20 file:px-2 file:py-1 file:text-fg" />
        </label>
        <label className="block text-xs text-muted">Расчёт (.csv или .xlsx: element, b, h, n_bars, d_bar){calc && <> · сейчас: <span className="text-fg">{calc}</span></>}
          <input ref={calcRef} type="file" accept=".csv,.xlsx" className="input mt-1 file:mr-3 file:rounded-lg file:border-0 file:bg-accent/20 file:px-2 file:py-1 file:text-fg" />
        </label>
        <button className="btn-primary" disabled={busy}><Upload size={16} />{busy ? "Проверяю…" : "Загрузить и проверить"}</button>
        {msg && <p className={`text-sm ${msg.ok ? "text-ok" : "text-crit"}`}>{msg.text}</p>}
      </form>
    </Card>
  );
}

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = usePoll<Detail>(`/api/projects/${id}`, 3000);
  if (!data) return <><Offline message={error} /><Loading /></>;
  const p = data.project;
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <nav className="flex items-center gap-2 text-sm text-muted">
        <Link href="/projects" className="hover:text-fg">Проекты</Link><ChevronRight size={14} /><span className="text-fg">{p.name}</span>
      </nav>
      <section className="card flex flex-wrap items-center gap-5 p-5">
        <Thumb seed={p.id} className="h-20 w-28" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold">{p.name}</h1>
            <Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge>
            {p.is_demo && <Badge tone="muted">демо-данные</Badge>}
          </div>
          <div className="mt-1 text-sm text-muted">{p.city || "—"} · Стадия {p.stage} · {PHASE[p.phase]}</div>
          <div className="mt-2"><Chips items={p.sections} max={8} /></div>
        </div>
        <div className="flex items-center gap-2 text-sm"><CalendarClock size={18} className="text-muted" /> Срок: {fmtDate(p.deadline)}
          {p.days_left !== null && p.days_left >= 0 && <span className="text-muted">(через {p.days_left} дн.)</span>}</div>
        <div className="flex items-center gap-3">
          <Ring value={p.compliance} size={72} label={fmtPct(p.compliance)} sub="Соответствие" />
          <div className="text-sm"><div>{p.elements_ok} / {p.elements_total}</div><div className="text-xs text-muted">элементов без ошибок</div>
            <div className="mt-1 text-crit">{p.critical} критичных</div></div>
        </div>
      </section>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <section className="card">
          <header className="px-5 pt-4 pb-2"><h2 className="text-[15px] font-semibold">Чертежи · {data.drawings.length}</h2></header>
          <DrawingsTable rows={data.drawings} showProject={false} />
        </section>
        <div className="space-y-5">
          <UploadCard project={p} calc={data.calc} onDone={reload} />
          <Card title="История">
            <div className="space-y-2.5">
              {data.activity.map((a) => (
                <div key={a.id} className="flex items-start gap-3 text-sm">
                  <Avatar initials={a.initials} size={28} />
                  <div className="min-w-0 flex-1"><div>{a.action}</div><div className="truncate text-xs text-muted">{a.target} · {a.actor}</div></div>
                  <span className="shrink-0 text-xs text-muted">{fmtTime(a.created_at)}</span>
                </div>
              ))}
              {!data.activity.length && <p className="text-sm text-muted">Пока пусто</p>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
