"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "./supabase";

/* Вход: Supabase Auth (email + пароль), а пока ключей нет — демо-вход, который хранится в localStorage.
   Токен доступа нужен API-запросам: getAccessToken() отдаёт текущий. */

export interface AuthUser { id: string; email: string; name: string }
type Status = "loading" | "in" | "out";
interface AuthState {
  status: Status; user: AuthUser | null; mode: "supabase" | "demo";
  /** login — почта или логин (без @) */
  signIn(login: string, password: string): Promise<void>;
  signUp(email: string, password: string, name: string, username: string): Promise<{ needsConfirmation: boolean }>;
  /** login — почта или логин */
  resetPassword(login: string): Promise<void>;
  /** Смена почты в Supabase Auth: true — нужно подтверждение по письмам, false — уже сменена */
  changeEmail(email: string): Promise<boolean>;
  updatePassword(password: string): Promise<void>;
  signOut(): Promise<void>;
}

const DEMO_KEY = "crosscheck-demo-session";
let accessToken: string | null = null;
export const getAccessToken = () => accessToken;

const Ctx = createContext<AuthState | null>(null);

function readDemo(): AuthUser | null {
  try {
    const raw = localStorage.getItem(DEMO_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch { return null; }
}

const ERRORS: Record<string, string> = {
  "Invalid login credentials": "Неверная почта или пароль",
  "Email not confirmed": "Почта не подтверждена — откройте письмо от Supabase",
  "User already registered": "Пользователь с такой почтой уже есть",
};
const human = (e: { message?: string } | null) => (e?.message ? ERRORS[e.message] ?? e.message : "Ошибка входа");

const EMAIL_ERRORS: [RegExp, string][] = [
  [/already (been )?registered|already exists|email_exists/i, "Эта почта уже занята другим аккаунтом"],
  [/invalid|format/i, "Неверный формат почты"],
  [/rate limit|too many|security purposes/i, "Слишком много попыток. Подождите несколько минут"],
  [/same/i, "Это ваша текущая почта"],
];
const emailHuman = (e: { message?: string }) => EMAIL_ERRORS.find(([re]) => re.test(e.message ?? ""))?.[1] ?? e.message ?? "Не удалось сменить почту";

type SessionTokens = { access_token: string; refresh_token: string };
/** Запрос к публичным /api/auth/* (без токена). */
async function authApi<T>(path: string, body: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch { throw new Error("Нет связи с сервером проверки"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `Ошибка ${r.status}`);
  return j as T;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const mode = supabaseConfigured ? "supabase" : "demo";

  useEffect(() => {
    if (!supabase) {
      const u = readDemo();
      setUser(u); setStatus(u ? "in" : "out");
      return;
    }
    let lastUser: string | undefined;
    const apply = (session: Session | null) => {
      accessToken = session?.access_token ?? null;
      const u = session?.user;
      if (lastUser !== undefined && lastUser !== (u?.id ?? "")) window.dispatchEvent(new Event("crosscheck:signout")); // другой пользователь — чужой кэш не показываем
      lastUser = u?.id ?? "";
      setUser(u ? { id: u.id, email: u.email ?? "", name: (u.user_metadata?.full_name as string) || (u.email ?? "").split("@")[0] } : null);
      setStatus(u ? "in" : "out");
    };
    try { localStorage.removeItem(DEMO_KEY); } catch {} // демо-вход больше не нужен, когда подключён Supabase
    supabase.auth.getSession().then(({ data }) => apply(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => apply(session));
    return () => sub.subscription.unsubscribe();
  }, []);

  const signIn = useCallback(async (login: string, password: string) => {
    const value = login.trim();
    if (!supabase) {
      if (!value || !password) throw new Error("Введите почту или логин и пароль");
      const u = { id: "demo", email: value.includes("@") ? value : "", name: value.split("@")[0] };
      localStorage.setItem(DEMO_KEY, JSON.stringify(u));
      setUser(u); setStatus("in");
      return;
    }
    if (value.includes("@")) {
      const { error } = await supabase.auth.signInWithPassword({ email: value, password });
      if (error) throw new Error(human(error));
      return;
    }
    // логин: почту находит сервер, браузеру она не нужна
    const r = await authApi<{ session: SessionTokens }>("login", { login: value, password });
    const { error } = await supabase.auth.setSession(r.session);
    if (error) throw new Error(human(error));
  }, []);

  const signUp = useCallback(async (email: string, password: string, name: string, username: string) => {
    if (!supabase) {
      await signIn(email, password);
      return { needsConfirmation: false };
    }
    // через Django: он проверяет логин, создаёт пользователя в Supabase и сразу профиль с логином
    const r = await authApi<{ needs_confirmation: boolean; session?: SessionTokens | null }>("signup",
      { email: email.trim(), password, name: name.trim(), username: username.trim() });
    if (r.session) {
      const { error } = await supabase.auth.setSession(r.session);
      if (error) throw new Error(human(error));
    }
    return { needsConfirmation: !r.session };
  }, [signIn]);

  const resetPassword = useCallback(async (login: string) => {
    if (!supabase) throw new Error("Восстановление пароля работает после подключения Supabase");
    await authApi("recover", { login: login.trim() });  // ответ одинаковый, есть такой аккаунт или нет
  }, []);

  const changeEmail = useCallback(async (email: string) => {
    const value = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error("Неверный формат почты");
    if (!supabase) {  // демо: меняется только локально
      const u = readDemo();
      if (u) { const nu = { ...u, email: value }; localStorage.setItem(DEMO_KEY, JSON.stringify(nu)); setUser(nu); }
      return false;
    }
    const { data, error } = await supabase.auth.updateUser({ email: value }, { emailRedirectTo: `${window.location.origin}/profile` });
    if (error) throw new Error(emailHuman(error));
    // без подтверждения (выключено в Supabase) почта меняется сразу; иначе — после перехода по ссылке из письма
    if (data.user?.email?.toLowerCase() === value) { await supabase.auth.refreshSession(); return false; }
    return true;
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) throw new Error("Смена пароля работает после подключения Supabase");
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw new Error(human(error));
  }, []);

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
    try { localStorage.removeItem(DEMO_KEY); } catch {}
    accessToken = null;
    if (typeof window !== "undefined") window.dispatchEvent(new Event("crosscheck:signout")); // сброс кэша данных
    setUser(null); setStatus("out");
  }, []);

  const value = useMemo(() => ({ status, user, mode, signIn, signUp, resetPassword, changeEmail, updatePassword, signOut }) as AuthState,
    [status, user, mode, signIn, signUp, resetPassword, changeEmail, updatePassword, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth вне AuthProvider");
  return v;
}
