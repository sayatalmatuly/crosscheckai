"use client";
import Link from "next/link";
import { useState } from "react";
import { AuthCard, Field } from "@/components/AuthCard";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";

export default function Forgot() {
  const { resetPassword } = useAuth();
  const t = useT();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await resetPassword(email); setSent(true); } catch (x) { setErr(t((x as Error).message)); } finally { setBusy(false); }
  };
  return (
    <AuthCard title={t("Восстановление пароля")} subtitle={t("Укажите почту или логин — пришлём ссылку для смены пароля на почту аккаунта")}
      footer={<Link href="/login" className="font-semibold text-accent2 hover:underline">{t("Вернуться ко входу")}</Link>}>
      {sent ? <p className="text-sm">{t("Если такой аккаунт есть, письмо со ссылкой уже отправлено на его почту.")}</p> : (
        <form onSubmit={submit} className="space-y-3">
          <Field label={t("Почта или логин")} type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required
            value={email} onChange={(e) => setEmail(e.target.value)} />
          {err && <p className="text-sm text-crit">{err}</p>}
          <button className="btn-primary w-full justify-center py-2.5" disabled={busy}>{t("Отправить ссылку")}</button>
        </form>
      )}
    </AuthCard>
  );
}
