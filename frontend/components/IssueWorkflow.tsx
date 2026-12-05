"use client";
import { useEffect, useState } from "react";
import { fmtTime, ISSUE_STATUS, send, usePoll, type IssueRow, type IssueStatus } from "@/lib/api";
import { tr } from "@/lib/i18n";

interface Event { id: number; kind: "status" | "assign" | "comment"; value_from: string; value_to: string; created_at: string; actor: string }

/** Ответственный и статус расхождения + история изменений (переживает повторные проверки). */
export function IssueWorkflow({ issue, onChanged }: { issue: IssueRow; onChanged: () => void }) {
  const { data: team } = usePoll<{ members: { id: number; full_name: string }[] }>("/api/team", 60000);
  const [events, setEvents] = useState<Event[]>([]);
  const [busy, setBusy] = useState(false);
  const load = () => send<{ events: Event[] }>(`/api/issues/${issue.id}`, "GET").then((r) => setEvents(r.events)).catch(() => {});
  useEffect(() => { load(); }, [issue.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = async (body: Record<string, unknown>) => {
    setBusy(true);
    try { const r = await send<{ events: Event[] }>(`/api/issues/${issue.id}`, "PATCH", body); setEvents(r.events); onChanged(); }
    finally { setBusy(false); }
  };
  const statusLabel = (s: string) => tr(ISSUE_STATUS[s as IssueStatus]?.label ?? s);
  const cur = issue.status ?? "open";
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-line bg-panel2 p-3 text-sm">
      <label className="block text-xs font-medium text-muted">{tr("Ответственный")}
        <select className="input mt-1 py-1.5" disabled={busy} value={issue.assignee?.id ?? ""}
          onChange={(e) => patch({ assignee_id: e.target.value ? Number(e.target.value) : null })}>
          <option value="" className="bg-bg">— {tr("не назначен")} —</option>
          {team?.members.map((m) => <option key={m.id} value={m.id} className="bg-bg">{m.full_name}</option>)}
        </select>
      </label>
      <div>
        <div className="mb-1 text-xs font-medium text-muted">{tr("Статус")}</div>
        <div className="grid grid-cols-2 gap-1">
          {(Object.keys(ISSUE_STATUS) as IssueStatus[]).map((s) => (
            <button key={s} disabled={busy} onClick={() => s !== cur && patch({ status: s })}
              className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${s === cur
                ? { open: "border-crit/50 bg-crit/10 text-crit", in_progress: "border-warn/50 bg-warn/10 text-warn",
                    fixed: "border-accent/50 bg-accent/10 text-accent2", accepted: "border-ok/50 bg-ok/10 text-ok" }[s]
                : "border-line text-muted hover:text-fg"}`}>
              {statusLabel(s)}
            </button>
          ))}
        </div>
      </div>
      {!!events.length && (
        <div>
          <div className="mb-1 text-xs font-medium text-muted">{tr("История")}</div>
          <ol className="space-y-1 text-xs">
            {events.slice(-5).reverse().map((e) => (
              <li key={e.id} className="flex gap-2">
                <span className="shrink-0 text-muted">{fmtTime(e.created_at)}</span>
                <span className="min-w-0">
                  {e.actor && <b>{e.actor}: </b>}
                  {e.kind === "comment" ? <span className="italic">«{tr(e.value_to)}»</span>
                    : e.kind === "status" ? `${statusLabel(e.value_from)} → ${statusLabel(e.value_to)}`
                    : e.value_to ? tr("назначен {name}", { name: e.value_to }) : tr("ответственный снят")}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
