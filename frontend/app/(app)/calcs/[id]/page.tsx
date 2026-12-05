"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronRight, Columns3, Search, Upload, X } from "lucide-react";
import { send, uploadProjectFiles, usePoll } from "@/lib/api";
import { tr } from "@/lib/i18n";
import { Badge, Card, Empty, Loading, Offline } from "@/components/ui";

interface Row {
  row: number; name: string; type: "column" | "beam"; b: number | null; h: number | null; n: number | null; d: number | null;
  a_s: number | null; error: string; issues: { drawing_id: number; drawing: string; number: number; title: string; level: string }[];
}
interface Detail {
  project: { id: number; name: string }; file: string | null; fmt?: string; headers?: string[]; preview?: Record<string, string>[];
  mapping?: Record<string, string>; saved_mapping?: Record<string, string>; missing?: string[]; fields?: string[]; rows?: Row[];
}

const FIELD_LABEL: Record<string, string> = {
  element: "Марка элемента (К-1, Б-2)", b: "Ширина сечения b, мм", h: "Высота сечения h, мм",
  n_bars: "Количество стержней n", d_bar: "Диаметр стержня Ø, мм",
};

function MappingWizard({ data, onClose, onSaved }: { data: Detail; onClose: () => void; onSaved: () => void }) {
  const [map, setMap] = useState<Record<string, string>>({ ...(data.mapping ?? {}) });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setBusy(true); setErr("");
    try { await send(`/api/calcs/${data.project.id}`, "PUT", { mapping: map }); onSaved(); onClose(); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="card max-h-[90vh] w-full max-w-3xl overflow-auto bg-bg p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">{tr("Сопоставление столбцов")}</h3>
          <button onClick={onClose} className="text-muted hover:text-fg" aria-label={tr("Закрыть")}><X size={18} /></button>
        </div>
        <p className="mt-1 text-sm text-muted">{tr("Укажите, в каком столбце вашей выгрузки (ЛИРА-САПР, SCAD, Excel) находится каждое значение. Настройка сохраняется для проекта.")}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {(data.fields ?? []).map((f) => (
            <label key={f} className="block text-xs font-medium text-muted">{tr(FIELD_LABEL[f] ?? f)}
              <select className="input mt-1" value={map[f] ?? ""} onChange={(e) => setMap({ ...map, [f]: e.target.value })}>
                <option value="" className="bg-bg">— {tr("не выбрано")} —</option>
                {(data.headers ?? []).map((h) => <option key={h} value={h} className="bg-bg">{h}</option>)}
              </select>
            </label>
          ))}
        </div>
        {!!data.preview?.length && (
          <div className="mt-4 overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-xs">
              <thead><tr>{data.headers!.map((h) => {
                const used = Object.entries(map).find(([, v]) => v === h)?.[0];
                return <th key={h} className={`th ${used ? "text-accent2" : ""}`}>{h}{used && <div className="normal-case">→ {used}</div>}</th>;
              })}</tr></thead>
              <tbody>{data.preview.map((r, i) => <tr key={i}>{data.headers!.map((h) => <td key={h} className="td py-1.5">{r[h]}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
        {err && <p className="mt-3 text-sm text-crit">{err}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn" onClick={onClose}>{tr("Отмена")}</button>
          <button className="btn-primary" disabled={busy} onClick={save}>{busy ? tr("Сохраняю…") : tr("Сохранить и перепроверить")}</button>
        </div>
      </div>
    </div>
  );
}

export default function CalcPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = usePoll<Detail>(`/api/calcs/${id}`, 6000);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "issues" | "column" | "beam" | "errors">("all");
  const [wizard, setWizard] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [upMsg, setUpMsg] = useState<string | null>(null);

  const rows = useMemo(() => (data?.rows ?? []).filter((r) =>
    (!q || r.name.toLowerCase().includes(q.toLowerCase())) &&
    (filter === "all" || (filter === "issues" && r.issues.length) || (filter === "errors" && r.error) || r.type === filter)), [data, q, filter]);

  const upload = async () => {
    const f = file.current?.files?.[0];
    if (!f) return;
    setUpMsg(tr("Загружаю…"));
    try { await uploadProjectFiles(id, { calc: f }, (pct) => setUpMsg(`${tr("Загружаю…")} ${pct}%`)); setUpMsg(tr("Расчёт загружен, чертежи перепроверены")); reload(); }
    catch (x) { setUpMsg((x as Error).message); }
    if (file.current) file.current.value = "";
  };

  if (!data) return <><Offline message={error} /><Loading /></>;
  const missing = data.missing ?? [];
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <nav className="flex items-center gap-2 text-sm text-muted">
        <Link href="/calcs" className="hover:text-fg">{tr("Расчёты")}</Link><ChevronRight size={14} />
        <Link href={`/projects/${data.project.id}`} className="hover:text-fg">{data.project.name}</Link>
      </nav>
      <section className="card flex flex-wrap items-center gap-4 p-5">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">{data.file ?? tr("Расчёт не загружен")}</h1>
          <p className="mt-1 text-sm text-muted">{data.project.name}{data.fmt && ` · ${data.fmt.toUpperCase()}`}{data.rows && ` · ${tr("элементов")}: ${data.rows.length}`}</p>
        </div>
        {data.file && <button className="btn" onClick={() => setWizard(true)}><Columns3 size={15} /> {tr("Сопоставление столбцов")}</button>}
        <label className="btn cursor-pointer"><Upload size={15} /> {data.file ? tr("Заменить расчёт") : tr("Загрузить расчёт")}
          <input ref={file} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={upload} />
        </label>
      </section>
      {upMsg && <p className="text-sm text-muted">{upMsg}</p>}
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/40 bg-warn/[0.06] px-4 py-3 text-sm text-warn">
          <AlertTriangle size={16} />
          <span className="flex-1">{tr("Не найдены столбцы")}: <b>{missing.join(", ")}</b>. {tr("Укажите, где они в вашем файле — без этого сверка не работает.")}</span>
          <button className="btn-primary" onClick={() => setWizard(true)}>{tr("Сопоставить столбцы")}</button>
        </div>
      )}
      {data.file && (
        <Card title={tr("Элементы расчёта")} bodyClass="pb-2" action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <input className="input w-44 py-1.5 pl-8" placeholder={tr("Поиск элемента")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <div className="flex gap-1 rounded-xl border border-line bg-panel2 p-1 text-xs">
              {([["all", "Все"], ["issues", "С расхождениями"], ["column", "Колонны"], ["beam", "Балки"], ["errors", "Ошибки строк"]] as const).map(([k, l]) => (
                <button key={k} onClick={() => setFilter(k)} className={`rounded-lg px-2.5 py-1 ${filter === k ? "bg-accent/20 text-fg" : "text-muted hover:text-fg"}`}>{tr(l)}</button>
              ))}
            </div>
          </div>}>
          {!rows.length ? <Empty>{tr("Ничего не найдено")}</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px]">
                <thead><tr>
                  <th className="th">{tr("Элемент")}</th><th className="th">{tr("Тип")}</th><th className="th">b, мм</th><th className="th">h, мм</th>
                  <th className="th">n</th><th className="th">Ø, мм</th><th className="th" title={tr("Площадь армирования")}>As, см²</th><th className="th">{tr("Расхождения")}</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const crit = r.issues.some((i) => i.level === "critical");
                    return (
                      <tr key={r.row} className={crit ? "bg-crit/[0.06]" : r.issues.length ? "bg-warn/[0.05]" : ""}>
                        <td className="td font-semibold">{r.name}</td>
                        <td className="td text-muted">{r.type === "beam" ? tr("балка") : tr("колонна")}</td>
                        {r.error ? <td className="td text-warn" colSpan={5}>{tr("строка")} {r.row}: {tr(r.error)}</td> : <>
                          <td className="td tabular-nums">{r.b}</td><td className="td tabular-nums">{r.h}</td>
                          <td className="td tabular-nums">{r.n}</td><td className="td tabular-nums">{r.d}</td>
                          <td className="td font-medium tabular-nums">{r.a_s?.toLocaleString("ru-RU")}</td></>}
                        <td className="td">
                          {r.issues.map((i) => (
                            <Link key={`${i.drawing_id}-${i.number}`} href={`/drawings/${i.drawing_id}?issue=${i.number}`}
                              className="mr-2 inline-flex items-center gap-1 text-xs hover:underline">
                              <Badge tone={i.level === "critical" ? "crit" : "warn"}>№{i.number}</Badge>
                            </Link>
                          ))}
                          {!r.issues.length && !r.error && <span className="text-xs text-muted">—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-[11px] text-muted">{tr("As — площадь продольной арматуры: n × π × Ø² / 4.")}</p>
        </Card>
      )}
      {wizard && <MappingWizard data={data} onClose={() => setWizard(false)} onSaved={reload} />}
    </div>
  );
}
