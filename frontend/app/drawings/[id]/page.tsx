"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, CircleCheck, Clock, ExternalLink, FileText } from "lucide-react";
import { fmtPct, fmtTime, LEVEL, RESULT, usePoll, type Geometry, type IssueRow, type Result } from "@/lib/api";
import { PlanViewer } from "@/components/PlanViewer";
import { Badge, Empty, Loading, Offline, Ring, Thumb } from "@/components/ui";

interface DrawingDetail {
  drawing: { id: number; name: string; section: string; sheet: string; version: string; updated_at: string };
  project: { id: number; name: string; stage: string };
  check: { id: number; created_at: string; version: string; result: Result; compliance: number; elements_ok: number;
    elements_total: number; issues: number; critical: number; error: string } | null;
  issues: IssueRow[];
  history: { id: number; created_at: string; version: string; issues: number; critical: number; compliance: number; result: Result }[];
  geometry: Geometry;
}

function plural(n: number) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return "расхождение";
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "расхождения";
  return "расхождений";
}

function Hatch({ id }: { id: string }) {
  return (
    <svg width="26" height="26" className="shrink-0">
      <defs><pattern id={id} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="5" stroke="var(--muted)" strokeWidth="1.5" /></pattern></defs>
      <rect x="1" y="1" width="24" height="24" fill={`url(#${id})`} stroke="var(--fg)" strokeOpacity=".7" />
    </svg>
  );
}

/** Эскиз сечения: как на чертеже (штриховка) и контур по расчёту (пунктир), стержни — точками. */
function SectionSketch({ issue }: { issue: IssueRow }) {
  const d = issue.details?.drawing, c = issue.details?.calc;
  const src = d?.b ? d : c?.b ? c : null;
  if (!src) return <p className="py-6 text-center text-xs text-muted">{issue.message}</p>;
  const other = d?.b && c?.b ? c : null;
  const maxDim = Math.max(src.b, src.h, other?.b ?? 0, other?.h ?? 0);
  const S = 150 / maxDim;
  const W = 260, H = 210, cx = W / 2, cy = H / 2 + 6;
  const rect = (b: number, h: number) => ({ x: cx - (b * S) / 2, y: cy - (h * S) / 2, w: b * S, h: h * S });
  const r = rect(src.b, src.h);
  const bars = src.n ?? 0;
  const pts: [number, number][] = [];
  if (bars) {
    const inset = 9;
    const x0 = r.x + inset, x1 = r.x + r.w - inset, y0 = r.y + inset, y1 = r.y + r.h - inset;
    const perim = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][];
    for (let k = 0; k < bars; k++) {
      const t = (k / bars) * 4;
      const side = Math.floor(t), f = t - side;
      const [ax, ay] = perim[side], [bx, by] = perim[(side + 1) % 4];
      pts.push([ax + (bx - ax) * f, ay + (by - ay) * f]);
    }
  }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      <defs><pattern id="sk-h" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="7" stroke="var(--muted)" strokeWidth="1.3" /></pattern></defs>
      <line x1="0" y1={cy} x2={r.x} y2={cy} stroke="var(--fg)" strokeOpacity=".5" />
      <line x1={r.x + r.w} y1={cy} x2={W} y2={cy} stroke="var(--fg)" strokeOpacity=".5" />
      <rect {...r} width={r.w} height={r.h} fill="url(#sk-h)" stroke="var(--fg)" strokeWidth="1.5" />
      {other && (() => { const o = rect(other.b, other.h); return <rect x={o.x} y={o.y} width={o.w} height={o.h} fill="none" stroke="#3b82f6" strokeDasharray="5 4" strokeWidth="1.5" />; })()}
      {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={Math.max(2.5, (src.d ?? 16) * S * 0.5)} fill="var(--fg)" />)}
      <line x1={r.x} y1={r.y - 14} x2={r.x + r.w} y2={r.y - 14} stroke="var(--fg)" strokeOpacity=".7" />
      <text x={cx} y={r.y - 19} textAnchor="middle" fontSize="11" fill="var(--fg)">{src.b}</text>
      <line x1={r.x + r.w + 14} y1={r.y} x2={r.x + r.w + 14} y2={r.y + r.h} stroke="var(--fg)" strokeOpacity=".7" />
      <text x={r.x + r.w + 19} y={cy} fontSize="11" fill="var(--fg)" transform={`rotate(-90 ${r.x + r.w + 19} ${cy})`} textAnchor="middle">{src.h}</text>
      {other && <text x={6} y={H - 8} fontSize="10" fill="#60a5fa">пунктир — по расчёту {other.b}×{other.h}{other.n ? `, ${other.n}Ø${other.d}` : ""}</text>}
    </svg>
  );
}

export default function DrawingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const search = useSearchParams();
  const checkId = search.get("check");
  const { data, error } = usePoll<DrawingDetail>(`/api/drawings/${id}${checkId ? `?check=${checkId}` : ""}`, 3000);
  const [tab, setTab] = useState<"all" | "remarks" | "history">("all");
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    if (!data) return;
    if (!data.issues.some((i) => i.number === selected)) setSelected(data.issues[0]?.number ?? null);
  }, [data, selected]);

  if (!data) return <><Offline message={error} /><Loading /></>;
  const { drawing, project, check, issues } = data;
  const remarks = issues.filter((i) => i.level !== "critical");
  const list = tab === "remarks" ? remarks : issues;
  const sel = issues.find((i) => i.number === selected) ?? null;

  return (
    <div className="space-y-4">
      <Offline message={error} />
      <nav className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <button onClick={() => router.back()} className="mr-1 hover:text-fg" aria-label="Назад"><ChevronLeft size={18} /></button>
        <Link href="/projects" className="hover:text-fg">Проекты</Link><ChevronRight size={14} />
        <Link href={`/projects/${project.id}`} className="hover:text-fg">{project.name}</Link><ChevronRight size={14} />
        <span>{drawing.section}</span><ChevronRight size={14} />
        <span className="font-semibold text-fg">{drawing.name}</span>
      </nav>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="card flex flex-wrap items-center gap-4 p-4">
          <Thumb seed={project.id} className="h-16 w-20" />
          <div className="min-w-0 flex-1">
            <h1 className="whitespace-nowrap text-xl font-semibold">{project.name}</h1>
            <div className="mt-1 text-sm text-muted">Раздел: {drawing.section} · {drawing.sheet} · {project.stage}</div>
          </div>
          <label className="card flex items-center gap-2 px-3 py-2">
            <span className="text-xs text-muted">Версия</span>
            <select className="bg-transparent text-lg font-semibold outline-none" value={check?.id ?? ""}
              onChange={(e) => {
                const first = data.history[0]?.id;
                router.replace(Number(e.target.value) === first ? `/drawings/${id}` : `/drawings/${id}?check=${e.target.value}`);
              }}>
              {data.history.map((h, i) => (
                <option key={h.id} value={h.id} className="bg-bg text-sm">{h.version}{i === 0 ? "" : ` · ${fmtTime(h.created_at)}`}</option>
              ))}
            </select>
          </label>
          <div className="card flex items-center gap-3 px-3 py-2">
            <Clock size={18} className="text-muted" />
            <div><div className="text-xs text-muted">Обновлено</div><div className="text-sm">{fmtTime(drawing.updated_at)}</div></div>
          </div>
        </section>
        <section className={`card flex items-center gap-4 p-4 ${check?.critical ? "card-glow" : ""}`}>
          {check?.error ? <AlertTriangle className="text-warn" size={30} /> : <CircleCheck className={issues.length ? "text-accent2" : "text-ok"} size={30} />}
          <div className="flex-1">
            <div className="font-semibold">{!check ? "Проверки ещё не было" : check.error ? "Ошибка проверки" : "Проверка завершена"}</div>
            <div className="text-sm text-muted">
              {check?.error ? check.error : check ? (issues.length
                ? <>Обнаружено <span className="rounded bg-accent px-1.5 text-white">{issues.length}</span> {plural(issues.length)}</>
                : "Расхождений с расчётом нет") : "Сохраните чертёж в папку проекта"}
            </div>
          </div>
          <Ring value={check?.compliance ?? 0} size={72} label={fmtPct(check?.compliance)} sub="Соответствие" />
        </section>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_290px_290px] 2xl:grid-cols-[minmax(0,1fr)_330px_320px]">
        <section className="card flex min-h-[560px] flex-col p-3">
          <div className="mb-3 flex items-center gap-2">
            <div className="flex flex-1 items-center gap-2 rounded-xl border border-line bg-panel2 px-3 py-2 text-sm">
              <FileText size={16} className="text-muted" /> {drawing.name}
            </div>
            <span className="rounded-xl border border-line bg-panel2 px-3 py-2 text-sm">{check?.version ?? drawing.version}</span>
          </div>
          <div className="flex-1"><PlanViewer geometry={data.geometry} issues={issues} selected={selected} onSelect={setSelected} /></div>
        </section>

        <section className="card flex max-h-[680px] flex-col">
          <div className="flex gap-4 border-b border-line px-4 pt-3 text-sm">
            {([["all", "Расхождения", issues.length], ["remarks", "Замечания", remarks.length], ["history", "История", null]] as const).map(([k, l, n]) => (
              <button key={k} onClick={() => setTab(k)}
                className={`-mb-px flex items-center gap-1.5 border-b-2 pb-2.5 ${tab === k ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}>
                {l}{n !== null && <span className={`rounded-full px-1.5 text-xs ${tab === k ? "bg-accent text-white" : "bg-line"}`}>{n}</span>}
              </button>
            ))}
          </div>
          <div className="flex-1 space-y-2 overflow-auto p-3">
            {tab === "history" ? data.history.map((h) => (
              <Link key={h.id} href={`/drawings/${id}?check=${h.id}`}
                className={`block rounded-xl border px-3 py-2.5 text-sm transition hover:border-accent/50 ${h.id === check?.id ? "border-accent/50 bg-accent/10" : "border-line bg-panel2"}`}>
                <div className="flex items-center justify-between"><span className="font-medium">{h.version}</span><Badge tone={RESULT[h.result].tone}>{RESULT[h.result].label}</Badge></div>
                <div className="mt-1 text-xs text-muted">{fmtTime(h.created_at)} · расхождений {h.issues} · {fmtPct(h.compliance)}</div>
              </Link>
            )) : list.map((i) => (
              <button key={i.number} onClick={() => setSelected(i.number)}
                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${i.number === selected
                  ? (i.level === "critical" ? "border-crit/50 bg-crit/10" : "border-accent/50 bg-accent/10") : "border-line bg-panel2 hover:border-line-strong"}`}>
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ring-4 ${i.level === "critical" ? "bg-crit ring-crit/20" : "bg-accent ring-accent/20"}`} />
                <span className="w-4 shrink-0 text-sm font-semibold">{i.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium leading-tight">{i.title}</span>
                  <span className="mt-0.5 block text-[11px] text-muted">{i.element} · {i.location || "нет на чертеже"} · {i.sheet}</span>
                </span>
                <Badge tone={LEVEL[i.level].tone}>{LEVEL[i.level].label}</Badge>
              </button>
            ))}
            {tab !== "history" && !list.length && <Empty>{check ? "Расхождений нет — чертёж соответствует расчёту" : "Нет данных"}</Empty>}
          </div>
        </section>

        <section className="card flex flex-col p-4">
          {sel ? (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">Расхождение №{sel.number}</h2>
                <Link href={`/projects/${project.id}`} className="text-muted hover:text-fg" title="К проекту"><ExternalLink size={16} /></Link>
              </div>
              <div className="mt-2"><Badge tone={LEVEL[sel.level].tone}>{LEVEL[sel.level].label}</Badge></div>
              <dl className="mt-4 space-y-2.5 text-sm">
                {[["Тип", sel.title], ["Элемент", sel.element], ["Местоположение", sel.location || "нет на чертеже"],
                  ["Раздел", drawing.section], ["Ссылка", sel.sheet]].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="text-right">{v}</dd></div>
                ))}
              </dl>
              <div className="mt-4 rounded-xl border border-line bg-panel2 p-3">
                <div className="mb-2 text-sm font-medium">Сравнение</div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg border border-line p-2"><div className="text-muted">На чертеже</div>
                    <div className="mt-2 flex items-center gap-2 text-sm"><Hatch id="h1" />{sel.drawing_value}</div></div>
                  <div className="rounded-lg border border-line p-2"><div className="text-muted">В расчёте</div>
                    <div className="mt-2 flex items-center gap-2 text-sm"><Hatch id="h2" />{sel.calc_value}</div></div>
                </div>
              </div>
              <div className="mt-3 rounded-xl border border-accent/30 bg-accent/10 p-3 text-sm">
                <div className="text-xs text-muted">Что исправить</div>
                <div className="mt-1">{sel.fix}</div>
              </div>
              <div className="mt-3 flex-1 rounded-xl border border-line bg-panel2 p-3">
                <div className="mb-1 text-sm font-medium">Фрагмент</div>
                <SectionSketch issue={sel} />
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm text-muted">
              <CircleCheck size={36} className="text-ok" />
              {check ? "Все элементы чертежа совпадают с расчётом" : "Ожидает первой проверки"}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
