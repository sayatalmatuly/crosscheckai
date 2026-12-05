"use client";
import { tr } from "@/lib/i18n";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, FileText } from "lucide-react";
import { fmtPct, fmtTime, RESULT, type DrawingRow } from "@/lib/api";
import { Badge, Empty } from "./ui";

export function DrawingsTable({ rows, showProject = true }: { rows: DrawingRow[]; showProject?: boolean }) {
  const router = useRouter();
  if (!rows.length) return <Empty>{tr("Чертежей пока нет")}</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className={`w-full ${showProject ? "min-w-[720px]" : "min-w-[600px]"}`}>
        <thead><tr>
          <th className="th pl-5">{tr("Чертёж")}</th>{showProject && <th className="th">{tr("Проект")}</th>}<th className="th">{tr("Раздел")}</th>
          <th className="th">{tr("Версия")}</th><th className="th">{tr("Результат")}</th><th className="th">{tr("Соответствие")}</th><th className="th">{tr("Расхождений")}</th><th className="th pr-5">{tr("Проверен")}</th>
        </tr></thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id} onClick={() => router.push(`/drawings/${d.id}`)} className="cursor-pointer hover:bg-panel2/60">
              <td className="td pl-5"><span className="flex items-center gap-2 font-medium"><FileText size={16} className="text-muted" />{d.name}</span></td>
              {showProject && <td className="td text-muted">{d.project.name}</td>}
              <td className="td text-muted">{d.section}</td>
              <td className="td text-muted">{d.version}</td>
              <td className="td"><Badge tone={RESULT[d.result].tone} icon={d.result === "critical" || d.result === "warning" ? <AlertTriangle size={12} /> : d.result === "ok" || d.result === "clean" ? <Check size={12} /> : null}>{tr(RESULT[d.result].label)}</Badge></td>
              <td className="td">{fmtPct(d.compliance)}</td>
              <td className="td">{d.result === "pending" ? "—" : <>{d.issues}{d.critical > 0 && <span className="ml-1 text-xs text-crit">({d.critical} {tr("крит.)")}</span>}</>}</td>
              <td className="td pr-5 text-muted">{fmtTime(d.checked_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
