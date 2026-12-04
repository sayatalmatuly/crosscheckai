"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Logo } from "./Shell";
import { LangSwitch, useT } from "@/lib/i18n";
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
