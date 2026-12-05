"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Check, CircleCheck, ExternalLink, FileText, Folder } from "lucide-react";
import { fmtNum, fmtPct, fmtTime, RESULT, usePoll, type DrawingRow, type ProjectRow, type SeriesPoint } from "@/lib/api";
import { BarChart } from "@/components/charts";
import { BuildingArt } from "@/components/BuildingArt";
import { RoleSwitch } from "@/components/RoleSwitch";
import { Badge, Card, Donut, Kpi, Loading, MoreLink, Offline, Ring } from "@/components/ui";

interface Engineer {
  greeting: string; first_name: string; organization: string;
  kpi: { active_projects: number; checked_drawings: number; issues: number; compliance: number };
  current_project: (ProjectRow & { steps: { drawings: boolean; calcs: boolean; check: boolean; approval: boolean } }) | null;
  status: { ok: number; warn: number; critical: number };
  recent_checks: DrawingRow[];
  issues_series: SeriesPoint[];
}

const STEPS = [["drawings", tr("Чертежи")], ["calcs", tr("Расчёты")], ["check", tr("Проверка")], ["approval", tr("Согласование")]] as const;

function Stepper({ steps }: { steps: Record<string, boolean> }) {
  const current = STEPS.findIndex(([k]) => !steps[k]);
  return (
    <div className="flex items-start">
      {STEPS.map(([k, label], i) => {
        const done = steps[k];
        const active = i === current;
        return (
          <div key={k} className="flex flex-1 flex-col items-start">
            <div className="flex w-full items-center">
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${done ? "border-accent bg-accent text-white"
                : active ? "border-fg bg-fg/90 shadow-[0_0_14px_rgba(59,130,246,.55)]" : "border-line-strong"}`}>
                {done && <Check size={12} strokeWidth={3} />}
              </span>
              {i < STEPS.length - 1 && <span className={`h-0.5 flex-1 ${done ? "bg-accent" : "bg-line-strong"}`} />}
            </div>
            <span className="mt-2 -ml-2 text-xs text-muted">{tr(label)}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function EngineerDashboard() {
  const router = useRouter();
  const { data, error } = usePoll<Engineer>("/api/engineer", 3000);
  if (!data) return <><Offline message={error} /><Loading /></>;
  const { kpi, status, current_project: cp } = data;
  const total = status.ok + status.warn + status.critical;
  const pct = (v: number) => (total ? Math.round((100 * v) / total) : 0);
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{data.greeting}, {data.first_name}</h1>
          {data.organization && <div className="mt-1 text-sm text-muted">{data.organization}</div>}
        </div>
        <RoleSwitch />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={<Folder size={22} />} value={kpi.active_projects} label={tr(tr("Активных проектов"))} href="/projects" />
        <Kpi icon={<CircleCheck size={22} />} value={fmtNum(kpi.checked_drawings)} label={tr(tr("Проверок чертежей"))} href="/checks" />
        <Kpi icon={<AlertTriangle size={22} />} value={kpi.issues} label={tr(tr("Расхождений"))} tone="crit" href="/checks" />
        <div className="card flex items-center gap-4 p-4">
          <Ring value={kpi.compliance} size={58} stroke={7} />
          <div><div className="text-[26px] font-bold leading-tight">{fmtPct(kpi.compliance, 1)}</div><div className="text-xs text-muted">{tr("Соответствие")}</div></div>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        {cp ? (
          <section className="card relative min-h-[230px] overflow-hidden">
            <BuildingArt className="pointer-events-none absolute right-0 top-0 h-full w-[65%]" />
            <div className="relative max-w-md p-6">
              <div className="text-sm text-muted">{cp.name}</div>
              <h2 className="mt-1 text-3xl font-bold tracking-tight">{tr("Проект")} {cp.sections[0] ?? ""}</h2>
              <div className="mt-2 text-xs text-muted">{tr("Стадия:")} {cp.stage} {tr("• Обновлён:")} {fmtTime(cp.updated_at)}</div>
              <div className="mt-6"><Stepper steps={cp.steps} /></div>
              <div className="mt-6 flex gap-2">
                <Link href={`/projects/${cp.id}`} className="inline-flex items-center gap-2 rounded-xl bg-fg/90 px-4 py-2 text-sm font-semibold text-bg hover:bg-fg">
                  {tr("Открыть проект")} <ArrowRight size={16} />
                </Link>
                <Link href={`/projects/${cp.id}`} className="btn px-2.5" aria-label={tr("Открыть")}><ExternalLink size={16} /></Link>
              </div>
            </div>
          </section>
        ) : <Card title={tr(tr("Текущий проект"))}><p className="text-sm text-muted">{tr("Пока нет активных проектов.")}</p></Card>}

        <Card title={tr(tr("Статус проектов"))} action={<MoreLink href="/projects">{tr("Все проекты")}</MoreLink>}>
          <div className="flex items-center gap-6 py-2">
            <Donut size={150} stroke={16} parts={[
              { value: status.ok, color: "#3b82f6" }, { value: status.warn, color: "#94a3b8" }, { value: status.critical, color: "#ef4444" },
            ]} center={<><span className="text-3xl font-bold">{total}</span><span className="text-xs text-muted">{tr("проектов")}</span></>} />
            <div className="flex-1 space-y-3 text-sm">
              {([[tr("В норме"), status.ok, "#3b82f6"], [tr("Замечания"), status.warn, "#94a3b8"], [tr("Критично"), status.critical, "#ef4444"]] as const).map(([l, v, c]) => (
                <div key={l} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />
                  <span className="flex-1">{l}</span><span className="font-semibold">{v}</span><span className="w-12 text-right text-muted">({pct(v)}%)</span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <section className="card">
          <header className="flex items-center justify-between px-5 pt-4 pb-2">
            <h2 className="text-[15px] font-semibold">{tr("Последние проверки")}</h2><MoreLink href="/checks" />
          </header>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px]">
              <thead><tr><th className="th pl-5">{tr("Чертёж")}</th><th className="th">{tr("Раздел")}</th><th className="th">{tr("Результат")}</th><th className="th">{tr("Обновлён")}</th></tr></thead>
              <tbody>
                {data.recent_checks.map((d) => (
                  <tr key={d.id} onClick={() => router.push(`/drawings/${d.id}`)} className="cursor-pointer hover:bg-panel2/60">
                    <td className="td pl-5"><span className="flex items-center gap-2 font-medium"><FileText size={16} className="text-muted" />{d.name}</span></td>
                    <td className="td text-muted">{d.section}</td>
                    <td className="td"><Badge tone={RESULT[d.result].tone} icon={d.result === "critical" || d.result === "warning"
                      ? <AlertTriangle size={12} /> : d.result === "ok" || d.result === "clean" ? <Check size={12} /> : null}>{tr(RESULT[d.result].label)}</Badge></td>
                    <td className="td text-muted">{fmtTime(d.checked_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <Card title={tr(tr("Динамика расхождений"))} action={<span className="rounded-lg border border-line px-2 py-1 text-xs text-muted">{tr("30 дней")}</span>}>
          <BarChart points={data.issues_series} />
        </Card>
      </div>
    </div>
  );
}
