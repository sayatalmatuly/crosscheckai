"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import {
  ArrowRight, Box, Building2, CheckCircle2, FileSearch, Globe2, HardDrive, Layers, MapPinned, ScanLine, ShieldCheck, Upload,
} from "lucide-react";
import { BuildingArt } from "@/components/BuildingArt";
import { Logo } from "@/components/Shell";
import { Badge } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { LangSwitch, useT } from "@/lib/i18n";

const FEATURES = [
  { icon: FileSearch, title: "Сверка КЖ с расчётом", text: "Сечения b×h и армирование колонн и балок на чертеже сравниваются с расчётом из ЛИРА-САПР или SCAD." },
  { icon: Layers, title: "DWG, DXF и PDF", text: "Чертежи AutoCAD открываются прямо в браузере, PDF — как документ. Ничего не нужно переводить вручную." },
  { icon: Box, title: "3D-модель из плана", text: "По двумерному чертежу строится объёмная модель здания, ошибки подсвечены на нужных элементах." },
  { icon: MapPinned, title: "Участок на карте", text: "Здание из чертежа ставится на реальный участок: видно, если оно выходит за границу или задевает соседей." },
  { icon: HardDrive, title: "Установка в бюро", text: "Сервер стоит у вас: чертежи под NDA не покидают компанию." },
  { icon: Globe2, title: "Русский, казахский, английский", text: "Интерфейс на трёх языках — переключается одним нажатием." },
];

const STEPS = [
  { icon: Upload, title: "Сохраните чертёж", text: "Инженер сохраняет DWG или DXF в папку проекта или загружает на сайт." },
  { icon: ScanLine, title: "Сверка с расчётом", text: "Через несколько секунд система находит расхождения сечений и армирования." },
  { icon: CheckCircle2, title: "ГИП видит итог", text: "На дашборде — список ошибок с подсказкой, что исправить, и статус каждого проекта." },
];

const PLANS = [
  { name: "Старт", price: "~150 000 ₸", period: "в месяц", note: "до 2 проектов в месяц" },
  { name: "Про", price: "~400 000 ₸", period: "в месяц", note: "до 6 проектов в месяц", accent: true },
  { name: "Бизнес", price: "от 900 000 ₸", period: "в месяц", note: "без ограничения проектов" },
];

export default function Landing() {
  const { status } = useAuth();
  const router = useRouter();
  const t = useT();
  useEffect(() => { if (status === "in") router.replace("/dashboard"); }, [status, router]);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-5 py-4">
          <Logo href="/" />
          <nav className="hidden flex-1 items-center gap-6 text-sm text-muted md:flex">
            <a href="#how" className="hover:text-fg">{t("Как работает")}</a>
            <a href="#features" className="hover:text-fg">{t("Возможности")}</a>
            <a href="#audience" className="hover:text-fg">{t("Для кого")}</a>
            <a href="#pricing" className="hover:text-fg">{t("Тарифы")}</a>
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <LangSwitch />
            <Link href="/login" className="btn-primary">{t("Войти")}</Link>
          </div>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden">
          <BuildingArt className="pointer-events-none absolute right-0 top-0 h-full w-[55%] opacity-80" />
          <div className="relative mx-auto grid max-w-6xl gap-10 px-5 py-20 lg:grid-cols-[1.1fr_0.9fr] lg:py-28">
            <div>
              <Badge tone="accent">{t("Для проектных бюро Казахстана")}</Badge>
              <h1 className="mt-5 text-4xl font-bold leading-[1.1] tracking-tight sm:text-5xl">
                {t("Каждый чертёж сверяется с расчётом сразу после сохранения")}
              </h1>
              <p className="mt-5 max-w-xl text-lg text-muted">
                {t("CrossCheck AI находит расхождения между чертежами КЖ и расчётом до того, как ошибка дойдёт до стройки. Главный инженер проекта видит всё на одном дашборде.")}
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/login" className="btn-primary px-5 py-2.5">{t("Войти")} <ArrowRight size={16} /></Link>
                <Link href="/signup" className="btn px-5 py-2.5">{t("Запросить демо")}</Link>
              </div>
            </div>
            <div className="card card-glow self-center p-5">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>{t("Пример проверки")}</span><span>КЖ_План_колонн.dxf</span>
              </div>
              <div className="mt-4 space-y-2.5">
                {[["К-3", "армирование 4Ø16 вместо 4Ø20", "crit"], ["К-5", "сечение 400×400 вместо 500×500", "crit"], ["Б-2", "армирование 5Ø22 вместо 4Ø22", "accent"]].map(([el, msg, tone]) => (
                  <div key={el} className="flex items-center gap-3 rounded-xl border border-line bg-panel2 px-3 py-2.5 text-sm">
                    <span className={`h-6 w-0.5 rounded ${tone === "crit" ? "bg-crit" : "bg-accent"}`} />
                    <span className="font-bold">{el}</span>
                    <span className="min-w-0 flex-1 truncate">{t(msg)}</span>
                    <Badge tone={tone as "crit" | "accent"}>{tone === "crit" ? t("Критично") : t("Важно")}</Badge>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-muted">{t("Пример из демо-чертежа: подписи элементов сравниваются с таблицей расчёта.")}</p>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-16">
          <div className="grid gap-5 md:grid-cols-3">
            {[["Расчёт и чертёж делают разные люди", "Конструктор считает в одной программе, чертёжник рисует в другой — расхождения легко пропустить."],
              ["Ошибка всплывает на стройке", "Исправлять арматуру или сечение после заливки бетона — в разы дороже, чем на бумаге."],
              ["Ручная сверка занимает дни", "ГИП перепроверяет листы вручную, а сроки проекта не ждут."]].map(([title, text]) => (
              <div key={title} className="card p-5">
                <h3 className="font-semibold">{t(title)}</h3>
                <p className="mt-2 text-sm text-muted">{t(text)}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="how" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-16">
          <h2 className="text-3xl font-bold tracking-tight">{t("Как это работает")}</h2>
          <div className="mt-8 grid gap-5 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <div key={s.title} className="card relative p-5">
                <span className="absolute right-5 top-5 text-3xl font-bold text-line-strong">{i + 1}</span>
                <s.icon size={22} className="text-accent2" />
                <h3 className="mt-4 font-semibold">{t(s.title)}</h3>
                <p className="mt-2 text-sm text-muted">{t(s.text)}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="features" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-16">
          <h2 className="text-3xl font-bold tracking-tight">{t("Возможности")}</h2>
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="card p-5">
                <f.icon size={22} className="text-accent2" />
                <h3 className="mt-4 font-semibold">{t(f.title)}</h3>
                <p className="mt-2 text-sm text-muted">{t(f.text)}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="audience" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-16">
          <h2 className="text-3xl font-bold tracking-tight">{t("Для кого")}</h2>
          <div className="mt-8 grid gap-5 md:grid-cols-2">
            <div className="card p-6">
              <Building2 size={22} className="text-accent2" />
              <h3 className="mt-4 text-lg font-semibold">{t("Проектные бюро")}</h3>
              <p className="mt-2 text-sm text-muted">{t("Проверка каждого сохранённого чертежа, дашборд ГИПа по всем проектам, история версий и замечаний.")}</p>
            </div>
            <div className="card p-6">
              <ShieldCheck size={22} className="text-accent2" />
              <h3 className="mt-4 text-lg font-semibold">{t("Застройщики")}</h3>
              <p className="mt-2 text-sm text-muted">{t("Независимая проверка проекта перед стройкой: разовая сверка комплекта чертежей с расчётом.")}</p>
            </div>
          </div>
        </section>

        <section id="pricing" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-16">
          <h2 className="text-3xl font-bold tracking-tight">{t("Тарифы")}</h2>
          <p className="mt-2 text-sm text-muted">{t("Предварительные цены, уточняются на пилоте.")}</p>
          <div className="mt-8 grid gap-5 md:grid-cols-3">
            {PLANS.map((p) => (
              <div key={p.name} className={`card p-6 ${p.accent ? "card-glow" : ""}`}>
                <h3 className="text-lg font-semibold">{t(p.name)}</h3>
                <div className="mt-4 text-3xl font-bold tracking-tight">{t(p.price)}</div>
                <div className="text-sm text-muted">{t(p.period)}</div>
                <p className="mt-4 text-sm">{t(p.note)}</p>
              </div>
            ))}
          </div>
          <p className="mt-5 text-sm text-muted">{t("Для застройщиков — разовая проверка: около 90–100 ₸ за 1 м² проекта.")}</p>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-16">
          <div className="card card-glow flex flex-wrap items-center justify-between gap-5 p-8">
            <div>
              <h2 className="text-2xl font-bold tracking-tight">{t("Попробуйте на своих чертежах")}</h2>
              <p className="mt-1 text-sm text-muted">{t("Загрузите DWG или DXF и таблицу расчёта — результат через несколько секунд.")}</p>
            </div>
            <div className="flex gap-3">
              <Link href="/signup" className="btn-primary px-5 py-2.5">{t("Запросить демо")}</Link>
              <Link href="/login" className="btn px-5 py-2.5">{t("Войти")}</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-muted">
          <Logo href="/" />
          <span>© {new Date().getFullYear()} CrossCheck AI · {t("Кызылорда, Казахстан")}</span>
        </div>
      </footer>
    </div>
  );
}
