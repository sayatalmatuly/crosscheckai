import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Ключи задаются в frontend/.env.local (см. .env.local.example). Без них — демо-режим с локальным входом.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, "");
// По документации Supabase: NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (sb_publishable_…).
// Старое имя NEXT_PUBLIC_SUPABASE_ANON_KEY ещё читается, но с предупреждением.
const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
const legacyAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
const rawKey = publishable || legacyAnon;
if (!publishable && legacyAnon && typeof window !== "undefined")
  console.warn("NEXT_PUBLIC_SUPABASE_ANON_KEY устарело: переименуйте в NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (frontend/.env.local)");

/** Секретный ключ в браузере открыл бы всю базу — такой ключ не используем вовсе. */
function isSecretKey(k: string) {
  if (k.startsWith("sb_secret_")) return true;
  if (k.startsWith("eyJ")) {
    try { return JSON.parse(atob(k.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role === "service_role"; } catch { return false; }
  }
  return false;
}
export const supabaseKeyError = rawKey && isSecretKey(rawKey)
  ? "В NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY указан СЕКРЕТНЫЙ ключ (sb_secret_ / service_role). Замените на publishable-ключ."
  : null;
const key = supabaseKeyError ? undefined : rawKey;
if (supabaseKeyError && typeof window !== "undefined") console.error(supabaseKeyError);

export const supabaseConfigured = Boolean(url && key);

export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url!, key!, {
      auth: {
        persistSession: true, // сессия хранится локально (localStorage) и переживает перезагрузку
        autoRefreshToken: true,
        detectSessionInUrl: true, // ссылки из писем: подтверждение почты и сброс пароля
        storageKey: "crosscheck-auth",
      },
    })
  : null;
