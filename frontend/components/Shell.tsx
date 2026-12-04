"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  BarChart3, Bell, Calculator, CircleCheck, Database, Folder, Home, Layers, Menu, Search, Settings, User, Users, X,
} from "lucide-react";
import { usePoll, type Me } from "@/lib/api";
import { Avatar } from "./ui";

const NAV = [
  { href: "/", label: "Дашборд", icon: Home, match: (p: string) => p === "/" || p === "/engineer" },
  { href: "/projects", label: "Проекты", icon: Folder },
  { href: "/checks", label: "Проверки", icon: CircleCheck, badge: true },
  { href: "/drawings", label: "Чертежи", icon: Layers },
  { href: "/calcs", label: "Расчёты", icon: Calculator },
  { href: "/reports", label: "Отчёты", icon: BarChart3 },
  { href: "/team", label: "Команда", icon: Users },
];

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-2 text-[19px] font-semibold tracking-tight">
      <svg width="30" height="22" viewBox="0 0 30 22" fill="currentColor" aria-hidden>
        <path d="M6 0h22l-4 6H10L6 0Z" /><path d="M0 22 10 8h7L7 22H0Z" /><path d="M13 22l5-7h12l-4 7H13Z" />
      </svg>
      CrossCheck
    </Link>
  );
}

function Sidebar({ me, onNavigate }: { me: Me | null; onNavigate?: () => void }) {
  const path = usePathname();
  const org = me?.organization;
  const pct = org ? (100 * org.storage_used_gb) / org.storage_total_gb : 0;
  const active = (href: string, match?: (p: string) => boolean) =>
    match ? match(path) : path === href || path.startsWith(href + "/");
  const item = (href: string, label: string, Icon: typeof Home, isActive: boolean, badge?: number) => (
    <Link key={href} href={href} onClick={onNavigate}
      className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] transition ${isActive
        ? "border border-accent/40 bg-accent/15 text-fg shadow-[0_0_24px_-8px_rgba(59,130,246,.7)]"
        : "border border-transparent text-muted hover:bg-panel2 hover:text-fg"}`}>
      <Icon size={18} strokeWidth={1.8} />
      <span className="flex-1">{label}</span>
      {!!badge && <span className="rounded-md bg-panel2 px-1.5 py-0.5 text-[11px] text-muted">{badge}</span>}
    </Link>
  );
  return (
    <div className="flex h-full flex-col gap-6 px-4 py-6">
      <Logo />
      <nav className="flex flex-col gap-1">
        {NAV.map((n) => item(n.href, n.label, n.icon, active(n.href, n.match), n.badge ? me?.nav.checks_with_issues : undefined))}
        <div className="my-3 border-t border-line" />
        {item("/profile", "Профиль", User, active("/profile"))}
      </nav>
      <div className="mt-auto flex flex-col gap-3">
        {org && (
          <div className="card p-3.5">
            <div className="flex items-center gap-2 text-xs"><Database size={14} className="text-muted" /> Хранилище</div>
            <div className="mt-1 text-xs text-muted">{org.storage_used_gb} / {org.storage_total_gb} ГБ</div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}
        {item("/profile?tab=settings", "Настройки", Settings, false)}
      </div>
    </div>
  );
}

function SearchBox() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<{ projects: { id: number; name: string; city: string }[]; drawings: { id: number; name: string; project: string }[] } | null>(null);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ref.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q.trim())}`).then((r) => r.json()).then(setRes).catch(() => setRes(null));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const go = (href: string) => { setOpen(false); setQ(""); router.push(href); };
  const empty = res && !res.projects.length && !res.drawings.length;
  return (
    <div className="relative w-full max-w-md">
      <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
      <input ref={ref} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === "Enter" && q.trim()) go(`/projects?q=${encodeURIComponent(q.trim())}`); }}
        placeholder="Поиск по проектам, чертежам, расчётам…"
        className="w-full rounded-xl border border-line-strong bg-panel py-2.5 pl-10 pr-14 text-sm outline-none backdrop-blur placeholder:text-muted focus:border-accent" />
      <kbd className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md border border-line-strong px-1.5 text-[10px] text-muted">⌘ K</kbd>
      {open && res && (
        <div className="card absolute left-0 right-0 top-12 z-30 overflow-hidden p-1.5 text-sm">
          {empty && <div className="px-3 py-2 text-muted">Ничего не найдено</div>}
          {res.projects.map((p) => (
            <button key={`p${p.id}`} onMouseDown={() => go(`/projects/${p.id}`)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-panel2">
              <Folder size={14} className="text-muted" /> {p.name} <span className="text-xs text-muted">{p.city}</span>
            </button>
          ))}
          {res.drawings.map((d) => (
            <button key={`d${d.id}`} onMouseDown={() => go(`/drawings/${d.id}`)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-panel2">
              <Layers size={14} className="text-muted" /> {d.name} <span className="text-xs text-muted">{d.project}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { data: me } = usePoll<Me>("/api/me", 8000);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    if (!me) return;
    document.documentElement.dataset.theme = me.profile.theme;
    document.documentElement.dataset.anim = me.profile.animations ? "on" : "off";
    document.documentElement.dataset.density = me.profile.density;
  }, [me]);

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 border-r border-line bg-panel/40 backdrop-blur-xl lg:block">
        <Sidebar me={me} />
      </aside>
      {menu && (
        <div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setMenu(false)}>
          <aside className="h-full w-[260px] border-r border-line bg-bg" onClick={(e) => e.stopPropagation()}>
            <Sidebar me={me} onNavigate={() => setMenu(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-3 bg-bg/75 px-4 py-4 backdrop-blur-xl sm:px-8">
          <button className="btn px-2.5 lg:hidden" onClick={() => setMenu(true)} aria-label="Меню">{menu ? <X size={18} /> : <Menu size={18} />}</button>
          <div className="flex flex-1 justify-end"><SearchBox /></div>
          <Link href="/checks" className="relative rounded-xl p-2 text-muted hover:text-fg" aria-label="Уведомления">
            <Bell size={20} />
            {!!me?.nav.checks_with_issues && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent" />}
          </Link>
          <Link href="/profile"><Avatar initials={me?.profile.initials ?? "…"} size={38} /></Link>
        </header>
        <main className="flex-1 px-4 pb-10 sm:px-8">{children}</main>
      </div>
    </div>
  );
}
