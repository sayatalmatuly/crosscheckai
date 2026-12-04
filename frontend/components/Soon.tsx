"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { Construction } from "lucide-react";

export function Soon({ title, text }: { title: string; text: string }) {
  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      <section className="card flex flex-col items-center gap-3 px-6 py-16 text-center">
        <Construction size={36} className="text-muted" />
        <div className="text-lg font-medium">{tr("Раздел в разработке")}</div>
        <p className="max-w-md text-sm text-muted">{text}</p>
        <Link href="/dashboard" className="btn mt-2">{tr("На дашборд")}</Link>
      </section>
    </div>
  );
}
