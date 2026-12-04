"use client";
import Link from "next/link";
import { AlertTriangle, CalendarClock, CircleCheck, Folder } from "lucide-react";
import { fmtClock, fmtDate, fmtNum, usePoll, type ActivityRow, type DrawingRow, type ProjectRow, type SeriesPoint } from "@/lib/api";
import { AreaChart } from "@/components/charts";
import { BuildingArt } from "@/components/BuildingArt";
import { ProjectsFooter, ProjectsTable } from "@/components/ProjectsTable";
import { Avatar, Card, Donut, Empty, Kpi, Loading, MoreLink, Offline, Progress } from "@/components/ui";
import { RoleSwitch } from "@/components/RoleSwitch";

interface Dashboard {
  organization: string;
  kpi: { active_projects: number; checks_done_pct: number; critical_issues: number; deadline_risk: number };
  progress: { ok: number; with_issues: number; needs_check: number; total: number };
  projects: ProjectRow[];
  critical: { id: number; title: string; element: string; location: string; sheet: string; drawing_id: number; drawing: string; project: string }[];
  critical_total: number;
  recent_drawings: DrawingRow[];
  activity: ActivityRow[];
  compliance_series: SeriesPoint[];
  deadlines: { id: number; name: string; deadline: string; days_left: number; status: string }[];
}

export default function GipDashboard() {
  const { data, error } = usePoll<Dashboard>("/api/dashboard", 3000);
  if (!data) return <><Offline message={error} /><Loading /></>;
  const { kpi, progress } = data;
  const pct = progress.total ? Math.round((100 * progress.ok) / progress.total) : 0;
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          <div className="relative overflow-hidden rounded-2xl">
            <BuildingArt className="pointer-events-none absolute right-0 top-0 h-full w-[60%] opacity-90" />
            <div className="relative py-2">
              <div className="text-sm text-muted">{data.organization}</div>
              <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">Здравствуйте, ГИП</h1>
              <p className="mt-1 text-sm text-muted">Актуальный статус проектов и проверок</p>
              <div className="mt-4"><RoleSwitch /></div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi icon={<Folder size={22} />} value={kpi.active_projects} label="Активных проектов" href="/projects" />
            <Kpi icon={<CircleCheck size={22} />} value={`${kpi.checks_done_pct}%`} label="Чертежей проверено"
              extra={<Progress value={kpi.checks_done_pct} className="mt-2" />} />
            <Kpi icon={<AlertTriangle size={22} />} value={kpi.critical_issues} label="Критических расхождений" tone="crit" href="/checks" />
            <Kpi icon={<CalendarClock size={22} />} value={kpi.deadline_risk} label="Проекта с риском по срокам" tone="warn" />
          </div>
          <section className="card">
            <ProjectsTable projects={data.projects} limit={6} footer={<ProjectsFooter />} />
          </section>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
            <Card title="Динамика соответствия"><AreaChart points={data.compliance_series} /></Card>
            <Card title="Ближайшие дедлайны" action={<MoreLink href="/projects" />}>
              <div className="space-y-2">
                {data.deadlines.map((d) => (
                  <Link key={d.id} href={`/projects/${d.id}`}
                    className="flex items-center gap-3 rounded-xl border border-line bg-panel2 px-3 py-2.5 text-sm hover:border-accent/40">
                    <span className={`h-6 w-1 rounded-full ${d.days_left <= 14 ? "bg-crit" : "bg-warn"}`} />
                    <CalendarClock size={15} className="text-muted" />
                    <span className="flex-1 font-medium">{d.name}</span>
                    <span className="text-muted">{fmtDate(d.deadline)}</span>
                  </Link>
                ))}
                {!data.deadlines.length && <Empty>Нет ближайших сроков</Empty>}
              </div>
            </Card>
          </div>
        </div>

        <div className="space-y-5">
          <Card title="Общий прогресс проверок" className="card-glow">
            <div className="flex items-center gap-5 py-2">
              <Donut size={130} stroke={14} parts={[
                { value: progress.ok, color: "#38bdf8" },
                { value: progress.with_issues, color: "#3b82f6" },
                { value: progress.needs_check, color: "#64748b" },
              ]} center={<span className="text-2xl font-semibold">{pct}%</span>} />
              <div className="flex-1 space-y-2 text-sm">
                {[["Соответствует", progress.ok, "#38bdf8"], ["С замечаниями", progress.with_issues, "#3b82f6"],
                  ["Требует проверки", progress.needs_check, "#64748b"]].map(([l, v, c]) => (
                  <div key={l as string} className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: c as string }} />
                    <span className="flex-1 text-muted">{l}</span><span>{fmtNum(v as number)}</span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-line pt-2 text-muted"><span>Всего элементов</span><span className="text-fg">{fmtNum(progress.total)}</span></div>
              </div>
            </div>
          </Card>
          <Card title={<span className="flex items-center gap-2">Критические расхождения <span className="rounded-md bg-crit/15 px-1.5 text-xs text-crit">{data.critical_total}</span></span>}
            action={<MoreLink href="/checks" />}>
            <div className="space-y-1">
              {data.critical.slice(0, 5).map((c) => (
                <Link key={c.id} href={`/drawings/${c.drawing_id}`} className="flex items-center gap-3 rounded-lg px-1 py-2 text-sm hover:bg-panel2">
                  <span className="h-5 w-0.5 rounded bg-crit" />
                  <span className="min-w-0 flex-1 truncate">{c.title} <span className="text-muted">· {c.element}</span></span>
                  <span className="shrink-0 text-xs text-muted">{c.sheet}{c.location && `, ${c.location.replace("Ось ", "оси ")}`}</span>
                </Link>
              ))}
              {!data.critical.length && <Empty>Критичных расхождений нет</Empty>}
            </div>
          </Card>
          <Card title="Последние обновления чертежей" action={<MoreLink href="/drawings" />}>
            <div className="space-y-1">
              {data.recent_drawings.map((d) => (
                <Link key={d.id} href={`/drawings/${d.id}`} className="flex items-center gap-3 rounded-lg px-1 py-2 text-sm hover:bg-panel2">
                  <span className="flex h-8 w-7 items-center justify-center rounded border border-line-strong bg-panel2 text-[8px] font-semibold text-muted">
                    {d.name.split(".").pop()?.toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
                  <span className="hidden truncate text-xs text-muted sm:block">{d.project.name}</span>
                  <span className="w-12 text-right text-xs text-muted">{fmtClock(d.updated_at)}</span>
                </Link>
              ))}
            </div>
          </Card>
          <Card title="Активность команды" action={<MoreLink href="/team" />}>
            <div className="space-y-1">
              {data.activity.map((a) => (
                <div key={a.id} className="flex items-center gap-3 py-1.5 text-sm">
                  <span className="relative"><Avatar initials={a.initials} size={30} />
                    <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-bg bg-ok" /></span>
                  <span className="w-28 shrink-0 truncate font-medium">{a.actor.split(" ").reverse().map((p, i) => (i ? p[0] + "." : p)).join(" ")}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted">{a.action}{a.project && ` (${a.project})`}</span>
                  <span className="text-xs text-muted">{fmtClock(a.created_at)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
