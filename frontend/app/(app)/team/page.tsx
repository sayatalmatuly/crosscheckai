"use client";
import { useState } from "react";
import { Copy, Mail, Trash2, UserPlus, Users } from "lucide-react";
import { fmtTime, ROLE, send, usePoll, type ActivityRow } from "@/lib/api";
import { tr, trServer } from "@/lib/i18n";
import { Avatar, Badge, Card, Empty, Kpi, Loading, Offline } from "@/components/ui";

interface Member {
  id: number; full_name: string; initials: string; email: string; position: string; role: string; is_demo: boolean;
  is_me: boolean; linked: boolean; open_issues: number; actions: number;
  last: { action: string; target: string; created_at: string } | null;
}
interface Invite { id: number; email: string; full_name: string; role: string; status: "pending" | "sent" | "accepted"; error: string; created_at: string }
interface Team { members: Member[]; invites: Invite[]; unassigned: number; activity: ActivityRow[]; can_email: boolean }

export default function TeamPage() {
  const { data, error, reload } = usePoll<Team>("/api/team", 6000);
  const [form, setForm] = useState({ email: "", full_name: "", role: "engineer" });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; link?: string } | null>(null);

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setResult(null);
    try {
      const r = await send<{ status: string; error: string; link: string }>("/api/team/invite", "POST", { ...form, origin: window.location.origin });
      setResult(r.status === "sent" ? { ok: true, text: tr("Письмо-приглашение отправлено через Supabase") }
        : { ok: !r.error, text: r.error || tr("Приглашение создано. Отправьте человеку ссылку на регистрацию — после входа с этой почтой он попадёт в команду."), link: r.link });
      setForm({ email: "", full_name: "", role: "engineer" });
      reload();
    } catch (x) { setResult({ ok: false, text: (x as Error).message }); } finally { setBusy(false); }
  };
  const setRole = async (id: number, role: string) => { await send(`/api/team/${id}`, "PATCH", { role }); reload(); };
  const remove = async (m: Member) => {
    if (!confirm(tr("Удалить участника «{name}» из команды?", { name: m.full_name }))) return;
    await send(`/api/team/${m.id}`, "DELETE"); reload();
  };

  if (!data) return <><Offline message={error} /><Loading /></>;
  const maxLoad = Math.max(1, ...data.members.map((m) => m.open_issues));
  const assigned = data.members.reduce((s, m) => s + m.open_issues, 0);
  return (
    <div className="space-y-5">
      <Offline message={error} />
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{tr("Команда")}</h1>
        <p className="mt-1 text-sm text-muted">{tr("Участники бюро, роли и кто какие расхождения исправляет")}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={<Users size={22} />} value={data.members.length} label={tr("Участников")} />
        <Kpi icon={<UserPlus size={22} />} value={data.invites.filter((i) => i.status !== "accepted").length} label={tr("Приглашений ждут ответа")} />
        <Kpi icon={<Users size={22} />} value={assigned} label={tr("Открытых расхождений назначено")} tone="warn" />
        <Kpi icon={<Users size={22} />} value={data.unassigned} label={tr("Без ответственного")} tone="crit" href="/checks" />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section className="card">
          <header className="px-5 pt-4 pb-2"><h2 className="text-[15px] font-semibold">{tr("Участники")}</h2></header>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px]">
              <thead><tr>
                <th className="th pl-5">{tr("Имя")}</th><th className="th">{tr("Роль")}</th><th className="th">{tr("Открытые расхождения")}</th>
                <th className="th">{tr("Последняя активность")}</th><th className="th pr-5" />
              </tr></thead>
              <tbody>
                {data.members.map((m) => (
                  <tr key={m.id}>
                    <td className="td pl-5">
                      <div className="flex items-center gap-3">
                        <Avatar initials={m.initials} size={34} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 font-semibold">{m.full_name}
                            {m.is_me && <span className="text-xs font-normal text-accent2">{tr("это вы")}</span>}
                            {m.is_demo && <span className="rounded border border-line-strong px-1 text-[10px] font-normal text-muted">{tr("демо")}</span>}
                          </div>
                          <div className="truncate text-xs text-muted">{m.position || "—"}{m.email && ` · ${m.email}`}</div>
                        </div>
                      </div>
                    </td>
                    <td className="td">
                      <select className="rounded-lg border border-line-strong bg-panel2 px-2 py-1 text-sm" value={m.role} onChange={(e) => setRole(m.id, e.target.value)}>
                        {Object.entries(ROLE).map(([k, l]) => <option key={k} value={k} className="bg-bg">{tr(l)}</option>)}
                      </select>
                    </td>
                    <td className="td w-32">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
                          <div className="h-full rounded-full bg-warn" style={{ width: `${(100 * m.open_issues) / maxLoad}%` }} />
                        </div>
                        <span className="w-6 text-right font-semibold">{m.open_issues}</span>
                      </div>
                    </td>
                    <td className="td max-w-[180px] text-sm">
                      {m.last ? <><div className="truncate">{trServer(m.last.action)}</div><div className="text-xs text-muted">{fmtTime(m.last.created_at)}</div></> : <span className="text-muted">—</span>}
                    </td>
                    <td className="td pr-5 text-right">
                      {!m.is_me && <button onClick={() => remove(m)} className="rounded-lg p-1.5 text-muted hover:bg-crit/10 hover:text-crit" aria-label={tr("Удалить")}><Trash2 size={15} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="px-5 py-3 text-xs text-muted">{tr("Назначить ответственного за расхождение можно на странице чертежа, в карточке расхождения.")}</p>
        </section>

        <div className="space-y-5">
          <Card title={tr("Пригласить в бюро")}>
            <form onSubmit={invite} className="space-y-3">
              <input className="input" type="email" required placeholder={tr("Почта")} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <input className="input" placeholder={tr("Имя и фамилия")} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
              <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {Object.entries(ROLE).map(([k, l]) => <option key={k} value={k} className="bg-bg">{tr(l)}</option>)}
              </select>
              <button className="btn-primary w-full justify-center" disabled={busy}><Mail size={15} /> {tr("Пригласить")}</button>
              <p className="text-[11px] text-muted">{data.can_email ? tr("Письмо отправит Supabase.") : tr("Supabase не настроен для писем — будет создана ссылка для регистрации.")}</p>
            </form>
            {result && (
              <div className={`mt-3 rounded-xl border px-3 py-2 text-xs ${result.ok ? "border-ok/40 text-ok" : "border-crit/40 text-crit"}`}>
                {result.text}
                {result.link && (
                  <button type="button" onClick={() => navigator.clipboard?.writeText(result.link!)} className="mt-2 flex w-full items-center gap-2 rounded-lg border border-line-strong bg-panel2 px-2 py-1.5 text-left text-fg">
                    <Copy size={13} /> <span className="truncate">{result.link}</span>
                  </button>
                )}
              </div>
            )}
            {!!data.invites.length && (
              <div className="mt-4 divide-y divide-line border-t border-line text-sm">
                {data.invites.slice(0, 6).map((i) => (
                  <div key={i.id} className="flex items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 truncate">{i.full_name || i.email}<span className="block truncate text-xs text-muted">{i.email} · {tr(ROLE[i.role] ?? i.role)}</span></span>
                    <Badge tone={i.status === "sent" ? "accent" : i.status === "accepted" ? "ok" : "muted"}>
                      {tr({ pending: "Ожидает", sent: "Отправлено", accepted: "Принято" }[i.status])}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title={tr("Лента активности")}>
            <div className="space-y-2.5">
              {data.activity.map((a) => (
                <div key={a.id} className="flex items-start gap-3 text-sm">
                  <Avatar initials={a.initials} size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate"><span className="font-medium">{a.actor}</span> <span className="text-muted">— {trServer(a.action)}</span></div>
                    <div className="truncate text-xs text-muted">{[a.target, a.project].filter(Boolean).join(" · ")}</div>
                  </div>
                  <span className="shrink-0 text-xs text-muted">{fmtTime(a.created_at)}</span>
                </div>
              ))}
              {!data.activity.length && <Empty>{tr("Пока пусто")}</Empty>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
