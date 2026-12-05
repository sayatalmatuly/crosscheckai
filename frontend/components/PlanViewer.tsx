"use client";
import { tr } from "@/lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { Hand, Layers, Maximize, Minus, MousePointer2, Pencil, Plus, Ruler, Scan, Square } from "lucide-react";
import type { Geometry, IssueRow } from "@/lib/api";

type VB = { x: number; y: number; w: number; h: number };

const LAYER_STYLE = (layer: string): { stroke: string; width: number; dash?: string; opacity?: number; fill?: string } => {
  const l = layer.toUpperCase();
  if (/ОС|AXIS|GRID/.test(l)) return { stroke: "var(--muted)", width: 0.8, dash: "6 4 1 4", opacity: 0.55 };
  // псевдо-слои векторного PDF
  if (l === "КОНТУРЫ") return { stroke: "var(--plan-line)", width: 1.5, opacity: 0.95 };
  if (l === "ШТРИХОВЫЕ") return { stroke: "var(--muted)", width: 0.8, dash: "6 4 1 4", opacity: 0.6 };
  if (l === "ЗАЛИВКА") return { stroke: "var(--plan-line)", width: 0.6, opacity: 0.5 };
  if (l === "ЛИНИИ") return { stroke: "var(--plan-line)", width: 0.9, opacity: 0.7 };
  if (/КОЛОН|COLUMN/.test(l)) return { stroke: "var(--plan-line)", width: 1.2, fill: "rgba(148,163,184,.45)" };
  if (/БАЛ|BEAM/.test(l)) return { stroke: "#7dd3fc", width: 1.1, opacity: 0.9 };
  if (/СТЕН|WALL/.test(l)) return { stroke: "var(--plan-line)", width: 2.2, opacity: 0.9 };
  if (/РАЗМ|DIM/.test(l)) return { stroke: "var(--muted)", width: 0.8, opacity: 0.8 };
  return { stroke: "var(--plan-line)", width: 1, opacity: 0.75 };
};

export function PlanViewer({ geometry, issues, selected, onSelect, focus = false }:
  { geometry: Geometry; issues: IssueRow[]; selected: number | null; onSelect: (n: number) => void; focus?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [px, setPx] = useState({ w: 800, h: 520 });
  const [tool, setTool] = useState<"hand" | "pointer">("hand");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [layersOpen, setLayersOpen] = useState(false);
  const drag = useRef<{ x: number; y: number; vb: VB } | null>(null);

  const fit = useMemo<VB>(() => {
    const [x0, y0, x1, y1] = geometry.bounds ?? [0, 0, 1000, 1000];
    const pad = Math.max(x1 - x0, y1 - y0) * 0.06;
    return { x: x0 - pad, y: -y1 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
  }, [geometry.bounds]);
  const [vb, setVb] = useState<VB>(fit);
  useEffect(() => setVb(fit), [fit]);
  // размер маркера — от размера листа: и для DXF в мм, и для PDF в пунктах
  const span = Math.max(fit.w, fit.h);

  // выбранное расхождение — в центр и крупнее (клик в списке «показывает» элемент на плане)
  // приближаем, только когда расхождение выбрал человек (focus); при открытии виден весь лист
  useEffect(() => {
    if (!focus) return;
    const it = issues.find((i) => i.number === selected);
    if (!it || it.x === null || it.y === null) return;
    const w = Math.min(fit.w, Math.max(span / 5, fit.w / 6));
    const h = (w * fit.h) / fit.w;
    setVb({ x: it.x - w / 2, y: -it.y - h / 2, w, h });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, fit, focus]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPx({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // сохраняем пропорции окна: viewBox подгоняется под размер области
  const view = useMemo(() => {
    const ratio = px.w / Math.max(1, px.h);
    let { x, y, w, h } = vb;
    if (w / h > ratio) { const nh = w / ratio; y -= (nh - h) / 2; h = nh; } else { const nw = h * ratio; x -= (nw - w) / 2; w = nw; }
    return { x, y, w, h };
  }, [vb, px]);
  const upp = view.w / Math.max(1, px.w); // единиц чертежа на пиксель
  const zoomPct = Math.round((fit.w / vb.w) * 100);

  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    setVb((v) => {
      const mx = cx ?? v.x + v.w / 2, my = cy ?? v.y + v.h / 2;
      const w = Math.min(fit.w * 8, Math.max(fit.w / 30, v.w * factor));
      const k = w / v.w;
      return { x: mx - (mx - v.x) * k, y: my - (my - v.y) * k, w, h: v.h * k };
    });
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      const mx = view.x + ((e.clientX - r.left) / r.width) * view.w;
      const my = view.y + ((e.clientY - r.top) / r.height) * view.h;
      zoomAt(e.deltaY > 0 ? 1.15 : 1 / 1.15, mx, my);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  });

  const layers = useMemo(() => {
    const s = new Set<string>();
    geometry.lines?.forEach((l) => s.add(l[4])); geometry.polys?.forEach((p) => s.add(p.layer));
    geometry.circles?.forEach((c) => s.add(c[3])); geometry.texts?.forEach((t) => s.add(t[4]));
    return [...s].sort();
  }, [geometry]);
  const show = (layer: string) => !hidden.has(layer);

  // все примитивы слоя — один <path>: тысячи линий реального чертежа рисуются быстро
  const layerPaths = useMemo(() => {
    const acc = new Map<string, { d: string[]; fill: string[] }>();
    const get = (l: string) => { let v = acc.get(l); if (!v) { v = { d: [], fill: [] }; acc.set(l, v); } return v; };
    for (const [x1, y1, x2, y2, layer] of geometry.lines ?? []) get(layer).d.push(`M${x1} ${-y1}L${x2} ${-y2}`);
    for (const p of geometry.polys ?? []) {
      if (p.points.length < 2) continue;
      const seg = "M" + p.points.map(([x, y]) => `${x} ${-y}`).join("L") + (p.closed ? "Z" : "");
      const v = get(p.layer);
      v.d.push(seg);
      if (p.closed && LAYER_STYLE(p.layer).fill) v.fill.push(seg);
    }
    for (const [x, y, r, layer] of geometry.circles ?? [])
      get(layer).d.push(`M${x - r} ${-y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`);
    return [...acc.entries()].map(([layer, v]) => ({ layer, d: v.d.join(""), fill: v.fill.join("") }));
  }, [geometry]);
  const sel = issues.find((i) => i.number === selected);

  const toggleFull = () => {
    const el = ref.current?.parentElement;
    if (!document.fullscreenElement) el?.requestFullscreen?.(); else document.exitFullscreen?.();
  };

  return (
    <div className="relative flex h-full min-h-[460px] flex-col">
      <div className="absolute right-3 top-3 z-10 flex gap-1">
        <button className="btn px-2" title={tr(tr("Слои"))} onClick={() => setLayersOpen((o) => !o)}><Layers size={15} /></button>
        <button className="btn px-2" title={tr(tr("Вписать"))} onClick={() => setVb(fit)}><Scan size={15} /></button>
        <button className="btn px-2" title={tr(tr("Во весь экран"))} onClick={toggleFull}><Maximize size={15} /></button>
      </div>
      {layersOpen && (
        <div className="card absolute right-3 top-14 z-20 max-h-72 w-56 overflow-auto p-2 text-sm">
          {layers.map((l) => (
            <label key={l} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-panel2">
              <input type="checkbox" checked={show(l)} onChange={() => setHidden((h) => {
                const n = new Set(h); if (n.has(l)) n.delete(l); else n.add(l); return n;
              })} /> {l}
            </label>
          ))}
        </div>
      )}
      <div ref={ref} className="relative flex-1 overflow-hidden rounded-xl"
        style={{ background: "var(--plan-bg)", backgroundImage: "radial-gradient(var(--line) 1px, transparent 1px)", backgroundSize: "22px 22px" }}>
        <svg ref={svgRef} className={`absolute inset-0 h-full w-full select-none ${tool === "hand" ? "cursor-grab active:cursor-grabbing" : "cursor-default"}`}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          onPointerDown={(e) => { if (tool === "hand") { (e.target as Element).setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, vb }; } }}
          onPointerMove={(e) => {
            const d = drag.current; if (!d) return;
            setVb({ ...d.vb, x: d.vb.x - (e.clientX - d.x) * upp, y: d.vb.y - (e.clientY - d.y) * upp });
          }}
          onPointerUp={() => { drag.current = null; }}>
          <defs>
            <pattern id="plan-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="8" stroke="var(--plan-line)" strokeOpacity=".35" strokeWidth="2" />
            </pattern>
          </defs>
          {layerPaths.map(({ layer, d, fill }) => show(layer) && (() => {
            const st = LAYER_STYLE(layer);
            return (
              <g key={layer} opacity={st.opacity}>
                {fill && <path d={fill} fill={st.fill} stroke="none" />}
                <path d={d} fill="none" stroke={st.stroke} strokeWidth={st.width} strokeDasharray={st.dash}
                  vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
              </g>
            );
          })())}
          {geometry.texts?.map(([x, y, h, text, layer, rot], i) => show(layer) && (() => {
            const axis = /ОС|AXIS|GRID/i.test(layer);
            if (h / upp < 3.5) return null; // как в CAD: мелкие подписи видны при увеличении
            const far = h * Math.max(40, text.length);
            if (x < view.x - far || x > view.x + view.w + far || -y < view.y - far || -y > view.y + view.h + far) return null;
            const fs = h;
            return <text key={`t${i}`} x={x} y={-y} fontSize={fs} fill={axis ? "var(--fg)" : "var(--muted)"}
              transform={rot ? `rotate(${-rot} ${x} ${-y})` : undefined}
              textAnchor={axis ? "middle" : "start"} dominantBaseline={axis ? "central" : "auto"}>{text}</text>;
          })())}

          {issues.filter((i) => i.x !== null && i.y !== null).map((i) => {
            // красный — критично, жёлтый — важно, синий — средне
            const color = i.level === "critical" ? "#ef4444" : i.level === "important" ? "#f59e0b" : "#3b82f6";
            const r = 11 * upp;
            const box = Math.max(span / 45, 26 * upp);
            const active = i.number === selected;
            return (
              <g key={i.number} className="cursor-pointer" onPointerDown={(e) => e.stopPropagation()} onClick={() => onSelect(i.number)}>
                <rect x={i.x! - box / 2} y={-i.y! - box / 2} width={box} height={box} rx={box * 0.08}
                  fill={color} fillOpacity={active ? 0.22 : 0.12} stroke={color} strokeOpacity={active ? 1 : 0.7}
                  strokeWidth={active ? 2 : 1.2} vectorEffect="non-scaling-stroke" />
                {active && <circle cx={i.x! + box / 2} cy={-i.y! - box / 2} r={r * 1.9} fill={color} opacity=".25">
                  <animate attributeName="r" values={`${r * 1.3};${r * 2.2};${r * 1.3}`} dur="1.8s" repeatCount="indefinite" />
                </circle>}
                <circle cx={i.x! + box / 2} cy={-i.y! - box / 2} r={r} fill={color} stroke="white" strokeOpacity=".85" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                <text x={i.x! + box / 2} y={-i.y! - box / 2} fontSize={r * 1.15} fill="white" textAnchor="middle" dominantBaseline="central" fontWeight="600">{i.number}</text>
              </g>
            );
          })}
        </svg>
        {!geometry.lines?.length && !geometry.polys?.length && !geometry.circles?.length && (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted">
            {tr("В чертеже нет линий для отображения")}
          </div>
        )}
        {geometry.truncated && (
          <div className="absolute bottom-3 left-3 rounded-md border border-warn/40 bg-bg/85 px-2.5 py-1 text-[11px] text-warn">
            {tr("Чертёж очень большой: показана часть элементов")}
          </div>
        )}
        {sel && sel.x === null && (
          <div className="absolute left-3 top-3 rounded-lg border border-crit/40 bg-bg/80 px-3 py-1.5 text-xs text-crit">
            №{sel.number} {sel.element}: {tr("элемента нет на чертеже — показать нечего")}
          </div>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="flex gap-1 rounded-xl border border-line bg-panel2 p-1">
          {[["hand", Hand, tr("Перемещение")], ["pointer", MousePointer2, tr("Выбор")]].map(([k, Icon, t]) => {
            const I = Icon as typeof Hand;
            return <button key={k as string} title={t as string} onClick={() => setTool(k as "hand" | "pointer")}
              className={`rounded-lg p-1.5 ${tool === k ? "bg-accent/25 text-fg" : "text-muted hover:text-fg"}`}><I size={16} /></button>;
          })}
          {[Pencil, Square, Ruler].map((I, i) => (
            <button key={i} disabled title={tr(tr("Пометки на чертеже — в разработке"))} className="cursor-not-allowed rounded-lg p-1.5 text-muted/50"><I size={16} /></button>
          ))}
          <button title={tr(tr("Слои"))} onClick={() => setLayersOpen((o) => !o)} className="rounded-lg p-1.5 text-muted hover:text-fg"><Layers size={16} /></button>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-line bg-panel2 p-1 text-sm">
          <button className="rounded-lg p-1.5 text-muted hover:text-fg" onClick={() => zoomAt(1.25)} aria-label={tr(tr("Уменьшить"))}><Minus size={16} /></button>
          <span className="w-12 text-center tabular-nums">{zoomPct}%</span>
          <button className="rounded-lg p-1.5 text-muted hover:text-fg" onClick={() => zoomAt(0.8)} aria-label={tr(tr("Увеличить"))}><Plus size={16} /></button>
        </div>
      </div>
    </div>
  );
}
