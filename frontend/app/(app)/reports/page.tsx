"use client";
import { tr } from "@/lib/i18n";
import { Soon } from "@/components/Soon";
export default function Page() {
  return <Soon title={tr(tr("Отчёты"))} text={tr(tr("Здесь будут выгрузки отчётов о проверках для ГИПа и заказчика (PDF/Excel)."))} />;
}
