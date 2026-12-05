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
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string, name: string): Promise<{ needsConfirmation: boolean }>;
  resetPassword(email: string): Promise<void>;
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
    const apply = (session: Session | null) => {
      accessToken = session?.access_token ?? null;
      const u = session?.user;
      setUser(u ? { id: u.id, email: u.email ?? "", name: (u.user_metadata?.full_name as string) || (u.email ?? "").split("@")[0] } : null);
      setStatus(u ? "in" : "out");
    };
    try { localStorage.removeItem(DEMO_KEY); } catch {} // демо-вход больше не нужен, когда подключён Supabase
    supabase.auth.getSession().then(({ data }) => apply(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => apply(session));
    return () => sub.subscription.unsubscribe();
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) {
      if (!email.trim() || !password) throw new Error("Введите почту и пароль");
      const u = { id: "demo", email: email.trim(), name: email.trim().split("@")[0] };
      localStorage.setItem(DEMO_KEY, JSON.stringify(u));
      setUser(u); setStatus("in");
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw new Error(human(error));
  }, []);

  const signUp = useCallback(async (email: string, password: string, name: string) => {
    if (!supabase) {
      await signIn(email, password);
      return { needsConfirmation: false };
    }
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(), password,
      options: { data: { full_name: name.trim() }, emailRedirectTo: `${window.location.origin}/dashboard` },
    });
    if (error) throw new Error(human(error));
    return { needsConfirmation: !data.session };
  }, [signIn]);

  const resetPassword = useCallback(async (email: string) => {
    if (!supabase) throw new Error("Восстановление пароля работает после подключения Supabase");
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` });
    if (error) throw new Error(human(error));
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
    setUser(null); setStatus("out");
  }, []);

  const value = useMemo(() => ({ status, user, mode, signIn, signUp, resetPassword, updatePassword, signOut }) as AuthState,
    [status, user, mode, signIn, signUp, resetPassword, updatePassword, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth вне AuthProvider");
  return v;
}
