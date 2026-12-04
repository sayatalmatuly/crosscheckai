"use client";
import { tr } from "@/lib/i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { fmtDate, type SeriesPoint } from "@/lib/api";

/** Ширина контейнера в пикселях: графики рисуются 1:1, без растягивания шрифта. */
function Sized({ children }: { children: (w: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} className="w-full">{w > 0 && children(w)}</div>;
}

export function AreaChart(props: { points: SeriesPoint[]; height?: number }) {
  return <Sized>{(w) => <Area {...props} W={w} />}</Sized>;
}

function Area({ points, height = 170, W }: { points: SeriesPoint[]; height?: number; W: number }) {
  const data = points.filter((p) => p.compliance !== null) as (SeriesPoint & { compliance: number })[];
  const [hover, setHover] = useState<number | null>(null);
  if (data.length < 2) return <div className="py-10 text-center text-sm text-muted">{tr("Недостаточно проверок для графика")}</div>;
  const pad = { l: 36, r: 10, t: 10, b: 22 };
  const vals = data.map((d) => d.compliance);
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 5) / 10) * 10);
  const hi = 100;
  const x = (i: number) => pad.l + (i / (data.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (height - pad.t - pad.b);
  // сглаженная линия (кривые Безье через середины)
  let d = `M ${x(0)} ${y(vals[0])}`;
  for (let i = 1; i < data.length; i++) {
    const cx = (x(i - 1) + x(i)) / 2;
    d += ` C ${cx} ${y(vals[i - 1])}, ${cx} ${y(vals[i])}, ${x(i)} ${y(vals[i])}`;
  }
  const area = `${d} L ${x(data.length - 1)} ${height - pad.b} L ${x(0)} ${height - pad.b} Z`;
  const ticks = [lo, lo + (hi - lo) / 2, hi].map(Math.round);
  const step = Math.ceil(data.length / Math.max(2, Math.floor(W / 80)));
  return (
    <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} className="block" onMouseLeave={() => setHover(null)}>
      <defs>
        <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3b82f6" stopOpacity=".45" />
          <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--line)" />
          <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--muted)">{t}%</text>
        </g>
      ))}
      <path d={area} fill="url(#area)" />
      <path d={d} fill="none" stroke="#38bdf8" strokeWidth="2.2" />
      {data.map((p, i) => (
        <g key={p.date}>
          {i % step === 0 && <text x={x(i)} y={height - 6} textAnchor="middle" fontSize="10" fill="var(--muted)">{fmtDate(p.date)}</text>}
          <rect x={x(i) - (W / data.length) / 2} y={0} width={W / data.length} height={height} fill="transparent" onMouseEnter={() => setHover(i)} />
        </g>
      ))}
      <circle cx={x(data.length - 1)} cy={y(vals[vals.length - 1])} r="4" fill="#38bdf8" />
      {hover !== null && (
        <g pointerEvents="none">
          <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={height - pad.b} stroke="var(--line-strong)" />
          <circle cx={x(hover)} cy={y(vals[hover])} r="4" fill="#38bdf8" />
          <text x={Math.min(x(hover) + 8, W - 90)} y={pad.t + 12} fontSize="11" fill="var(--fg)">
            {fmtDate(data[hover].date)}: {vals[hover]}%
          </text>
        </g>
      )}
    </svg>
  );
}

export function BarChart(props: { points: SeriesPoint[]; height?: number }) {
  return <Sized>{(w) => <Bars {...props} W={w} />}</Sized>;
}

function Bars({ points, height = 200, W }: { points: SeriesPoint[]; height?: number; W: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 30, r: 6, t: 10, b: 22 };
  const max = Math.max(10, ...points.map((p) => p.issues));
  const top = Math.ceil(max / 10) * 10;
  const bw = (W - pad.l - pad.r) / points.length;
  const y = (v: number) => pad.t + (1 - v / top) * (height - pad.t - pad.b);
  const ticks = [0, top / 4, top / 2, (3 * top) / 4, top].map(Math.round);
  return (
    <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} className="block" onMouseLeave={() => setHover(null)}>
      <defs>
        <linearGradient id="bar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3b82f6" stopOpacity=".85" />
          <stop offset="100%" stopColor="#1e3a8a" stopOpacity=".55" />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--line)" />
          <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--muted)">{t}</text>
        </g>
      ))}
      {points.map((p, i) => {
        const last = i === points.length - 1;
        return (
          <g key={p.date} onMouseEnter={() => setHover(i)}>
            <rect x={pad.l + i * bw + bw * 0.18} y={y(p.issues)} width={bw * 0.64} height={Math.max(0, height - pad.b - y(p.issues))}
              rx="2" fill={last ? "#3b82f6" : "url(#bar)"} opacity={hover === null || hover === i ? 1 : 0.55} />
            {i % Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(W / 70)))) === 0 && <text x={pad.l + i * bw + bw / 2} y={height - 6} textAnchor="middle" fontSize="10" fill="var(--muted)">{fmtDate(p.date)}</text>}
          </g>
        );
      })}
      {hover !== null && (
        <text x={Math.min(pad.l + hover * bw, W - 150)} y={pad.t + 10} fontSize="11" fill="var(--fg)" pointerEvents="none">
          {fmtDate(points[hover].date)}: {points[hover].issues} {tr("расхожд., крит.")} {points[hover].critical}
        </text>
      )}
    </svg>
  );
}
