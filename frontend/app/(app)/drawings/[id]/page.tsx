"use client";
import { tr, trServer } from "@/lib/i18n";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, CircleCheck, Clock, ExternalLink, FileText } from "lucide-react";
import { apiFetch, ISSUE_STATUS, fmtPct, fmtTime, LEVEL, RESULT, usePoll, withToken, type Geometry, type IssueRow, type Result } from "@/lib/api";
import { PlanViewer } from "@/components/PlanViewer";
import { IssueWorkflow } from "@/components/IssueWorkflow";
import { AiPanel } from "@/components/AiPanel";
import { Ai3DView } from "@/components/Ai3DView";
import dynamic from "next/dynamic";

const PdfPages = dynamic(() => import("@/components/PdfPages"), { ssr: false });
const Viewer3D = dynamic(() => import("@/components/Viewer3D").then((m) => m.Viewer3D), { ssr: false });
import { Badge, Empty, Loading, Offline, Ring, Thumb, DemoExample } from "@/components/ui";

interface DrawingDetail {
  drawing: { id: number; name: string; section: string; sheet: string; version: string; updated_at: string };
  project: { id: number; name: string; stage: string; illustrative?: boolean };
  check: { id: number; created_at: string; version: string; result: Result; compliance: number | null; elements_ok: number;
    elements_total: number; issues: number; critical: number; error: string; note?: string } | null;
  issues: IssueRow[];
  history: { id: number; created_at: string; version: string; issues: number; critical: number; compliance: number | null; result: Result }[];
  geometry_version: string; has_geometry: boolean; kind: "dxf" | "pdf"; file_url: string;
  /** листы-чертежи векторного PDF (номер страницы и название) */
  sheets?: { page: number; title: string; truncated?: boolean }[];
  /** ИИ-анализ PDF: есть ли извлечённые данные и 3D-сцена (версия меняется после каждого шага) */
  ai?: { extracted: boolean; scene: boolean; available?: boolean; version: string };
  meta: { space?: string; units?: number; truncated?: boolean; source?: string };
}

/** Геометрия грузится отдельно (может весить мегабайты) и только когда меняется версия чертежа;
 *  у PDF — по одному листу. Версия в адресе — чтобы браузер не показал старый кэш. */
function useGeometry(id: string, version: string | undefined, enabled: boolean, sheet: number | null) {
  const [geo, setGeo] = useState<Geometry | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !version) return;
    let alive = true;
    setGeo(null);
    const q = new URLSearchParams({ v: version });
    if (sheet !== null) q.set("sheet", String(sheet));
    apiFetch(`/api/drawings/${id}/geometry?${q}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((g) => { if (alive) { setGeo(g); setErr(null); } })
      .catch((e) => { if (alive) setErr(String(e.message || e)); });
    return () => { alive = false; };
  }, [id, version, enabled, sheet]);
  return { geo, err };
}

/** С чем сравнивали: расчёт, построение, СПДС… (у демо-примеров — «Требуется»). */
function basisLabel(i: IssueRow) {
  if (i.details?.basis) return tr(i.details.basis);
  return i.details?.illustrative ? tr("Требуется") : tr("В расчёте");
}

function plural(n: number) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return tr("расхождение");
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return tr("расхождения");
  return tr("расхождений");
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
      {other && <text x={6} y={H - 8} fontSize="10" fill="#60a5fa">{tr("пунктир — по расчёту")} {other.b}×{other.h}{other.n ? `, ${other.n}Ø${other.d}` : ""}</text>}
    </svg>
  );
}

function PdfView({ data, reload }: { data: DrawingDetail; reload: () => void }) {
  const router = useRouter();
  const src = withToken(data.file_url);
  return (
    <div className="space-y-4">
      <nav className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <button onClick={() => router.back()} className="mr-1 hover:text-fg" aria-label={tr(tr("Назад"))}><ChevronLeft size={18} /></button>
        <Link href="/projects" className="hover:text-fg">{tr("Проекты")}</Link><ChevronRight size={14} />
        <Link href={`/projects/${data.project.id}`} className="hover:text-fg">{data.project.name}</Link><ChevronRight size={14} />
        <span className="font-semibold text-fg">{data.drawing.name}</span>
      </nav>
      <section className="card flex items-center gap-3 p-4">
        <FileText size={22} className="text-accent2" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold">{data.drawing.name}</h1>
          <div className="text-sm text-muted">{data.check?.note ? trServer(data.check.note)
            : tr("PDF ещё не прочитан: план и проверка появятся после обработки файла.")}</div>
        </div>
        <a href={src} target="_blank" rel="noreferrer" className="btn"><ExternalLink size={15} /> {tr("Открыть отдельно")}</a>
      </section>
      <AiPanel drawingId={data.drawing.id} version={data.ai?.version ?? "0"} onChanged={reload} />
      <section className="card overflow-hidden p-0">
        <PdfPages url={data.file_url} />
      </section>
    </div>
  );
}

export default function DrawingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const search = useSearchParams();
  const checkId = search.get("check");
  const { data, error, reload } = usePoll<DrawingDetail>(`/api/drawings/${id}${checkId ? `?check=${checkId}` : ""}`, 3000);
  const wantIssue = Number(search.get("issue")) || null;
  const [tab, setTab] = useState<"all" | "remarks" | "history">("all");
  const [view, setView] = useState<"2d" | "3d" | "pdf">("2d");
  const [selected, setSelectedRaw] = useState<number | null>(null);
  const [focus, setFocus] = useState(false); // выбор человеком — план приближается к расхождению
  const setSelected = (n: number | null) => setSelectedRaw(n);
  const pick = (n: number) => { setFocus(true); setSelectedRaw(n); };
  const [sheetIdx, setSheetIdx] = useState(0);
  const sheets = data?.sheets ?? [];
  const isPdf = data?.kind === "pdf";
  const { geo, err: geoErr } = useGeometry(id, data?.geometry_version, Boolean(data?.has_geometry), isPdf ? sheetIdx : null);

  // расхождение на другом листе PDF — переключаемся на его лист
  useEffect(() => {
    const it = data?.issues.find((i) => i.number === selected);
    const page = it?.details?.sheet;
    if (!page || !sheets.length) return;
    const k = sheets.findIndex((sh) => sh.page === page);
    if (k >= 0 && k !== sheetIdx) setSheetIdx(k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, data?.geometry_version]);

  useEffect(() => {
    if (!data) return;
    if (wantIssue && selected === null && data.issues.some((i) => i.number === wantIssue)) { setFocus(true); setSelected(wantIssue); return; }
    if (!data.issues.some((i) => i.number === selected)) setSelected(data.issues[0]?.number ?? null);
  }, [data, selected]);

  if (!data) return <><Offline message={error} /><Loading /></>;
  if (data.kind === "pdf" && !data.has_geometry) return <PdfView data={data} reload={reload} />;
  const { drawing, project, check, issues } = data;
  const page = sheets[sheetIdx]?.page;
  // чертёж прочитан и проверен сам по себе (размеры, марки, оси); заметка лишь объясняет, почему нет сверки с расчётом
  const note = check?.note ?? "";
  const noCalc = note.startsWith("Чертёж открыт без сверки");
  const drawingChecked = Boolean(check && !check.error && (!note || noCalc || note.startsWith("Чертёж раздела")
    || note.startsWith("На чертеже не найдено подписей")));
  const onSheet = isPdf ? issues.filter((i) => i.details?.sheet === page) : issues;
  const remarks = issues.filter((i) => i.level !== "critical");
  const list = tab === "remarks" ? remarks : issues;
  const sel = issues.find((i) => i.number === selected) ?? null;

  return (
    <div className="space-y-4">
      <Offline message={error} />
      <nav className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <button onClick={() => router.back()} className="mr-1 hover:text-fg" aria-label={tr(tr("Назад"))}><ChevronLeft size={18} /></button>
        <Link href="/projects" className="hover:text-fg">{tr("Проекты")}</Link><ChevronRight size={14} />
        <Link href={`/projects/${project.id}`} className="hover:text-fg">{project.name}</Link><ChevronRight size={14} />
        <span>{drawing.section}</span><ChevronRight size={14} />
        <span className="font-semibold text-fg">{drawing.name}</span>
      </nav>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="card flex flex-wrap items-center gap-4 p-4">
          <Thumb seed={project.id} className="h-16 w-20" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-xl font-bold" title={project.name}>{project.name}</h1>
              {project.illustrative && <DemoExample />}
            </div>
            <div className="mt-1 text-sm text-muted">{tr("Раздел:")} {drawing.section} · {drawing.sheet} · {tr(project.stage)}</div>
          </div>
          <label className="card flex items-center gap-2 px-3 py-2">
            <span className="text-xs text-muted">{tr("Версия")}</span>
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
            <div><div className="text-xs text-muted">{tr("Обновлено")}</div><div className="text-sm">{fmtTime(drawing.updated_at)}</div></div>
          </div>
        </section>
        <section className={`card flex items-center gap-4 p-4 ${check?.critical ? "card-glow" : ""}`}>
          {check?.error || (note && !drawingChecked) ? <AlertTriangle className="text-warn" size={30} /> : <CircleCheck className={issues.length ? "text-accent2" : "text-ok"} size={30} />}
          <div className="flex-1">
            <div className="font-bold">{!check ? tr("Проверки ещё не было") : check.error ? tr("Ошибка чтения файла") : note && !issues.length && !drawingChecked ? tr("Чертёж открыт без сверки") : tr("Проверка завершена")}</div>
            <div className="text-sm text-muted">
              {check?.error ? trServer(check.error) : note && !issues.length && !drawingChecked ? trServer(note)
                : drawingChecked && !issues.length ? <><span className="rounded bg-ok/15 px-1.5 py-0.5 font-semibold text-ok">{tr("Ошибки не найдены")}</span>
                  {" "}{tr("· размеры, марки и оси проверены")}</> : check ? (issues.length
                ? <>{tr("Обнаружено")} <span className="rounded bg-accent px-1.5 font-bold text-white">{issues.length}</span> {plural(issues.length)}</>
                : tr("Расхождений с расчётом нет")) : tr("Сохраните чертёж в папку проекта")}
            </div>
            {note && (issues.length > 0 || drawingChecked) && <div className="mt-0.5 text-xs text-muted">{noCalc
              ? tr("Сверка с расчётом не выполнена: нет файла расчёта (calc.csv / calc.xlsx). Для PDF расчёт можно извлечь через ИИ.")
              : trServer(note)}</div>}
          </div>
          <Ring value={check?.compliance ?? 0} size={72} label={fmtPct(check?.compliance)} sub={tr(tr("Соответствие"))} />
        </section>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_290px_290px] 2xl:grid-cols-[minmax(0,1fr)_330px_320px]">
        <section className="card flex min-h-[560px] flex-col p-3">
          <div className="mb-3 flex items-center gap-2">
            {isPdf && sheets.length > 0 ? (
              <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-panel2 px-3 py-1.5 text-sm">
                <FileText size={16} className="shrink-0 text-muted" />
                <select className="min-w-0 flex-1 truncate bg-transparent py-0.5 outline-none" value={sheetIdx}
                  onChange={(e) => { setSheetIdx(Number(e.target.value)); setView("2d"); }} aria-label={tr("Лист")}>
                  {sheets.map((sh, k) => {
                    const n = issues.filter((i) => i.details?.sheet === sh.page).length;
                    return <option key={sh.page} value={k} className="bg-bg">
                      {tr("Стр.")} {sh.page}{sh.title ? ` · ${sh.title}` : ""}{n ? ` · ${n} ⚠` : ""}</option>;
                  })}
                </select>
              </label>
            ) : (
              <div className="flex flex-1 items-center gap-2 rounded-xl border border-line bg-panel2 px-3 py-2 text-sm">
                <FileText size={16} className="text-muted" /> {drawing.name}
              </div>
            )}
            <div className="flex rounded-xl border border-line bg-panel2 p-1 text-sm">
              {(isPdf ? (["2d", "3d", "pdf"] as const) : (["2d", "3d"] as const)).map((v) => (
                <button key={v} onClick={() => setView(v)} title={v === "pdf" ? tr("Исходный PDF") : v === "3d" && isPdf ? tr("3D-модель, построенная ИИ") : undefined}
                  className={`rounded-lg px-3 py-1 ${view === v ? "bg-accent/25 text-fg" : "text-muted hover:text-fg"}`}>{v === "pdf" ? "PDF" : v.toUpperCase()}</button>
              ))}
            </div>
            <span className="rounded-xl border border-line bg-panel2 px-3 py-2 text-sm">{check?.version ?? drawing.version}</span>
          </div>
          <div className="flex-1">
            {!data.has_geometry ? (
              <div className="flex h-full min-h-[460px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong px-6 text-center text-sm text-muted">
                <AlertTriangle size={26} className="text-warn" />
                <div className="font-semibold text-fg">{check?.error ? tr("Чертёж не удалось прочитать") : tr("Чертёж ещё не прочитан")}</div>
                <div className="max-w-md">{check?.error || tr("Проверка запустится автоматически после сохранения файла.")}</div>
              </div>
            ) : view === "pdf" ? <div className="h-full min-h-[460px] overflow-hidden rounded-xl border border-line"><PdfPages url={data.file_url} /></div>
              : view === "3d" ? (
                <Ai3DView drawingId={drawing.id} isPdf={isPdf} ai={data.ai} onBuilt={reload}
                  fallback={!isPdf && !geo ? <Loading label={tr("Загружаю чертёж…")} /> : isPdf || !geo
                    ? <div className="flex h-full min-h-[460px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong px-6 text-center text-sm text-muted">
                        <div className="font-semibold text-fg">{tr("3D для PDF строит ИИ")}</div>
                        <div className="max-w-md">{tr("Модель появится здесь, когда ИИ прочитает PDF и построит её.")}</div>
                      </div>
                    : <Viewer3D geometry={geo} issues={issues} selected={selected} onSelect={pick} />} />)
              : !geo ? <Loading label={geoErr ? tr("Не удалось загрузить чертёж: {e}", { e: geoErr }) : tr("Загружаю чертёж…")} />
              : <PlanViewer geometry={geo} issues={onSheet} selected={selected} onSelect={pick} focus={focus} />}
          </div>
        </section>

        <section className="card flex max-h-[680px] flex-col">
          <div className="flex gap-4 border-b border-line px-4 pt-3 text-sm">
            {([["all", tr("Расхождения"), issues.length], ["remarks", tr("Замечания"), remarks.length], ["history", tr("История"), null]] as const).map(([k, l, n]) => (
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
                <div className="flex items-center justify-between"><span className="font-medium">{h.version}</span><Badge tone={RESULT[h.result].tone}>{tr(RESULT[h.result].label)}</Badge></div>
                <div className="mt-1 text-xs text-muted">{fmtTime(h.created_at)} {tr("· расхождений")} {h.issues} · {fmtPct(h.compliance)}</div>
              </Link>
            )) : list.map((i) => (
              <button key={i.number} onClick={() => pick(i.number)}
                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${i.number === selected
                  ? (i.level === "critical" ? "border-crit/50 bg-crit/10" : "border-accent/50 bg-accent/10") : "border-line bg-panel2 hover:border-line-strong"}`}>
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ring-4 ${i.level === "critical" ? "bg-crit ring-crit/20" : "bg-accent ring-accent/20"}`} />
                <span className="w-4 shrink-0 text-sm font-semibold">{i.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-start gap-1.5"><span className="block text-[13px] font-semibold leading-tight">{trServer(i.title)}</span>
                    {i.details?.illustrative && <DemoExample className="mt-px" />}</span>
                  <span className="mt-0.5 block text-[11px] text-muted">{i.element} · {trServer(i.location) || tr("нет на чертеже")} · {i.sheet}</span>
                  {i.status && i.status !== "open" && <span className="mt-0.5 block text-[11px] font-semibold text-accent2">{tr(ISSUE_STATUS[i.status].label)}{i.assignee && ` · ${i.assignee.name}`}</span>}
                  {i.status === "open" && i.assignee && <span className="mt-0.5 block text-[11px] text-muted">→ {i.assignee.name}</span>}
                </span>
                <Badge tone={LEVEL[i.level].tone}>{tr(LEVEL[i.level].label)}</Badge>
              </button>
            ))}
            {tab !== "history" && !list.length && <Empty>{check?.error ? tr("Файл не прочитан") : drawingChecked && note ? tr("Ошибок в чертеже не найдено") : note ? tr("Сверка не выполнялась") : check ? tr("Расхождений нет — чертёж соответствует расчёту") : tr("Нет данных")}</Empty>}
          </div>
        </section>

        <section className="card flex flex-col p-4">
          {sel ? (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">{tr("Расхождение №")}{sel.number}</h2>
                <Link href={`/projects/${project.id}`} className="text-muted hover:text-fg" title={tr("К проекту")}><ExternalLink size={16} /></Link>
              </div>
              <div className="mt-2 flex items-center gap-2"><Badge tone={LEVEL[sel.level].tone}>{tr(LEVEL[sel.level].label)}</Badge>
                {sel.details?.illustrative && <DemoExample />}</div>
              <dl className="mt-4 space-y-2.5 text-sm">
                {[[tr("Тип"), trServer(sel.title)], [tr("Элемент"), sel.element], [tr("Местоположение"), trServer(sel.location) || tr("нет на чертеже")],
                  [tr("Раздел"), drawing.section], [tr("Ссылка"), sel.sheet]].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="text-right">{v}</dd></div>
                ))}
              </dl>
              <div className="mt-4 rounded-xl border border-line bg-panel2 p-3">
                <div className="mb-2 text-sm font-medium">{tr("Сравнение")}</div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg border border-line p-2"><div className="text-muted">{tr("На чертеже")}</div>
                    <div className="mt-2 flex items-center gap-2 text-sm"><Hatch id="h1" />{sel.drawing_value}</div></div>
                  <div className="rounded-lg border border-line p-2"><div className="text-muted">{basisLabel(sel)}</div>
                    <div className="mt-2 flex items-center gap-2 text-sm"><Hatch id="h2" />{sel.calc_value}</div></div>
                </div>
              </div>
              {sel.message && (
                <div className="mt-3 rounded-xl border border-line bg-panel2 p-3 text-sm">
                  <div className="text-xs text-muted">{tr("Почему это ошибка")}</div>
                  <div className="mt-1">{trServer(sel.message)}</div>
                </div>
              )}
              <div className="mt-3 rounded-xl border border-accent/30 bg-accent/10 p-3 text-sm">
                <div className="text-xs text-muted">{tr("Что исправить")}</div>
                <div className="mt-1 font-semibold">{trServer(sel.fix)}</div>
              </div>
              {!checkId && <IssueWorkflow issue={sel} onChanged={reload} />}
              {Boolean(sel.details?.drawing?.b || sel.details?.calc?.b) && (
                <div className="mt-3 flex-1 rounded-xl border border-line bg-panel2 p-3">
                  <div className="mb-1 text-sm font-medium">{tr("Фрагмент")}</div>
                  <SectionSketch issue={sel} />
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm text-muted">
              {check?.error || (note && !drawingChecked) ? <AlertTriangle size={36} className="text-warn" /> : <CircleCheck size={36} className="text-ok" />}
              <span className="max-w-[240px]">{check?.error || (drawingChecked && note ? tr("Проверки чертежа (размеры, марки, оси) ошибок не нашли") : trServer(note))
                || (check ? tr("Все элементы чертежа совпадают с расчётом") : tr("Ожидает первой проверки"))}</span>
              {noCalc && <span className="max-w-[240px] text-xs">{tr("Для сверки с расчётом положите в папку проекта calc.csv / calc.xlsx и подпишите элементы на чертеже как «К-3 400x400 4Ø20».")}</span>}
            </div>
          )}
        </section>
      </div>
      {isPdf && <AiPanel drawingId={drawing.id} version={data.ai?.version ?? "0"} onChanged={reload} onShow3D={() => setView("3d")} />}
    </div>
  );
}
