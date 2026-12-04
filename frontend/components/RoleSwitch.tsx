"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function RoleSwitch() {
  const path = usePathname();
  const tab = (href: string, label: string) => (
    <Link href={href} className={`rounded-lg px-3 py-1.5 text-xs transition ${path === href ? "bg-accent/20 text-fg" : "text-muted hover:text-fg"}`}>{label}</Link>
  );
  return <div className="inline-flex gap-1 rounded-xl border border-line bg-panel p-1 backdrop-blur">{tab("/dashboard", tr("Вид ГИПа"))}{tab("/engineer", tr("Вид инженера"))}</div>;
}
