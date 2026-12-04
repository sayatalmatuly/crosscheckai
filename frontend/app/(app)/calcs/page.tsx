"use client";
import { tr } from "@/lib/i18n";
import { Soon } from "@/components/Soon";
export default function Page() {
  return <Soon title={tr(tr("Расчёты"))} text={tr(tr("Сейчас расчёт (calc.csv или calc.xlsx из ЛИРА-САПР / SCAD) загружается на странице проекта или кладётся в его папку. Отдельный реестр расчётов появится позже."))} />;
}
