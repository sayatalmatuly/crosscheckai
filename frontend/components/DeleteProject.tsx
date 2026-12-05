"use client";
import { useEffect, useState } from "react";
import { Trash2, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { tr, trServer } from "@/lib/i18n";

/** Подтверждение удаления: нужно ввести название проекта. Удаляются чертежи, проверки, отчёты и файлы. */
export function DeleteProjectDialog({ project, onClose, onDeleted }:
  { project: { id: number; name: string }; onClose: () => void; onDeleted: () => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  const ok = value.trim() === project.name;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    setBusy(true); setErr("");
    try {
      const r = await apiFetch(`/api/projects/${project.id}`, {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: value.trim() }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `Ошибка ${r.status}`);
      onDeleted();
    } catch (x) { setErr(trServer((x as Error).message)); setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => !busy && onClose()}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true"
        className="card w-full max-w-md space-y-4 p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-crit/15 text-crit"><Trash2 size={18} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold">{tr("Удалить проект?")}</h2>
            <p className="mt-1 text-sm text-muted">
              {tr("Будут удалены чертежи, проверки, расхождения, отчёты и файлы проекта. Отменить это нельзя.")}
            </p>
          </div>
          <button type="button" className="text-muted hover:text-fg" onClick={onClose} aria-label={tr("Закрыть")}><X size={18} /></button>
        </div>
        <label className="block text-xs text-muted">
          {tr("Чтобы подтвердить, введите название проекта:")} <b className="select-all text-fg">{project.name}</b>
          <input className="input mt-2" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        {err && <p className="text-sm text-crit">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>{tr("Отмена")}</button>
          <button className="btn inline-flex items-center gap-1.5 border-crit/50 bg-crit/15 text-crit hover:bg-crit/25 disabled:opacity-40"
            disabled={!ok || busy}><Trash2 size={14} />{busy ? tr("Удаляем…") : tr("Удалить проект")}</button>
        </div>
      </form>
    </div>
  );
}
