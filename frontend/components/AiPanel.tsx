"use client";
import { useEffect, useState } from "react";
import { Box, Loader2, Pencil, Save, Sparkles, X } from "lucide-react";
import { apiFetch, type AiElement, type AiState } from "@/lib/api";
import { tr, trServer } from "@/lib/i18n";

const ORIGIN: Record<AiElement["origin"], string> = { calculation: "расчёт", drawing: "чертёж", specification: "спецификация" };
const KIND: Record<AiElement["kind"], string> = {
  column: "колонна", beam: "балка", slab: "плита", wall: "стена", foundation: "фундамент", truss: "ферма", other: "другое",
};
const NUM_FIELDS = ["b_mm", "h_mm", "n_bars", "d_bar_mm"] as const;

/** ИИ-анализ PDF: запуск, извлечённые данные (с листом-источником и цитатой), правка, 3D от ИИ. */
export function AiPanel({ drawingId, version, onChanged, onShow3D }:
  { drawingId: number; version: string; onChanged: () => void; onShow3D?: () => void }) {
  const [state, setState] = useState<AiState | null>(null);
  const [busy, setBusy] = useState<"" | "extract" | "scene" | "save">("");
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState<AiElement[] | null>(null);

  useEffect(() => {
    let alive = true;
    apiFetch(`/api/drawings/${drawingId}/ai`).then((r) => r.json()).then((j) => { if (alive) setState(j); }).catch(() => {});
    return () => { alive = false; };
  }, [drawingId, version]);

  const run = async (method: "POST" | "PATCH", body: object, kind: "extract" | "scene" | "save") => {
    setBusy(kind); setErr("");
    try {
      const r = await apiFetch(`/api/drawings/${drawingId}/ai`, {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((j as { error?: string }).error ?? `Ошибка ${r.status}`);
      setState(j as AiState); setEdit(null); onChanged();
      if (kind === "scene") onShow3D?.();
    } catch (e) { setErr(trServer((e as Error).message)); }
    finally { setBusy(""); }
  };

  if (!state) return null;
  const ex = state.extract;
  const rows = edit ?? ex?.data.elements ?? [];
  const setCell = (i: number, k: (typeof NUM_FIELDS)[number], v: string) =>
    setEdit((cur) => (cur ?? rows).map((r, j) => (j === i ? { ...r, [k]: v === "" ? null : Number(v) } : r)));

  return (
    <section className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 text-accent2"><Sparkles size={18} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-bold">{tr("ИИ-анализ PDF")}</h2>
          <p className="text-xs text-muted">
            {tr("ИИ читает документ (текст, таблицы, листы) и вытаскивает расчётные данные; алгоритм сверяет их с чертежом и рисует план, а 3D-модель строит сам ИИ.")}
          </p>
        </div>
        {state.available ? (
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" disabled={!!busy} onClick={() => run("POST", { step: "extract" }, "extract")}>
              {busy === "extract" ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
              {busy === "extract" ? tr("ИИ читает PDF…") : ex ? tr("Прочитать заново") : tr("Проанализировать ИИ")}
            </button>
            {ex && (
              <button className="btn" disabled={!!busy} onClick={() => run("POST", { step: "scene" }, "scene")}>
                {busy === "scene" ? <Loader2 size={15} className="animate-spin" /> : <Box size={15} />}
                {busy === "scene" ? tr("ИИ строит 3D…") : state.scene ? tr("Перестроить 3D (ИИ)") : tr("Построить 3D (ИИ)")}
              </button>
            )}
          </div>
        ) : (
          <span className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-1.5 text-xs text-warn">
            {tr("ИИ не настроен: добавьте ANTHROPIC_API_KEY в переменные окружения сервера")}
          </span>
        )}
      </div>
      {busy === "extract" && <p className="text-xs text-muted">{tr("Обычно это занимает 30–120 секунд — зависит от числа страниц.")}</p>}
      {err && <p className="text-sm text-crit">{err}</p>}

      {ex && (
        <>
          <div className="rounded-xl border border-line bg-panel2 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span className="font-semibold text-fg">{ex.data.document_type}</span>
              <span>{tr("модель")} {ex.model}</span>
              <span>{ex.seconds} {tr("с")}</span>
              {ex.usage && <span>{ex.usage.input_tokens.toLocaleString("ru-RU")} → {ex.usage.output_tokens.toLocaleString("ru-RU")} {tr("токенов")}</span>}
              {ex.pages_total && ex.pages_sent && ex.pages_sent < ex.pages_total &&
                <span className="text-warn">{tr("прочитаны первые {n} из {m} страниц", { n: ex.pages_sent, m: ex.pages_total })}</span>}
              {ex.edited && <span className="text-accent2">{tr("исправлено вручную")}</span>}
            </div>
            <p className="mt-1.5">{ex.data.summary}</p>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
              {ex.data.grid.x.length > 0 && <span>{tr("Оси")}: {ex.data.grid.x.map((a) => a.name).join(", ")} / {ex.data.grid.y.map((a) => a.name).join(", ")}</span>}
              {ex.data.floors && <span>{tr("Этажей")}: {ex.data.floors}{ex.data.floor_height_mm ? `, ${tr("высота")} ${ex.data.floor_height_mm} мм` : ""}</span>}
              {ex.data.loads.slice(0, 4).map((l, i) => <span key={i}>{l.name}: {l.value} {l.unit} ({tr("стр.")} {l.page})</span>)}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr>
                {[tr("Марка"), tr("Тип"), tr("Источник"), "b", "h", tr("стерж."), "Ø", tr("Бетон"), tr("Оси"), tr("Стр."), tr("Цитата")].map((h) =>
                  <th key={h} className="th">{h}</th>)}
              </tr></thead>
              <tbody>
                {rows.map((e, i) => (
                  <tr key={`${e.mark}-${e.origin}-${i}`}>
                    <td className="td font-semibold">{e.mark}</td>
                    <td className="td text-muted">{tr(KIND[e.kind] ?? e.kind)}</td>
                    <td className="td"><span className={`rounded-md px-1.5 py-0.5 text-[11px] ${e.origin === "calculation" ? "bg-accent/15 text-accent2" : "bg-line text-muted"}`}>{tr(ORIGIN[e.origin] ?? e.origin)}</span></td>
                    {NUM_FIELDS.map((k) => (
                      <td key={k} className="td tabular-nums">
                        {edit ? <input className="input w-16 px-1.5 py-1" inputMode="numeric" value={e[k] ?? ""}
                          onChange={(ev) => setCell(i, k, ev.target.value.replace(/[^\d]/g, ""))} aria-label={`${e.mark} ${k}`} />
                          : e[k] ?? "—"}
                      </td>
                    ))}
                    <td className="td text-muted">{e.concrete ?? "—"}</td>
                    <td className="td text-muted">{e.axis_x && e.axis_y ? `${e.axis_x}/${e.axis_y}` : "—"}</td>
                    <td className="td text-muted">{e.page}</td>
                    <td className="td max-w-[220px] truncate text-xs text-muted" title={e.quote}>{e.quote}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <p className="py-4 text-center text-sm text-muted">{tr("ИИ не нашёл в документе элементов с параметрами")}</p>}
          </div>
          {state.available && rows.length > 0 && (
            <div className="flex justify-end gap-2">
              {edit ? (
                <>
                  <button className="btn" onClick={() => setEdit(null)} disabled={!!busy}><X size={14} /> {tr("Отмена")}</button>
                  <button className="btn-primary" disabled={!!busy} onClick={() => run("PATCH", { elements: edit }, "save")}>
                    {busy === "save" ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} {tr("Сохранить и перепроверить")}
                  </button>
                </>
              ) : (
                <button className="btn" onClick={() => setEdit(rows)}><Pencil size={14} /> {tr("Поправить данные")}</button>
              )}
            </div>
          )}
          {state.scene && (
            <div className="rounded-xl border border-accent/30 bg-accent/5 p-3 text-sm">
              <div className="flex items-center gap-2 font-semibold"><Box size={15} className="text-accent2" /> {tr("3D-модель построена ИИ")}
                {onShow3D && <button className="ml-auto text-xs text-accent2 hover:underline" onClick={onShow3D}>{tr("Открыть 3D")}</button>}</div>
              <p className="mt-1 text-xs text-muted">{state.scene.description}</p>
              {state.scene.assumptions.length > 0 && (
                <ul className="mt-1.5 list-disc pl-5 text-xs text-muted">
                  {state.scene.assumptions.slice(0, 6).map((a, i) => <li key={i}>{a}</li>)}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Сцена ИИ для 3D-вкладки (загружается отдельно от панели, по версии). */
export function useAiScene(drawingId: number, version: string | undefined, enabled: boolean) {
  const [scene, setScene] = useState<AiState["scene"]>(null);
  useEffect(() => {
    if (!enabled) { setScene(null); return; }
    let alive = true;
    apiFetch(`/api/drawings/${drawingId}/ai`).then((r) => r.json()).then((j: AiState) => { if (alive) setScene(j.scene); }).catch(() => {});
    return () => { alive = false; };
  }, [drawingId, version, enabled]);
  return scene;
}
