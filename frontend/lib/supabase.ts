import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Ключи задаются в frontend/.env.local (см. .env.local.example). Без них — демо-режим с локальным входом.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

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
