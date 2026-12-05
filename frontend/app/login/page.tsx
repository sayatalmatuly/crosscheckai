"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AuthCard, Field } from "@/components/AuthCard";
import { Loading } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";

function Login() {
  const { signIn, status } = useAuth();
  const t = useT();
  const router = useRouter();
  const next = useSearchParams().get("next") || "/dashboard";
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (status === "in") router.replace(next.startsWith("/") ? next : "/dashboard"); }, [status, next, router]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await signIn(login, password); } catch (x) { setErr(t((x as Error).message)); } finally { setBusy(false); }
  };
  return (
    <AuthCard title={t("Вход")} subtitle={t("Войдите, чтобы открыть дашборд проектов")}
      footer={<>{t("Нет аккаунта?")} <Link href="/signup" className="font-semibold text-accent2 hover:underline">{t("Зарегистрироваться")}</Link></>}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t("Почта или логин")} type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required
          value={login} onChange={(e) => setLogin(e.target.value)} />
        <Field label={t("Пароль")} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <p className="text-sm text-crit">{err}</p>}
        <button className="btn-primary w-full justify-center py-2.5" disabled={busy}>{busy ? t("Входим…") : t("Войти")}</button>
        <div className="text-right"><Link href="/forgot-password" className="text-xs text-muted hover:text-fg">{t("Забыли пароль?")}</Link></div>
      </form>
    </AuthCard>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Login /></Suspense>;
}
