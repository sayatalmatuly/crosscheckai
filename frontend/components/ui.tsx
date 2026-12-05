"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { ArrowRight, Loader2, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import type { Tone } from "@/lib/api";

const TONES: Record<Tone, string> = {
  ok: "bg-ok/[0.06] text-ok border-ok/20",
  warn: "bg-warn/[0.06] text-warn border-warn/20",
  crit: "bg-crit/[0.06] text-crit border-crit/20",
  accent: "bg-accent/[0.06] text-accent2 border-accent/20",
  muted: "bg-muted/[0.05] text-muted border-line-strong",
};
const DOTS: Record<Tone, string> = {
  ok: "bg-ok", warn: "bg-warn", crit: "bg-crit", accent: "bg-accent", muted: "bg-muted",
};
export const TONE_COLOR: Record<Tone, string> = {
  ok: "var(--ok)", warn: "var(--warn)", crit: "var(--crit)", accent: "var(--accent)", muted: "var(--muted)",
};

export function Badge({ tone, children, dot = false, icon }: { tone: Tone; children: ReactNode; dot?: boolean; icon?: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-0.5 text-xs font-semibold ${TONES[tone]}`}>
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOTS[tone]}`} />}
      {icon}
      {children}
    </span>
  );
}

export function Card({ title, action, children, className = "", bodyClass = "" }:
  { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {action}
        </header>
      )}
      <div className={bodyClass || "px-5 pb-4"}>{children}</div>
    </section>
  );
}

export function MoreLink({ href, children = tr("Все") }: { href: string; children?: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-xs text-muted transition hover:text-fg">
      {children} <ArrowRight size={14} />
    </Link>
  );
}

export function Progress({ value, tone = "accent", className = "" }: { value: number | null; tone?: Tone; className?: string }) {
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-line ${className}`}>
      <div className="h-full rounded-full transition-all duration-700"
        style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%`,
          background: tone === "accent" ? "linear-gradient(90deg, #2563eb, #38bdf8)" : TONE_COLOR[tone] }} />
    </div>
  );
}

export function Ring({ value, size = 64, stroke = 7, label, sub }: { value: number | null; size?: number; stroke?: number; label?: ReactNode; sub?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value ?? 0));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id={`ring-${size}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#2563eb" /><stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#ring-${size})`} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)}
          style={{ transition: "stroke-dashoffset .8s ease" }} />
      </svg>
      {(label || sub) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
          {label && <span className="font-bold">{label}</span>}
          {sub && <span className="text-[10px] text-muted">{sub}</span>}
        </div>
      )}
    </div>
  );
}

export function Donut({ parts, size = 150, stroke = 16, center }: { parts: { value: number; color: string }[]; size?: number; stroke?: number; center?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  let offset = 0;
  const gap = parts.filter((p) => p.value > 0).length > 1 ? 3 : 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        {parts.map((p, i) => {
          const len = (p.value / total) * c;
          const el = p.value > 0 ? (
            <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={p.color} strokeWidth={stroke}
              strokeDasharray={`${Math.max(0, len - gap)} ${c}`} strokeDashoffset={-offset}
              style={{ transition: "stroke-dasharray .8s ease" }} />
          ) : null;
          offset += len;
          return el;
        })}
      </svg>
      {center && <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{center}</div>}
    </div>
  );
}

export function Chips({ items, max = 3 }: { items: string[]; max?: number }) {
  return (
    <div className="flex flex-nowrap gap-1">
      {items.slice(0, max).map((s) => (
        <span key={s} className="rounded-md border border-line-strong bg-panel2 px-1.5 py-0.5 text-[11px] text-muted">{s}</span>
      ))}
      {items.length > max && <span className="rounded-md border border-line-strong px-1.5 py-0.5 text-[11px] text-muted">+{items.length - max}</span>}
    </div>
  );
}

export function Avatar({ initials, size = 32, className = "" }: { initials: string; size?: number; className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full border border-line-strong bg-panel2 font-semibold ${className}`}
      style={{ width: size, height: size, fontSize: size * 0.36 }}>{initials}</span>
  );
}

export function Thumb({ seed = 0, className = "h-9 w-14" }: { seed?: number; className?: string }) {
  // миниатюра здания вместо фотографии
  const h = 30 + (seed * 13) % 22;
  return (
    <div className={`relative overflow-hidden rounded-md border border-line bg-gradient-to-br from-slate-500/40 via-slate-700/50 to-slate-900 ${className}`}>
      <svg viewBox="0 0 56 36" className="absolute inset-0 h-full w-full" preserveAspectRatio="none">
        <rect x={10 + (seed % 3) * 4} y={36 - h * 0.9} width="18" height={h} fill="rgba(226,232,240,.55)" />
        <rect x={30} y={36 - h * 0.6} width="16" height={h} fill="rgba(148,163,184,.55)" />
        {Array.from({ length: 5 }).map((_, i) => (
          <line key={i} x1="10" x2="46" y1={36 - i * 5} y2={36 - i * 5} stroke="rgba(15,23,42,.45)" strokeWidth=".6" />
        ))}
      </svg>
    </div>
  );
}

export function Loading({ label = tr("Загрузка…") }: { label?: string }) {
  return <div className="flex items-center gap-2 p-6 text-sm text-muted"><Loader2 size={16} className="animate-spin" />{label}</div>;
}

export function Offline({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="mb-4 flex items-center gap-2 rounded-xl border border-warn/30 bg-warn/10 px-4 py-2.5 text-sm text-warn">
      <WifiOff size={16} /> {message}. {tr("Данные на странице могут быть устаревшими.")}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-2 py-6 text-center text-sm text-muted">{children}</div>;
}

export function Kpi({ icon, value, label, tone = "accent", extra, href }:
  { icon: ReactNode; value: ReactNode; label: ReactNode; tone?: Tone; extra?: ReactNode; href?: string }) {
  const body = (
    <div className={`card relative h-full p-4 transition ${href ? "hover:border-accent/40" : ""} ${tone === "crit" ? "bg-gradient-to-br from-crit/10 to-transparent" : ""}`}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5" style={{ color: TONE_COLOR[tone] }}>{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[26px] font-bold leading-tight tracking-tight">{value}</div>
          <div className="mt-0.5 text-xs font-medium text-muted">{label}</div>
          {extra}
        </div>
      </div>
    </div>
  );
  return href ? <Link href={href} className="block h-full">{body}</Link> : body;
}

/** Метка иллюстративных данных: расхождения придуманы для демонстрации, это не проверка реального проекта. */
export function DemoExample({ className = "" }: { className?: string }) {
  return (
    <span title={tr("Иллюстрация работы системы, не результат проверки реального проекта")}
      className={`inline-flex shrink-0 cursor-help items-center whitespace-nowrap rounded-md border border-dashed border-warn/60 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-warn ${className}`}>
      {tr("демо-пример")}
    </span>
  );
}
