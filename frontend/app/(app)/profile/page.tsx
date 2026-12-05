"use client";
import { tr, trServer } from "@/lib/i18n";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ArrowRight, AtSign, Building2, ChevronDown, ChevronRight, Globe, LayoutGrid, Mail, Monitor, Moon, Pencil, Phone, Sun, User } from "lucide-react";
import { fmtTime, send, STATUS, usePoll, type Me } from "@/lib/api";
import { BuildingArt } from "@/components/BuildingArt";
import { UsernameHint, useUsernameCheck } from "@/components/AuthCard";
import { useAuth } from "@/lib/auth";
import { Badge, Card, Loading, Offline, Thumb } from "@/components/ui";

/** Смена почты: с Supabase — через Supabase Auth (письма для подтверждения), в демо — сразу. */
function EmailRow({ email, onSaved }: { email: string; onSaved: () => void }) {
  const { changeEmail, mode } = useAuth();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (value.trim().toLowerCase() === email.toLowerCase()) { setMsg({ ok: false, text: tr("Это ваша текущая почта") }); return; }
    setBusy(true); setMsg(null);
    try {
      const pending = await changeEmail(value);
      if (mode === "demo") await send("/api/me", "PATCH", { email: value.trim().toLowerCase() });
      setMsg({ ok: true, text: pending
        ? tr("Письма для подтверждения отправлены на старую и новую почту. Почта сменится после перехода по ссылке.")
        : tr("Почта изменена") });
      setOpen(false); setValue(""); onSaved();
    } catch (x) { setMsg({ ok: false, text: tr((x as Error).message) }); } finally { setBusy(false); }
  };
  return (
    <div className="py-3 text-sm">
      <div className="flex items-center gap-3">
        <Mail size={17} className="text-muted" /><span className="flex-1 text-muted">{tr("Почта")}</span>
        <span>{email || "—"}</span>
        {!open && <button className="text-xs font-semibold text-accent2 hover:underline" onClick={() => { setOpen(true); setMsg(null); }}>{tr("Сменить")}</button>}
      </div>
      {open && (
        <form onSubmit={submit} className="mt-2 flex flex-wrap items-center justify-end gap-2">
          <input className="input max-w-xs py-1.5" type="email" required autoFocus placeholder={tr("Новая почта")} value={value} onChange={(e) => setValue(e.target.value)} />
          <button type="button" className="btn" onClick={() => setOpen(false)}>{tr("Отмена")}</button>
          <button className="btn-primary" disabled={busy}>{busy ? tr("Отправляем…") : tr("Сменить почту")}</button>
        </form>
      )}
      {msg && <p className={`mt-2 text-right text-xs ${msg.ok ? "text-ok" : "text-crit"}`}>{msg.text}</p>}
    </div>
  );
}

function OrganizationCard({ org, onSaved }: { org: Me["organization"]; onSaved: () => void }) {
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(org.name);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!edit) setName(org.name); }, [org.name, edit]);
  const save = async (body: Record<string, unknown>) => {
    setBusy(true);
    try { await send("/api/organization", "PATCH", body); onSaved(); } finally { setBusy(false); }
  };
  return (
    <section className="card card-glow p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-accent2">{tr("Организация")}</h2>
        {!edit && <button className="btn" onClick={() => setEdit(true)}><Pencil size={14} /> {tr("Изменить")}</button>}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-panel2"><Building2 size={22} /></span>
        {edit ? (
          <form className="flex flex-1 flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); await save({ name }); setEdit(false); }}>
            <input className="input min-w-0 flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder={tr(tr("Название бюро (можно оставить пустым)"))} autoFocus />
            <button type="button" className="btn" onClick={() => setEdit(false)}>{tr("Отмена")}</button>
            <button className="btn-primary" disabled={busy}>{tr("Сохранить")}</button>
          </form>
        ) : (
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{org.name || <span className="text-muted">{tr("Название не задано")}</span>}</div>
            <div className="text-xs text-muted">{org.specialization}</div>
          </div>
        )}
      </div>
      <div className="mt-4 flex items-center gap-3 border-t border-line pt-3 text-sm">
        <span className="flex-1">{tr("Показывать название бюро")}
          <span className="block text-xs text-muted">{tr("В приветствии на дашбордах и в профиле")}</span></span>
        <button role="switch" aria-label={tr(tr("Показывать название бюро"))} aria-checked={org.show_name} disabled={busy} onClick={() => save({ show_name: !org.show_name })}
          className={`relative h-6 w-11 shrink-0 rounded-full transition ${org.show_name ? "bg-accent" : "bg-line-strong"}`}>
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${org.show_name ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>
    </section>
  );
}

const TABS = [tr("Общие"), tr("Доступ и роли"), tr("Уведомления"), tr("Проекты"), tr("Безопасность")];

function Profile() {
  const { data, error, reload } = usePoll<Me>("/api/me", 5000);
  const params = useSearchParams();
  const [tab, setTab] = useState(0);
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState({ full_name: "", username: "", phone: "", position: "" });
  const [formErr, setFormErr] = useState("");
  const usernameCheck = useUsernameCheck(edit ? form.username : "", data?.profile.username ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (params.get("tab") === "settings") setTab(0); }, [params]);
  useEffect(() => {
    if (data && !edit) setForm({ full_name: data.profile.full_name, username: data.profile.username ?? "", phone: data.profile.phone, position: data.profile.position });
  }, [data, edit]);

  if (!data) return <><Offline message={error} /><Loading /></>;
  const { profile: p, organization: org } = data;
  const patch = async (body: Record<string, unknown>) => {
    // применяем сразу, не дожидаясь следующего опроса /api/me в оболочке
    const root = document.documentElement;
    if (typeof body.theme === "string") root.dataset.theme = body.theme;
    if (typeof body.animations === "boolean") root.dataset.anim = body.animations ? "on" : "off";
    setSaving(true);
    try { await send("/api/me", "PATCH", body); reload(); } finally { setSaving(false); }
  };

  return (
    <div className="space-y-5">
      <Offline message={error} />
      <div className="flex items-center gap-3 text-sm"><h1 className="text-2xl font-semibold">{tr("Профиль")}</h1><span className="text-muted">{tr("/ Настройки")}</span></div>

      <section className="card relative overflow-hidden">
        <BuildingArt className="pointer-events-none absolute right-0 top-0 h-full w-[55%]" />
        <div className="relative flex flex-wrap items-center gap-5 p-6">
          <div className="relative flex h-24 w-24 items-center justify-center rounded-2xl border border-line-strong bg-panel2 text-3xl font-semibold">
            {p.initials}<span className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full border-2 border-bg bg-accent" />
          </div>
          <div>
            <div className="text-2xl font-bold">{p.full_name}</div>
            <div className="mt-1 text-sm text-muted">{p.position}</div>
            {org.label && (
              <div className="mt-3 inline-flex items-center gap-2 rounded-xl border border-line-strong bg-panel2 px-3 py-1.5 text-xs">
                <Building2 size={14} />{org.label}<ChevronRight size={14} className="text-muted" />
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="flex flex-wrap gap-1">
        {TABS.map((t, i) => (
          <button key={t} onClick={() => setTab(i)}
            className={`rounded-xl px-4 py-2 text-sm transition ${tab === i ? "border border-accent/50 bg-accent/15 text-fg" : "border border-transparent text-muted hover:text-fg"}`}>{tr(t)}</button>
        ))}
      </div>

      {tab !== 0 ? (
        <section className="card px-6 py-12 text-center text-sm text-muted">{tr("Раздел «{name}» появится в следующих версиях.", { name: tr(TABS[tab]) })}</section>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <div className="space-y-5">
            <Card title={tr(tr("Основная информация"))} action={
              edit ? (
                <div className="flex gap-2">
                  <button className="btn" onClick={() => setEdit(false)}>{tr("Отмена")}</button>
                  <button className="btn-primary" disabled={saving || !!usernameCheck.error || usernameCheck.checking} onClick={async () => {
                    setFormErr("");
                    try { await patch(form); setEdit(false); } catch (x) { setFormErr(tr((x as Error).message)); }
                  }}>{tr("Сохранить")}</button>
                </div>
              ) : <button className="btn" onClick={() => setEdit(true)}><Pencil size={14} /> {tr("Редактировать")}</button>
            }>
              <div className="divide-y divide-line">
                {([[tr("Полное имя"), "full_name", User], [tr("Логин"), "username", AtSign], [tr("Должность"), "position", User], [tr("Телефон"), "phone", Phone]] as const).map(([label, key, Icon]) => (
                  <div key={key} className="flex items-center gap-3 py-3 text-sm">
                    <Icon size={17} className="text-muted" /><span className="flex-1 text-muted">{tr(label)}</span>
                    {edit ? (
                      <span className="flex max-w-xs flex-col items-end">
                        <input className="input py-1.5" value={form[key]} autoCapitalize={key === "username" ? "none" : undefined}
                          onChange={(e) => setForm({ ...form, [key]: key === "username" ? e.target.value.toLowerCase() : e.target.value })} />
                        {key === "username" && <UsernameHint check={usernameCheck} />}
                      </span>
                    ) : <span>{p[key] || "—"}</span>}
                  </div>
                ))}
                {formErr && <p className="py-2 text-right text-xs text-crit">{formErr}</p>}
                <EmailRow email={p.email} onSaved={reload} />
                <div className="flex items-center gap-3 py-3 text-sm">
                  <Globe size={17} className="text-muted" /><span className="flex-1 text-muted">{tr("Язык интерфейса")}</span>
                  <span className="flex items-center gap-1">{tr("Русский")} <ChevronDown size={14} className="text-muted" /></span>
                </div>
              </div>
            </Card>
            <Card title={tr(tr("Предпочтения интерфейса"))}>
              <div className="grid grid-cols-2 gap-3">
                {([["dark", tr("Тёмная"), Moon], ["light", tr("Светлая"), Sun]] as const).map(([k, l, Icon]) => (
                  <button key={k} onClick={() => patch({ theme: k })}
                    className={`flex items-center gap-3 rounded-xl border p-4 text-sm transition ${p.theme === k ? "border-accent bg-accent/10" : "border-line hover:border-line-strong"}`}>
                    <Icon size={20} /><span className="flex-1 text-left">{l}</span>
                    <span className={`h-4 w-4 rounded-full border-2 ${p.theme === k ? "border-accent bg-accent shadow-[inset_0_0_0_3px_var(--bg)]" : "border-line-strong"}`} />
                  </button>
                ))}
              </div>
              <div className="mt-3 divide-y divide-line">
                <div className="flex items-center gap-3 py-3 text-sm">
                  <LayoutGrid size={17} className="text-muted" /><span className="flex-1">{tr("Плотность интерфейса")}</span>
                  <select value={p.density} onChange={(e) => patch({ density: e.target.value })} className="rounded-lg bg-transparent text-muted outline-none">
                    <option value="comfortable" className="bg-bg">{tr("Комфортная")}</option><option value="compact" className="bg-bg">{tr("Компактная")}</option>
                  </select>
                </div>
                <div className="flex items-center gap-3 py-3 text-sm">
                  <Monitor size={17} className="text-muted" /><span className="flex-1">{tr("Анимации и переходы")}</span>
                  <button role="switch" aria-label={tr(tr("Анимации и переходы"))} aria-checked={p.animations} onClick={() => patch({ animations: !p.animations })}
                    className={`relative h-6 w-11 rounded-full transition ${p.animations ? "bg-accent" : "bg-line-strong"}`}>
                    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${p.animations ? "left-[22px]" : "left-0.5"}`} />
                  </button>
                </div>
              </div>
            </Card>
          </div>
          <div className="space-y-5">
            <OrganizationCard org={org} onSaved={reload} />
            <Card title={tr(tr("Активные проекты"))} action={<Link href="/projects" className="flex items-center gap-1 text-xs text-muted hover:text-fg">{tr("Все проекты")} <ArrowRight size={14} /></Link>}>
              <div className="space-y-1">
                {data.projects.map((pr) => (
                  <Link key={pr.id} href={`/projects/${pr.id}`} className="flex items-center gap-3 rounded-lg py-2 hover:bg-panel2">
                    <Thumb seed={pr.id} />
                    <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{pr.name}</div>
                      <div className="text-xs text-muted">{pr.sections.join(" · ")}</div></div>
                    <Badge tone={STATUS[pr.status].tone} dot>{tr(STATUS[pr.status].label)}</Badge>
                  </Link>
                ))}
              </div>
            </Card>
            <Card title={tr(tr("История активности"))}>
              <ol className="relative ml-1.5 border-l border-line">
                {data.activity.map((a) => (
                  <li key={a.id} className="relative flex items-center gap-3 py-2 pl-5 text-sm">
                    <span className="absolute -left-[5px] h-2.5 w-2.5 rounded-full bg-accent" />
                    <span className="flex-1">{trServer(a.action)} <span className="text-muted">{a.target || a.project}</span></span>
                    <span className="shrink-0 text-xs text-muted">{fmtTime(a.created_at)}</span>
                  </li>
                ))}
              </ol>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Profile /></Suspense>;
}
