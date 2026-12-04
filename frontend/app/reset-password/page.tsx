"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, Field } from "@/components/AuthCard";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";

/** Сюда ведёт ссылка из письма Supabase: сессия восстановления уже открыта, задаём новый пароль. */
export default function ResetPassword() {
  const { updatePassword, status } = useAuth();
  const t = useT();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) { setErr(t("Пароль — не короче 8 символов")); return; }
    setBusy(true); setErr("");
    try { await updatePassword(password); router.replace("/dashboard"); } catch (x) { setErr(t((x as Error).message)); } finally { setBusy(false); }
  };
  return (
    <AuthCard title={t("Новый пароль")} subtitle={status === "in" ? t("Придумайте новый пароль для входа") : t("Откройте эту страницу по ссылке из письма")}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t("Новый пароль")} type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <p className="text-sm text-crit">{err}</p>}
        <button className="btn-primary w-full justify-center py-2.5" disabled={busy || status !== "in"}>{t("Сохранить пароль")}</button>
      </form>
    </AuthCard>
  );
}
