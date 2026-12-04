"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ArrowRight, Building2, ChevronDown, ChevronRight, Globe, LayoutGrid, Mail, Monitor, Moon, Pencil, Phone, Repeat, Sun, User } from "lucide-react";
import { fmtTime, send, STATUS, usePoll, type Me } from "@/lib/api";
import { BuildingArt } from "@/components/BuildingArt";
import { Badge, Card, Loading, Offline, Thumb } from "@/components/ui";

const TABS = ["Общие", "Доступ и роли", "Уведомления", "Проекты", "Безопасность"];

function Profile() {
  const { data, error, reload } = usePoll<Me>("/api/me", 5000);
  const params = useSearchParams();
  const [tab, setTab] = useState(0);
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState({ full_name: "", email: "", phone: "", position: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (params.get("tab") === "settings") setTab(0); }, [params]);
  useEffect(() => {
    if (data && !edit) setForm({ full_name: data.profile.full_name, email: data.profile.email, phone: data.profile.phone, position: data.profile.position });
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
      <div className="flex items-center gap-3 text-sm"><h1 className="text-2xl font-semibold">Профиль</h1><span className="text-muted">/ Настройки</span></div>

      <section className="card relative overflow-hidden">
        <BuildingArt className="pointer-events-none absolute right-0 top-0 h-full w-[55%]" />
        <div className="relative flex flex-wrap items-center gap-5 p-6">
          <div className="relative flex h-24 w-24 items-center justify-center rounded-2xl border border-line-strong bg-panel2 text-3xl font-semibold">
            {p.initials}<span className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full border-2 border-bg bg-accent" />
          </div>
          <div>
            <div className="text-2xl font-semibold">{p.full_name}</div>
            <div className="mt-1 text-sm text-muted">{p.position}</div>
            <div className="mt-3 inline-flex items-center gap-2 rounded-xl border border-line-strong bg-panel2 px-3 py-1.5 text-xs">
              <Building2 size={14} />{org.name}<ChevronRight size={14} className="text-muted" />
            </div>
          </div>
        </div>
      </section>

      <div className="flex flex-wrap gap-1">
        {TABS.map((t, i) => (
          <button key={t} onClick={() => setTab(i)}
            className={`rounded-xl px-4 py-2 text-sm transition ${tab === i ? "border border-accent/50 bg-accent/15 text-fg" : "border border-transparent text-muted hover:text-fg"}`}>{t}</button>
        ))}
      </div>

      {tab !== 0 ? (
        <section className="card px-6 py-12 text-center text-sm text-muted">Раздел «{TABS[tab]}» появится вместе с авторизацией пользователей.</section>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <div className="space-y-5">
            <Card title="Основная информация" action={
              edit ? (
                <div className="flex gap-2">
                  <button className="btn" onClick={() => setEdit(false)}>Отмена</button>
                  <button className="btn-primary" disabled={saving} onClick={async () => { await patch(form); setEdit(false); }}>Сохранить</button>
                </div>
              ) : <button className="btn" onClick={() => setEdit(true)}><Pencil size={14} /> Редактировать</button>
            }>
              <div className="divide-y divide-line">
                {([["Полное имя", "full_name", User], ["Должность", "position", User], ["Почта", "email", Mail], ["Телефон", "phone", Phone]] as const).map(([label, key, Icon]) => (
                  <div key={key} className="flex items-center gap-3 py-3 text-sm">
                    <Icon size={17} className="text-muted" /><span className="flex-1 text-muted">{label}</span>
                    {edit ? <input className="input max-w-xs py-1.5" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                      : <span>{p[key] || "—"}</span>}
                  </div>
                ))}
                <div className="flex items-center gap-3 py-3 text-sm">
                  <Globe size={17} className="text-muted" /><span className="flex-1 text-muted">Язык интерфейса</span>
                  <span className="flex items-center gap-1">Русский <ChevronDown size={14} className="text-muted" /></span>
                </div>
              </div>
            </Card>
            <Card title="Предпочтения интерфейса">
              <div className="grid grid-cols-2 gap-3">
                {([["dark", "Тёмная", Moon], ["light", "Светлая", Sun]] as const).map(([k, l, Icon]) => (
                  <button key={k} onClick={() => patch({ theme: k })}
                    className={`flex items-center gap-3 rounded-xl border p-4 text-sm transition ${p.theme === k ? "border-accent bg-accent/10" : "border-line hover:border-line-strong"}`}>
                    <Icon size={20} /><span className="flex-1 text-left">{l}</span>
                    <span className={`h-4 w-4 rounded-full border-2 ${p.theme === k ? "border-accent bg-accent shadow-[inset_0_0_0_3px_var(--bg)]" : "border-line-strong"}`} />
                  </button>
                ))}
              </div>
              <div className="mt-3 divide-y divide-line">
                <div className="flex items-center gap-3 py-3 text-sm">
                  <LayoutGrid size={17} className="text-muted" /><span className="flex-1">Плотность интерфейса</span>
                  <select value={p.density} onChange={(e) => patch({ density: e.target.value })} className="rounded-lg bg-transparent text-muted outline-none">
                    <option value="comfortable" className="bg-bg">Комфортная</option><option value="compact" className="bg-bg">Компактная</option>
                  </select>
                </div>
                <div className="flex items-center gap-3 py-3 text-sm">
                  <Monitor size={17} className="text-muted" /><span className="flex-1">Анимации и переходы</span>
                  <button role="switch" aria-checked={p.animations} onClick={() => patch({ animations: !p.animations })}
                    className={`relative h-6 w-11 rounded-full transition ${p.animations ? "bg-accent" : "bg-line-strong"}`}>
                    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${p.animations ? "left-[22px]" : "left-0.5"}`} />
                  </button>
                </div>
              </div>
            </Card>
          </div>
          <div className="space-y-5">
            <section className="card card-glow p-5">
              <h2 className="text-[15px] font-semibold text-accent2">Организация</h2>
              <div className="mt-3 flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-line-strong bg-panel2"><Building2 size={22} /></span>
                <div className="flex-1"><div className="font-medium">{org.name}</div><div className="text-xs text-muted">{org.specialization}</div></div>
                <Link href="/projects" className="btn"><Repeat size={14} /> Открыть</Link>
              </div>
            </section>
            <Card title="Активные проекты" action={<Link href="/projects" className="flex items-center gap-1 text-xs text-muted hover:text-fg">Все проекты <ArrowRight size={14} /></Link>}>
              <div className="space-y-1">
                {data.projects.map((pr) => (
                  <Link key={pr.id} href={`/projects/${pr.id}`} className="flex items-center gap-3 rounded-lg py-2 hover:bg-panel2">
                    <Thumb seed={pr.id} />
                    <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{pr.name}</div>
                      <div className="text-xs text-muted">{pr.sections.join(" · ")}</div></div>
                    <Badge tone={STATUS[pr.status].tone} dot>{STATUS[pr.status].label}</Badge>
                  </Link>
                ))}
              </div>
            </Card>
            <Card title="История активности">
              <ol className="relative ml-1.5 border-l border-line">
                {data.activity.map((a) => (
                  <li key={a.id} className="relative flex items-center gap-3 py-2 pl-5 text-sm">
                    <span className="absolute -left-[5px] h-2.5 w-2.5 rounded-full bg-accent" />
                    <span className="flex-1">{a.action} <span className="text-muted">{a.target || a.project}</span></span>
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
