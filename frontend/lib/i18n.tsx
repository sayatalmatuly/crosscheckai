"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DICT } from "./i18n-dict";

/* Языки интерфейса: русский (исходные строки), казахский, английский.
   Ключ перевода — сама русская строка: t("Проекты"). Чего нет в словаре — показывается по-русски. */

export type Lang = "ru" | "kk" | "en";
export const LANGS: { code: Lang; label: string; html: string }[] = [
  { code: "ru", label: "RU", html: "ru" },
  { code: "kk", label: "KZ", html: "kk" },
  { code: "en", label: "EN", html: "en" },
];
const KEY = "crosscheck-lang";
let currentLang: Lang = "ru";
export const getLang = () => currentLang;

export function translate(lang: Lang, s: string, vars?: Record<string, string | number>) {
  let out = lang === "ru" ? s : DICT[lang]?.[s] ?? s;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
  return out;
}

/** Перевод без хука: для любого места компонента. При смене языка дерево перерисовывается целиком. */
export const tr = (s: string, vars?: Record<string, string | number>) => translate(currentLang, s, vars);

/** Строки, которые присылает сервер: известные фразы переводятся, числа и имена сохраняются. */
export function trServer(s: string | null | undefined) {
  if (!s) return "";
  const m = s.match(/^(.*?)( · расхождений: (\d+))$/);
  if (m) return `${tr(m[1])} · ${tr("расхождений: {n}", { n: m[3] })}`;
  const fix = s.match(/^(исправить армирование на|исправить сечение на|добавить на чертёж) (.+)$/);
  if (fix) return tr(`${fix[1]} {x}`, { x: fix[2] });
  const bad = s.match(/^Расчёт не прочитан: (.+)$/);
  if (bad) return tr("Расчёт не прочитан: {e}", { e: bad[1] });
  const view = s.match(/^Чертёж раздела (.+) открыт для просмотра — сверка с расчётом выполняется для КЖ и КМ$/);
  if (view) return tr("Чертёж раздела {s} открыт для просмотра — сверка с расчётом выполняется для КЖ и КМ", { s: view[1] });
  const big = s.match(/^Файл больше (\d+) МБ — это лимит хранилища Supabase на один файл$/);
  if (big) return tr("Файл больше {n} МБ — это лимит хранилища Supabase на один файл", { n: big[1] });
  const st = s.match(/^Хранилище недоступно: (.+)$/);
  if (st) return tr("Хранилище недоступно: {e}", { e: st[1] });
  // проверки самого чертежа (размеры, марки, оси)
  const mk = s.match(/^Марка (.+) подписана по-разному$/);
  if (mk) return tr("Марка {name} подписана по-разному", { name: mk[1] });
  const dg = s.match(/^подписано (.+), а начерчено ≈ (.+) мм \(в масштабе соседних размеров той же цепочки\) — похоже, текст размера заменён вручную или элемент сдвинут$/);
  if (dg) return tr("подписано {a}, а начерчено ≈ {b} мм (в масштабе соседних размеров той же цепочки) — похоже, текст размера заменён вручную или элемент сдвинут", { a: dg[1], b: dg[2] });
  const ov = s.match(/^на размере вручную написано (.+), а по геометрии чертежа (.+)$/);
  if (ov) return tr("на размере вручную написано {a}, а по геометрии чертежа {b}", { a: ov[1], b: ov[2] });
  const ax = s.match(/^буква «(.+)» не используется для обозначения осей \(ГОСТ 21\.101, СПДС\)$/);
  if (ax) return tr("буква «{x}» не используется для обозначения осей (ГОСТ 21.101, СПДС)", { x: ax[1] });
  const mc = s.match(/^на листе (.+) и (.+) — у одной марки должны быть одни параметры$/);
  if (mc) return tr("на листе {a} и {b} — у одной марки должны быть одни параметры", { a: mc[1], b: mc[2] });
  const mf = s.match(/^исправить подпись на (.+) или дать элементу другую марку$/);
  if (mf) return tr("исправить подпись на {x} или дать элементу другую марку", { x: mf[1] });
  const loc = s.match(/^Ось (.+)$/);
  if (loc) return `${tr("Ось")} ${loc[1]}`;
  return tr(s);
}

interface I18n { lang: Lang; setLang(l: Lang): void; t(s: string, vars?: Record<string, string | number>): string }
const Ctx = createContext<I18n>({ lang: "ru", setLang: () => {}, t: (s, v) => translate("ru", s, v) });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("ru");
  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY) as Lang | null;
      if (saved && LANGS.some((l) => l.code === saved)) setLangState(saved);
    } catch {}
  }, []);
  currentLang = lang; // до отрисовки детей: tr() сразу отдаёт нужный язык
  useEffect(() => {
    document.documentElement.lang = LANGS.find((l) => l.code === lang)!.html;
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try { localStorage.setItem(KEY, l); } catch {}
  }, []);
  const t = useCallback((s: string, vars?: Record<string, string | number>) => translate(lang, s, vars), [lang]);
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  // key={lang}: всё дерево перерисовывается при смене языка, чтобы обновились и строки через tr()
  return <Ctx.Provider value={value}><LangRoot key={lang}>{children}</LangRoot></Ctx.Provider>;
}

function LangRoot({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export const useI18n = () => useContext(Ctx);
export const useT = () => useContext(Ctx).t;

export function LangSwitch({ className = "" }: { className?: string }) {
  const { lang, setLang } = useI18n();
  return (
    <div role="radiogroup" aria-label="Language" className={`inline-flex items-center rounded-lg border border-line bg-panel p-0.5 text-[11px] font-semibold backdrop-blur ${className}`}>
      {LANGS.map((l) => (
        <button key={l.code} role="radio" aria-checked={lang === l.code} onClick={() => setLang(l.code)}
          className={`h-6 min-w-[30px] rounded-md px-1.5 transition ${lang === l.code ? "bg-accent/20 text-fg" : "text-muted hover:text-fg"}`}>
          {l.label}
        </button>
      ))}
    </div>
  );
}
