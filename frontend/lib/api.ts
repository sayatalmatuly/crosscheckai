"use client";
import { useCallback, useEffect, useRef, useState } from "react";

// ---------------------------------------------------------------- типы ответа Django API

export type Level = "critical" | "important" | "medium";
export type ProjectStatus = "ok" | "risk" | "issues" | "pending";
export type Result = "ok" | "warning" | "critical" | "error" | "pending";

export interface ProjectRow {
  id: number; name: string; city: string; sections: string[]; stage: string;
  phase: "work" | "review" | "done"; deadline: string | null; days_left: number | null;
  status: ProjectStatus; compliance: number | null; elements_ok: number; elements_total: number;
  issues: number; critical: number; drawings: number; checked: number; updated_at: string | null;
  is_demo: boolean; folder: string;
}
export interface DrawingRow {
  id: number; name: string; section: string; sheet: string; version: string; updated_at: string;
  project: { id: number; name: string }; result: Result; compliance: number | null;
  issues: number; critical: number; checked_at: string | null; error: string;
}
export interface IssueRow {
  id: number; number: number; element: string; kind: string; level: Level; title: string;
  message: string; fix: string; location: string; sheet: string; drawing_value: string;
  calc_value: string; x: number | null; y: number | null;
  details: { drawing?: Record<string, number>; calc?: Record<string, number> };
}
export interface ActivityRow {
  id: number; actor: string; initials: string; action: string; target: string;
  project: string; project_id: number | null; created_at: string;
}
export interface SeriesPoint { date: string; compliance: number | null; issues: number; critical: number }
export interface Me {
  profile: { id: number; full_name: string; initials: string; position: string; email: string; phone: string;
    language: string; theme: "dark" | "light"; density: string; animations: boolean };
  organization: { id: number; name: string; specialization: string; storage_used_gb: number; storage_total_gb: number };
  nav: { checks_with_issues: number; projects: number };
  projects: ProjectRow[];
  activity: ActivityRow[];
}
export interface Geometry {
  lines: [number, number, number, number, string][];
  polys: { points: [number, number][]; closed: boolean; layer: string }[];
  circles: [number, number, number, string][];
  texts: [number, number, number, string, string][];
  bounds: [number, number, number, number];
  axes?: { x: [string, number][]; y: [string, number][] };
}

// ---------------------------------------------------------------- загрузка с автообновлением

export function usePoll<T>(url: string | null, ms = 3000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const urlRef = useRef(url);
  urlRef.current = url;

  useEffect(() => {
    if (!url) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as T;
        if (alive && urlRef.current === url) { setData(j); setError(null); }
      } catch {
        if (alive) setError("Нет связи с сервером проверки (Django, порт 8000)");
      } finally {
        if (alive) timer = setTimeout(load, ms);
      }
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [url, ms, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, reload };
}

export async function send<T = unknown>(url: string, method: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body instanceof FormData ? undefined : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `Ошибка ${r.status}`);
  return j as T;
}

// ---------------------------------------------------------------- форматирование

const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

export function fmtTime(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  const now = new Date();
  const hm = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return `Сегодня, ${hm}`;
  if (diff === 1) return `Вчера, ${hm}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${hm}`;
}

export function fmtClock(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : fmtDate(iso);
}

export function fmtDate(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00" : iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export const fmtNum = (n: number) => n.toLocaleString("ru-RU");
export const fmtPct = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? "—" : `${n.toLocaleString("ru-RU", { maximumFractionDigits: digits })}%`;

export const LEVEL: Record<Level, { label: string; tone: Tone }> = {
  critical: { label: "Критично", tone: "crit" },
  important: { label: "Важно", tone: "accent" },
  medium: { label: "Средне", tone: "muted" },
};
export const STATUS: Record<ProjectStatus, { label: string; tone: Tone }> = {
  ok: { label: "В норме", tone: "ok" },
  risk: { label: "Риск", tone: "warn" },
  issues: { label: "Расхождения", tone: "crit" },
  pending: { label: "Нет проверок", tone: "muted" },
};
export const RESULT: Record<Result, { label: string; tone: Tone }> = {
  ok: { label: "Соответствует", tone: "ok" },
  warning: { label: "Замечания", tone: "warn" },
  critical: { label: "Расхождение", tone: "crit" },
  error: { label: "Ошибка чтения", tone: "warn" },
  pending: { label: "Ожидает проверки", tone: "muted" },
};
export const PHASE = { work: "В работе", review: "На проверке", done: "Завершён" } as const;
export type Tone = "ok" | "warn" | "crit" | "accent" | "muted";
