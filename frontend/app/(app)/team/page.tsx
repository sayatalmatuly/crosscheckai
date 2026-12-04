"use client";
import { tr } from "@/lib/i18n";
import { Soon } from "@/components/Soon";
export default function Page() {
  return <Soon title={tr(tr("Команда"))} text={tr(tr("Управление сотрудниками бюро и ролями появится вместе с авторизацией. Активность команды уже видна на дашборде ГИПа."))} />;
}
