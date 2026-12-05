"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { Logo } from "./Shell";
import { LangSwitch, tr, useT } from "@/lib/i18n";
import { supabaseConfigured } from "@/lib/supabase";

export function AuthCard({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between px-6 py-5">
        <Logo href="/" />
        <LangSwitch />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-sm">
          <section className="card p-6">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
            <div className="mt-5">{children}</div>
          </section>
          {!supabaseConfigured && (
            <p className="mt-4 flex gap-2 rounded-xl border border-warn/30 bg-warn/[0.06] px-3 py-2.5 text-xs text-warn">
              <Info size={14} className="mt-0.5 shrink-0" />
              {t("Supabase не настроен: включён демо-режим. Вход сохраняется только в этом браузере, пароль не проверяется.")}
            </p>
          )}
          {footer && <div className="mt-4 text-center text-sm text-muted">{footer}</div>}
          <div className="mt-6 text-center text-xs text-muted"><Link href="/" className="hover:text-fg">← {t("На главную")}</Link></div>
        </div>
      </main>
    </div>
  );
}

export function Field({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-xs font-medium text-muted">
      {label}
      <input className="input mt-1" {...props} />
    </label>
  );
}

const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;

/** Проверка логина на лету: формат сразу, занятость — запросом к серверу через 400 мс после ввода. */
export function useUsernameCheck(value: string, current = "") {
  const [state, setState] = useState<{ checking: boolean; ok: boolean; error: string | null }>({ checking: false, ok: false, error: null });
  useEffect(() => {
    const u = value.trim().toLowerCase();
    if (!u || u === current) { setState({ checking: false, ok: false, error: null }); return; }
    if (!USERNAME_RE.test(u)) {
      setState({ checking: false, ok: false, error: "Логин: 3–30 символов — латиница, цифры, точка, дефис, подчёркивание" });
      return;
    }
    if (!supabaseConfigured) { setState({ checking: false, ok: true, error: null }); return; }
    setState({ checking: true, ok: false, error: null });
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/auth/username-available?u=${encodeURIComponent(u)}`);
        const j = await r.json();
        if (alive) setState({ checking: false, ok: !!j.available, error: j.available ? null : j.error ?? "Этот логин занят" });
      } catch { if (alive) setState({ checking: false, ok: false, error: null }); }
    }, 400);
    return () => { alive = false; clearTimeout(timer); };
  }, [value, current]);
  return state;
}

export function UsernameHint({ check }: { check: ReturnType<typeof useUsernameCheck> }) {
  if (check.checking) return <p className="mt-1 text-xs text-muted">{tr("Проверяем…")}</p>;
  if (check.error) return <p className="mt-1 text-xs text-crit">{tr(check.error)}</p>;
  if (check.ok) return <p className="mt-1 text-xs text-ok">{tr("Логин свободен")}</p>;
  return null;
}
