"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  BarChart3, Bell, Calculator, CircleCheck, Folder, Home, Layers, LogOut, MapPin, Menu, Search, Settings, User, Users, X,
} from "lucide-react";
import { apiFetch, prefetchApi, usePoll, type Me } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { LangSwitch, useT , tr } from "@/lib/i18n";
import { supabaseConfigured, supabaseKeyError } from "@/lib/supabase";
import { Avatar } from "./ui";

// данные, которые открывает пункт меню: подгружаем при наведении, чтобы страница открылась сразу
const PREFETCH: Record<string, string[]> = {
  "/dashboard": ["/api/dashboard"], "/projects": ["/api/projects"], "/checks": ["/api/drawings?issues=1"],
  "/drawings": ["/api/drawings"], "/map": ["/api/map"], "/calcs": ["/api/calcs"],
  "/reports": ["/api/projects", "/api/reports"], "/team": ["/api/team"], "/profile": ["/api/me"],
};
const warm = (href: string) => PREFETCH[href]?.forEach(prefetchApi);

const NAV = [
  { href: "/dashboard", label: tr("Дашборд"), icon: Home, match: (p: string) => p === "/dashboard" || p === "/engineer" },
  { href: "/projects", label: tr("Проекты"), icon: Folder },
  { href: "/checks", label: tr("Проверки"), icon: CircleCheck, badge: true },
  { href: "/drawings", label: tr("Чертежи"), icon: Layers },
  { href: "/map", label: tr("Карта участков"), icon: MapPin },
  { href: "/calcs", label: tr("Расчёты"), icon: Calculator },
  { href: "/reports", label: tr("Отчёты"), icon: BarChart3 },
  { href: "/team", label: tr("Команда"), icon: Users },
];

export function Logo({ href = "/dashboard" }: { href?: string }) {
  return (
    <Link href={href} className="flex items-center gap-2.5 px-2 text-[19px] font-semibold tracking-tight">
      <svg width="30" height="22" viewBox="0 0 30 22" fill="currentColor" aria-hidden>
        <path d="M6 0h22l-4 6H10L6 0Z" /><path d="M0 22 10 8h7L7 22H0Z" /><path d="M13 22l5-7h12l-4 7H13Z" />
      </svg>
      CrossCheck
    </Link>
  );
}

function Sidebar({ me, onNavigate }: { me: Me | null; onNavigate?: () => void }) {
  const path = usePathname();
  const active = (href: string, match?: (p: string) => boolean) =>
    match ? match(path) : path === href || path.startsWith(href + "/");
  const item = (href: string, label: string, Icon: typeof Home, isActive: boolean, badge?: number) => (
    <Link key={href} href={href} onClick={onNavigate} onMouseEnter={() => warm(href)} onFocus={() => warm(href)}
      onTouchStart={() => warm(href)}
      className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] transition ${isActive
        ? "border border-accent/40 bg-accent/15 font-semibold text-fg shadow-[0_0_24px_-8px_rgba(59,130,246,.7)]"
        : "border border-transparent text-muted hover:bg-panel2 hover:text-fg"}`}>
      <Icon size={18} strokeWidth={1.8} />
      <span className="flex-1">{tr(label)}</span>
      {!!badge && <span className="rounded-md bg-panel2 px-1.5 py-0.5 text-[11px] text-muted">{badge}</span>}
    </Link>
  );
  return (
    <div className="flex h-full flex-col gap-6 px-4 py-6">
      <Logo />
      <nav className="flex flex-col gap-1">
        {NAV.map((n) => item(n.href, n.label, n.icon, active(n.href, n.match), n.badge ? me?.nav.checks_with_issues : undefined))}
        <div className="my-3 border-t border-line" />
        {item("/profile", tr("Профиль"), User, active("/profile"))}
      </nav>
      <div className="mt-auto flex flex-col gap-3">
        {item("/profile?tab=settings", tr("Настройки"), Settings, false)}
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
      apiFetch(`/api/search?q=${encodeURIComponent(q.trim())}`).then((r) => r.json()).then(setRes).catch(() => setRes(null));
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
        placeholder={tr(tr("Поиск по проектам, чертежам, расчётам…"))}
        className="w-full rounded-xl border border-line-strong bg-panel py-2.5 pl-10 pr-14 text-sm outline-none backdrop-blur placeholder:text-muted focus:border-accent" />
      <kbd className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md border border-line-strong px-1.5 text-[10px] text-muted">⌘ K</kbd>
      {open && res && (
        <div className="card absolute left-0 right-0 top-12 z-30 overflow-hidden p-1.5 text-sm">
          {empty && <div className="px-3 py-2 text-muted">{tr("Ничего не найдено")}</div>}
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

/** Ключи Supabase заданы только на сайте или только на сервере — вход не заработает. */
function ConfigWarning() {
  const [msg, setMsg] = useState<string | null>(supabaseKeyError ? tr(supabaseKeyError) : null);
  useEffect(() => {
    apiFetch("/api/health").then((r) => r.json()).then((h: { auth: boolean }) => {
      if (h.auth && !supabaseConfigured) setMsg(tr("Supabase включён на сервере (backend/.env), но не на сайте (frontend/.env.local) — впишите ключи в оба файла."));
      else if (!h.auth && supabaseConfigured) setMsg(tr("Supabase включён на сайте, но не на сервере: API открыто без проверки входа. Впишите SUPABASE_URL в backend/.env."));
    }).catch(() => {});
  }, []);
  if (!msg) return null;
  return <div className="mx-4 mt-3 rounded-xl border border-crit/40 bg-crit/10 px-4 py-2.5 text-sm text-crit sm:mx-8">{msg}</div>;
}

function DemoBadge() {
  const t = useT();
  return (
    <span title={t(tr("Ключи Supabase не заданы: вход локальный, данные не защищены. См. README → Supabase."))}
      className="hidden whitespace-nowrap rounded-lg border border-warn/40 bg-warn/10 px-2 py-1 text-[11px] font-semibold text-warn md:inline">
      {t(tr("Supabase не настроен · демо-режим"))}
    </span>
  );
}

function UserMenu({ initials, name }: { initials: string; name: string }) {
  const { user, signOut } = useAuth();
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [open]);
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button onClick={() => setOpen((o) => !o)} aria-label={t(tr("Меню пользователя"))} aria-expanded={open}>
        <Avatar initials={initials} size={38} />
      </button>
      {open && (
        <div className="card absolute right-0 top-12 z-40 w-60 overflow-hidden bg-bg p-1.5 text-sm">
          <div className="border-b border-line px-3 py-2">
            <div className="truncate font-semibold">{name || user?.name}</div>
            <div className="truncate text-xs text-muted">{user?.email}</div>
          </div>
          <Link href="/profile" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-panel2">
            <User size={15} /> {t(tr("Профиль"))}
          </Link>
          <button onClick={async () => { await signOut(); router.replace("/"); }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-crit hover:bg-crit/10">
            <LogOut size={15} /> {t(tr("Выйти"))}
          </button>
        </div>
      )}
    </div>
  );
}

/** Мягкое появление страницы при переходе (без анимации, если она выключена в профиле или системе). */
function PageFade({ children }: { children: ReactNode }) {
  const path = usePathname();
  return <div key={path} className="page-enter">{children}</div>;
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
          <button className="btn px-2.5 lg:hidden" onClick={() => setMenu(true)} aria-label={tr(tr("Меню"))}>{menu ? <X size={18} /> : <Menu size={18} />}</button>
          <div className="flex flex-1 justify-end"><SearchBox /></div>
          {!supabaseConfigured && <DemoBadge />}
          <LangSwitch />
          <Link href="/checks" className="relative rounded-xl p-2 text-muted hover:text-fg" aria-label={tr(tr("Уведомления"))}>
            <Bell size={20} />
            {!!me?.nav.checks_with_issues && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent" />}
          </Link>
          <UserMenu initials={me?.profile.initials ?? "…"} name={me?.profile.full_name ?? ""} />
        </header>
        <ConfigWarning />
        <main className="flex-1 px-4 pb-10 sm:px-8"><PageFade>{children}</PageFade></main>
      </div>
    </div>
  );
}
