"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { getAccessToken } from "./auth";
import { getLang, tr } from "./i18n";
import { supabaseConfigured } from "./supabase";

/** Запрос к Django API с токеном Supabase; при 401 — на страницу входа. */
export async function apiFetch(url: string, init: RequestInit = {}) {
  const token = getAccessToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const r = await fetch(url, { ...init, headers, cache: "no-store" });
  if (r.status === 401 && supabaseConfigured && typeof window !== "undefined" && !location.pathname.startsWith("/login")) {
    location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  }
  return r;
}

/** Ссылка на файл для <iframe>/скачивания: токен в параметре, заголовок туда не передать. */
export function withToken(url: string) {
  const t = getAccessToken();
  return t ? `${url}${url.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(t)}` : url;
}

// ---------------------------------------------------------------- типы ответа Django API

export type Level = "critical" | "important" | "medium";
export type ProjectStatus = "ok" | "risk" | "issues" | "pending";
export type Result = "ok" | "warning" | "critical" | "error" | "pending" | "nocheck" | "document";

export interface ProjectRow {
  id: number; name: string; city: string; sections: string[]; stage: string;
  phase: "work" | "review" | "done"; deadline: string | null; days_left: number | null;
  status: ProjectStatus; compliance: number | null; elements_ok: number; elements_total: number;
  issues: number; critical: number; drawings: number; checked: number; updated_at: string | null;
  is_demo: boolean; folder: string;
}
export interface DrawingRow {
  id: number; name: string; section: string; sheet: string; version: string; updated_at: string; kind: "dxf" | "pdf";
  project: { id: number; name: string }; result: Result; compliance: number | null;
  issues: number; critical: number; checked_at: string | null; error: string; note: string;
}
export interface IssueRow {
  id: number; number: number; element: string; kind: string; level: Level; title: string;
  message: string; fix: string; location: string; sheet: string; drawing_value: string;
  calc_value: string; x: number | null; y: number | null; status?: IssueStatus; assignee?: Person | null;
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
  organization: { id: number; name: string; show_name: boolean; label: string; specialization: string };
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
  truncated?: boolean; space?: string; units?: number;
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
        const r = await apiFetch(url);
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as T;
        if (alive && urlRef.current === url) { setData(j); setError(null); }
      } catch {
        if (alive) setError(tr("Нет связи с сервером проверки (Django, порт 8000)"));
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
  const r = await apiFetch(url, {
    method,
    headers: body instanceof FormData ? undefined : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `Ошибка ${r.status}`);
  return j as T;
}

// ---------------------------------------------------------------- форматирование

const MONTHS: Record<string, string[]> = {
  ru: ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"],
  kk: ["қаң", "ақп", "нау", "сәу", "мам", "мау", "шіл", "там", "қыр", "қаз", "қар", "жел"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};
const months = () => MONTHS[getLang()] ?? MONTHS.ru;
const locale = () => ({ ru: "ru-RU", kk: "kk-KZ", en: "en-GB" })[getLang()] ?? "ru-RU";

export function fmtTime(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  const now = new Date();
  const hm = d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return `${tr("Сегодня")}, ${hm}`;
  if (diff === 1) return `${tr("Вчера")}, ${hm}`;
  return `${d.getDate()} ${months()[d.getMonth()]}, ${hm}`;
}

export function fmtClock(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) : fmtDate(iso);
}

export function fmtDate(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00" : iso);
  return `${d.getDate()} ${months()[d.getMonth()]}`;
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
  pending: { label: "Нет сверки", tone: "muted" },
};
export const RESULT: Record<Result, { label: string; tone: Tone }> = {
  ok: { label: "Соответствует", tone: "ok" },
  warning: { label: "Замечания", tone: "warn" },
  critical: { label: "Расхождение", tone: "crit" },
  error: { label: "Ошибка чтения", tone: "warn" },
  pending: { label: "Ожидает проверки", tone: "muted" },
  nocheck: { label: "Без сверки", tone: "muted" },
  document: { label: "Документ PDF", tone: "accent" },
};
export const PHASE = { work: "В работе", review: "На проверке", done: "Завершён" } as const;
export type Tone = "ok" | "warn" | "crit" | "accent" | "muted";


/** Скачать файл с API (с токеном) и сохранить под именем. */
export async function downloadFile(url: string, name: string) {
  const r = await apiFetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const blob = await r.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export interface Person { id: number; name: string; initials: string }
export type IssueStatus = "open" | "in_progress" | "fixed" | "accepted";
export const ISSUE_STATUS: Record<IssueStatus, { label: string; tone: Tone }> = {
  open: { label: "Открыто", tone: "crit" },
  in_progress: { label: "В работе", tone: "warn" },
  fixed: { label: "Исправлено", tone: "accent" },
  accepted: { label: "Принято", tone: "ok" },
};
export const ROLE: Record<string, string> = { gip: "ГИП", engineer: "Инженер", viewer: "Наблюдатель" };
