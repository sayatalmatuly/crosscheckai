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
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") clearApiCache(); // после изменений не показываем старое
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
export type ProjectStatus = "ok" | "clean" | "remarks" | "risk" | "issues" | "pending";
export type Result = "ok" | "clean" | "warning" | "critical" | "error" | "convert" | "pending" | "nocheck" | "document";

export interface ProjectRow {
  id: number; name: string; city: string; sections: string[]; stage: string;
  phase: "work" | "review" | "done"; deadline: string | null; days_left: number | null;
  status: ProjectStatus; compliance: number | null; elements_ok: number; elements_total: number;
  issues: number; critical: number; drawings: number; checked: number; updated_at: string | null;
  is_demo: boolean; folder: string; illustrative?: boolean; can_delete?: boolean;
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
  details: { drawing?: Record<string, number>; calc?: Record<string, number>; illustrative?: boolean;
    /** лист PDF (номер страницы), на котором расхождение */ sheet?: number;
    /** с чем сравнивали, если не с расчётом: «По построению», «По СПДС»… */ basis?: string };
}
export interface ActivityRow {
  id: number; actor: string; initials: string; action: string; target: string;
  project: string; project_id: number | null; created_at: string;
}
export interface SeriesPoint { date: string; compliance: number | null; issues: number; critical: number }
export interface Me {
  profile: { id: number; full_name: string; initials: string; position: string; email: string; username: string; phone: string;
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
  /** x, y, высота, текст, слой и (необязательно) поворот в градусах против часовой */
  texts: ([number, number, number, string, string] | [number, number, number, string, string, number])[];
  bounds: [number, number, number, number];
  truncated?: boolean; space?: string; units?: number; page?: number; title?: string;
  axes?: { x: [string, number][]; y: [string, number][] };
}

// ---------------------------------------------------------------- ИИ-анализ PDF

export interface AiElement {
  mark: string; kind: "column" | "beam" | "slab" | "wall" | "foundation" | "truss" | "other";
  origin: "calculation" | "drawing" | "specification";
  b_mm: number | null; h_mm: number | null; length_mm: number | null; n_bars: number | null; d_bar_mm: number | null;
  concrete: string | null; steel: string | null; axis_x: string | null; axis_y: string | null; level_m: number | null;
  page: number; quote: string;
}
export interface AiExtract {
  document_type: string; summary: string;
  grid: { x: { name: string; offset_mm: number }[]; y: { name: string; offset_mm: number }[]; page: number | null };
  floors: number | null; floor_height_mm: number | null;
  levels: { name: string; value_m: number; page: number }[];
  loads: { name: string; value: number; unit: string; page: number }[];
  elements: AiElement[]; notes: string[];
}
export interface AiScene {
  title: string; description: string; assumptions: string[];
  objects: { kind: string; mark: string; x: number; y: number; z: number; sx: number; sy: number; sz: number;
    rotation_deg: number; material: string; issue: boolean; note: string }[];
  seconds?: number; model?: string; stale?: boolean; usage?: { input_tokens: number; output_tokens: number };
}
export interface AiState {
  available: boolean; model: string;
  extract: { data: AiExtract; seconds: number; model: string; pages_total: number | null; pages_sent: number | null;
    edited: boolean; usage: { input_tokens: number; output_tokens: number } } | null;
  scene: AiScene | null;
}

// ---------------------------------------------------------------- загрузка с автообновлением

const isLocalHost = () =>
  typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

/**
 * Общий для всех компонентов GET: одинаковые одновременные запросы (например, /api/me из оболочки
 * и со страницы профиля) объединяются, а свежий ответ (< 2 с) переиспользуется.
 */
const inflight = new Map<string, Promise<unknown>>();
const fresh = new Map<string, { t: number; data: unknown }>();
const FRESH_MS = 2000;
const CACHE_MAX = 60;

/** Последний ответ по адресу — показываем его сразу при возврате на вкладку, пока идёт обновление. */
function cached<T>(url: string | null): T | null {
  return url ? ((fresh.get(url)?.data as T | undefined) ?? null) : null;
}

/** Сбросить кэш ответов: после изменений (POST/PATCH/DELETE) и при выходе из аккаунта. */
export function clearApiCache() {
  fresh.clear();
}
if (typeof window !== "undefined") window.addEventListener("crosscheck:signout", clearApiCache);

/** Подгрузить данные заранее (наведение на пункт меню): переход потом откроется сразу с данными. */
export function prefetchApi(url: string) {
  const hit = fresh.get(url);
  if (hit && Date.now() - hit.t < 15000) return;
  getShared(url, false).catch(() => {});
}

async function getShared<T>(url: string, force: boolean): Promise<T> {
  const hit = fresh.get(url);
  if (!force && hit && Date.now() - hit.t < FRESH_MS) return hit.data as T;
  let p = inflight.get(url);
  if (!p) {
    p = (async () => {
      const r = await apiFetch(url);
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      fresh.delete(url); // порядок вставки = давность использования
      fresh.set(url, { t: Date.now(), data: j });
      if (fresh.size > CACHE_MAX) fresh.delete(fresh.keys().next().value as string);
      return j;
    })().finally(() => inflight.delete(url));
    inflight.set(url, p);
  }
  return p as Promise<T>;
}

/**
 * Данные с автообновлением. Опрос идёт только на видимой вкладке; в облаке не чаще раза в 10 с
 * (каждый запрос — вызов функции Vercel и соединение с базой).
 */
export function usePoll<T>(url: string | null, ms = 3000) {
  const urlRef = useRef(url);
  urlRef.current = url;
  // сразу — прошлый ответ по этому адресу (если был), потом свежий
  const [state, setState] = useState<{ url: string | null; data: T | null }>(() => ({ url, data: cached<T>(url) }));
  // при смене адреса (другая версия проверки и т.п.) — кэш нового, иначе прежние данные до ответа, как раньше
  const data = state.url === url ? state.data : (cached<T>(url) ?? state.data);
  const setData = useCallback((d: T) => setState({ url: urlRef.current, data: d }), []);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const forceRef = useRef(false);

  useEffect(() => {
    if (!url) return;
    const every = isLocalHost() ? ms : Math.max(ms, 10000);
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => { clearTimeout(timer); if (alive) timer = setTimeout(load, every); };
    const load = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return schedule();
      const force = forceRef.current;
      forceRef.current = false;
      try {
        const j = await getShared<T>(url, force);
        if (alive && urlRef.current === url) { setData(j); setError(null); }
      } catch {
        if (alive) setError(offlineMessage());
      } finally {
        schedule();
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible") { clearTimeout(timer); load(); } };
    document.addEventListener("visibilitychange", onVisible);
    load();
    return () => { alive = false; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [url, ms, nonce, setData]);

  const reload = useCallback(() => { forceRef.current = true; setNonce((n) => n + 1); }, []);
  return { data, error, reload };
}

/** Текст ошибки связи: локально — подсказка про Django на порту 8000, в облаке — про /api/health. */
export function offlineMessage() {
  return isLocalHost()
    ? tr("Нет связи с сервером проверки (Django, порт 8000)")
    : tr("Нет связи с сервером проверки. Проверьте /api/health и переменные окружения в Vercel");
}

export type UploadResult = { saved: string[]; checks: { issues: number; error: string }[] };

/** PUT файла по подписанной ссылке Storage с прогрессом (XHR — у fetch нет прогресса отправки). */
function putWithProgress(url: string, file: File, onProgress?: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    x.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    x.setRequestHeader("x-upsert", "true");
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve();
      // текст ошибки Supabase Storage: {"statusCode","error","message"}
      let detail = "";
      try { const j = JSON.parse(x.responseText); detail = j.message || j.error || ""; } catch { detail = x.responseText.slice(0, 160); }
      if (x.status === 413 || /maximum allowed size|too large/i.test(detail))
        return reject(new Error(tr("Файл больше лимита хранилища на один файл")));
      reject(new Error(`${tr("Хранилище отклонило файл")}: ${x.status}${detail ? ` — ${detail}` : ""}`));
    };
    x.onerror = () => reject(new Error(tr("Не удалось загрузить файл в хранилище")));
    x.send(file);
  });
}

/**
 * Загрузка файлов проекта. В облаке файл идёт напрямую в Supabase Storage (минуя лимит 4,5 МБ
 * функций Vercel), затем Django проверяет его; локально — обычная multipart-форма.
 */
export async function uploadProjectFiles(projectId: number | string, files: { drawing?: File; calc?: File },
                                         onProgress?: (pct: number, name: string) => void): Promise<UploadResult> {
  const list = (["drawing", "calc"] as const).flatMap((k) => (files[k] ? [[k, files[k]!] as const] : []));
  const first = list[0];
  if (!first) return { saved: [], checks: [] };
  const sign = await send<{ mode: string; upload_url?: string; name?: string; limit_mb?: number }>("/api/uploads/sign", "POST",
    { project_id: projectId, kind: first[0], filename: first[1].name, size: first[1].size });
  if (sign.mode !== "supabase") {
    const fd = new FormData();
    for (const [k, f] of list) fd.append(k, f);
    return send<UploadResult>(`/api/projects/${projectId}/upload`, "POST", fd);
  }
  const out: UploadResult = { saved: [], checks: [] };
  for (const [i, [kind, f]] of list.entries()) {
    const s = i === 0 ? sign : await send<{ upload_url: string; name: string }>("/api/uploads/sign", "POST",
      { project_id: projectId, kind, filename: f.name, size: f.size });
    await putWithProgress(s.upload_url!, f, (pct) => onProgress?.(pct, f.name));
    const r = await send<UploadResult>("/api/uploads/complete", "POST", { project_id: projectId, name: s.name });
    out.saved.push(...r.saved);
    out.checks.push(...r.checks);
  }
  return out;
}

export async function send<T = unknown>(url: string, method: string, body?: unknown): Promise<T> {
  if (method !== "GET") fresh.clear();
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
  clean: { label: "Без ошибок", tone: "ok" },
  remarks: { label: "Замечания", tone: "warn" },
  risk: { label: "Риск", tone: "warn" },
  issues: { label: "Расхождения", tone: "crit" },
  pending: { label: "Нет сверки", tone: "muted" },
};
export const RESULT: Record<Result, { label: string; tone: Tone }> = {
  ok: { label: "Соответствует", tone: "ok" },
  clean: { label: "Ошибки не найдены", tone: "ok" },
  warning: { label: "Замечания", tone: "warn" },
  critical: { label: "Расхождение", tone: "crit" },
  error: { label: "Ошибка чтения", tone: "warn" },
  convert: { label: "Нужна конвертация", tone: "warn" },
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
