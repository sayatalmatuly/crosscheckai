"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AuthCard, Field, UsernameHint, useUsernameCheck } from "@/components/AuthCard";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";

function SignUp() {
  const { signUp, status } = useAuth();
  const t = useT();
  const router = useRouter();
  const invited = useSearchParams().get("email") ?? "";  // ссылка-приглашение из раздела «Команда»
  const [form, setForm] = useState({ name: "", username: "", email: invited, password: "" });
  const check = useUsernameCheck(form.username);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState(false);
  useEffect(() => { if (status === "in") router.replace("/dashboard"); }, [status, router]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.password.length < 8) { setErr(t("Пароль — не короче 8 символов")); return; }
    if (check.error) { setErr(t(check.error)); return; }
    setBusy(true); setErr("");
    try {
      const r = await signUp(form.email, form.password, form.name, form.username);
      if (r.needsConfirmation) setSent(true);
    } catch (x) { setErr(t((x as Error).message)); } finally { setBusy(false); }
  };
  return (
    <AuthCard title={t("Регистрация")} subtitle={t("Аккаунт для сотрудника проектного бюро")}
      footer={<>{t("Уже есть аккаунт?")} <Link href="/login" className="font-semibold text-accent2 hover:underline">{t("Войти")}</Link></>}>
      {sent ? (
        <p className="text-sm">{t("Мы отправили письмо на {email}. Откройте ссылку из письма, чтобы подтвердить почту и войти.", { email: form.email })}</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label={t("Имя и фамилия")} autoComplete="name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <div>
            <Field label={t("Логин")} autoComplete="username" autoCapitalize="none" spellCheck={false} required minLength={3} maxLength={30}
              placeholder="ivanov" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })} />
            <UsernameHint check={check} />
          </div>
          <Field label={t("Почта")} type="email" autoComplete="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Field label={t("Пароль")} type="password" autoComplete="new-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          {err && <p className="text-sm text-crit">{err}</p>}
          <button className="btn-primary w-full justify-center py-2.5" disabled={busy}>{busy ? t("Создаём…") : t("Создать аккаунт")}</button>
        </form>
      )}
    </AuthCard>
  );
}

export default function Page() {
  return <Suspense fallback={null}><SignUp /></Suspense>;
}
