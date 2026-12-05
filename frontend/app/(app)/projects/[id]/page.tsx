"use client";
import { tr, trServer } from "@/lib/i18n";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { CalendarClock, ChevronRight, FolderOpen, Info, Trash2, Upload } from "lucide-react";
import { fmtDate, fmtPct, fmtTime, PHASE, send, STATUS, uploadProjectFiles, usePoll, type ActivityRow, type DrawingRow, type ProjectRow } from "@/lib/api";
import dynamic from "next/dynamic";
import { DrawingsTable } from "@/components/DrawingsTable";

const SiteMap = dynamic(() => import("@/components/SiteMap"), { ssr: false });
import { Avatar, Badge, Card, Chips, DemoExample, Loading, Offline, Ring, Thumb } from "@/components/ui";
import { DeleteProjectDialog } from "@/components/DeleteProject";

interface Detail { project: ProjectRow; drawings: DrawingRow[]; calc: string | null; activity: ActivityRow[] }

function UploadCard({ project, calc, onDone }: { project: ProjectRow; calc: string | null; onDone: () => void }) {
  const drawing = useRef<HTMLInputElement>(null);
  const calcRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const files = { drawing: drawing.current?.files?.[0], calc: calcRef.current?.files?.[0] };
    if (!files.drawing && !files.calc) { setMsg({ ok: false, text: tr("Выберите чертёж и/или расчёт") }); return; }
    setBusy(true); setMsg(null); setProgress(null);
    try {
      const r = await uploadProjectFiles(project.id, files, (pct, name) => setProgress(`${name}: ${pct}%`));
      const found = r.checks.reduce((s, c) => s + c.issues, 0);
      const err = r.checks.find((c) => c.error)?.error;
      setMsg({ ok: !err, text: err ? trServer(err) : r.checks.length
        ? tr("Сохранено: {files}. Проверено чертежей: {n}, расхождений: {found}", { files: r.saved.join(", "), n: r.checks.length, found })
        : tr("Сохранено: {files}. Изменений для проверки нет", { files: r.saved.join(", ") }) });
      if (drawing.current) drawing.current.value = "";
      if (calcRef.current) calcRef.current.value = "";
      onDone();
    } catch (x) { setMsg({ ok: false, text: trServer((x as Error).message) }); } finally { setBusy(false); setProgress(null); }
  };
  return (
    <Card title={tr(tr("Загрузить чертёж и расчёт"))}>
      {project.is_demo ? (
        <p className="flex gap-2 text-sm text-muted"><Info size={16} className="mt-0.5 shrink-0" />{tr("Демонстрационный проект: данные заполнены командой seed_demo. Загрузка файлов создаст для него папку в projects/.")}</p>
      ) : (
        <p className="flex gap-2 text-sm text-muted"><FolderOpen size={16} className="mt-0.5 shrink-0" />
          <span>{tr("Папка проекта:")} <code className="whitespace-nowrap text-fg">projects/{project.folder}</code>{tr(". Сохранённые туда файлы проверяются автоматически.")}</span></p>
      )}
      <form onSubmit={submit} className="mt-3 space-y-3">
        <label className="block text-xs text-muted">{tr("Чертёж (.dwg, .dxf) или документ (.pdf)")}
          <input ref={drawing} type="file" accept=".dxf,.dwg,.pdf" className="input mt-1 file:mr-3 file:rounded-lg file:border-0 file:bg-accent/20 file:px-2 file:py-1 file:text-fg" />
        </label>
        <label className="block text-xs text-muted">{tr("Расчёт (.csv, .xlsx или .xls: element, b, h, n_bars, d_bar)")}{calc && <> {tr("· сейчас:")} <span className="text-fg">{calc}</span></>}
          <input ref={calcRef} type="file" accept=".csv,.xlsx,.xls" className="input mt-1 file:mr-3 file:rounded-lg file:border-0 file:bg-accent/20 file:px-2 file:py-1 file:text-fg" />
        </label>
        <button className="btn-primary" disabled={busy}><Upload size={16} />{busy ? (progress ?? tr("Проверяю…")) : tr("Загрузить и проверить")}</button>
        {msg && <p className={`text-sm ${msg.ok ? "text-ok" : "text-crit"}`}>{msg.text}</p>}
      </form>
    </Card>
  );
}

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = usePoll<Detail>(`/api/projects/${id}`, 3000);
  const [tab, setTab] = useState<"drawings" | "site">("drawings");
  const [del, setDel] = useState(false);
  const router = useRouter();
  if (!data) return <><Offline message={error} /><Loading /></>;
  const p = data.project;
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <nav className="flex items-center gap-2 text-sm text-muted">
        <Link href="/projects" className="hover:text-fg">{tr("Проекты")}</Link><ChevronRight size={14} /><span className="text-fg">{p.name}</span>
      </nav>
      <section className="card flex flex-wrap items-center gap-5 p-5">
        <Thumb seed={p.id} className="h-20 w-28" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{p.name}</h1>
            <Badge tone={STATUS[p.status].tone}>{tr(STATUS[p.status].label)}</Badge>
            {p.is_demo && <Badge tone="muted">{tr("демо-данные")}</Badge>}
            {p.illustrative && <DemoExample />}
          </div>
          <div className="mt-1 text-sm text-muted">{p.city || "—"} {tr("· Стадия")} {p.stage} · {tr(PHASE[p.phase])}</div>
          <div className="mt-2"><Chips items={p.sections} max={8} /></div>
        </div>
        <div className="flex items-center gap-2 text-sm"><CalendarClock size={18} className="text-muted" /> {tr("Срок:")} {fmtDate(p.deadline)}
          {p.days_left !== null && p.days_left >= 0 && <span className="text-muted">{tr("(через")} {p.days_left} {tr("дн.)")}</span>}</div>
        <div className="flex items-center gap-3">
          <Ring value={p.compliance} size={72} label={fmtPct(p.compliance)} sub={tr(tr("Соответствие"))} />
          <div className="text-sm"><div className="font-semibold">{p.elements_ok} / {p.elements_total}</div><div className="text-xs text-muted">{tr("элементов без ошибок")}</div>
            <div className="mt-1 font-semibold text-crit">{p.critical} {tr("критичных")}</div></div>
        </div>
        {p.can_delete && (
          <button onClick={() => setDel(true)} title={tr("Удалить проект")} aria-label={tr("Удалить проект")}
            className="rounded-lg border border-line p-2 text-muted transition hover:border-crit/50 hover:text-crit"><Trash2 size={16} /></button>
        )}
      </section>
      {p.illustrative && (
        <p className="flex items-start gap-2 rounded-xl border border-dashed border-warn/40 bg-warn/5 px-4 py-2.5 text-xs text-muted">
          <DemoExample className="mt-px" />
          {tr("Чертежи настоящие, а расхождения, версии и история добавлены для демонстрации работы системы — это не результат проверки реального проекта.")}
        </p>
      )}
      {del && <DeleteProjectDialog project={p} onClose={() => setDel(false)} onDeleted={() => router.push("/projects")} />}
      <div className="flex gap-1 border-b border-line text-sm">
        {([["drawings", tr("Чертежи")], ["site", tr("Участок на карте")]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-3 pb-2.5 ${tab === k ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}>{l}</button>
        ))}
      </div>
      {tab === "site" ? <SiteMap projectId={p.id} compact /> : (
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <section className="card">
          <header className="px-5 pt-4 pb-2"><h2 className="text-[15px] font-semibold">{tr("Чертежи ·")} {data.drawings.length}</h2></header>
          <DrawingsTable rows={data.drawings} showProject={false} />
        </section>
        <div className="space-y-5">
          <UploadCard project={p} calc={data.calc} onDone={reload} />
          <Card title={tr(tr("История"))}>
            <div className="space-y-2.5">
              {data.activity.map((a) => (
                <div key={a.id} className="flex items-start gap-3 text-sm">
                  <Avatar initials={a.initials} size={28} />
                  <div className="min-w-0 flex-1"><div>{trServer(a.action)}</div><div className="truncate text-xs text-muted">{a.target} · {a.actor}</div></div>
                  <span className="shrink-0 text-xs text-muted">{fmtTime(a.created_at)}</span>
                </div>
              ))}
              {!data.activity.length && <p className="text-sm text-muted">{tr("Пока пусто")}</p>}
            </div>
          </Card>
        </div>
      </div>
      )}
    </div>
  );
}
