"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { tr, trServer } from "@/lib/i18n";
import { useAiScene } from "./AiPanel";

const AiScene3D = dynamic(() => import("./AiScene3D").then((m) => m.AiScene3D), { ssr: false });

/** Вкладка 3D: модель строит ИИ (по PDF или DXF). Пока строит, при ошибке или без ключа — алгоритмическая
 *  3D (fallback) с понятной плашкой. Построение запускается само при первом открытии вкладки. */
export function Ai3DView({ drawingId, isPdf, ai, fallback, onBuilt }: {
  drawingId: number; isPdf: boolean;
  ai: { extracted: boolean; scene: boolean; available?: boolean; version: string } | undefined;
  fallback: ReactNode; onBuilt: () => void;
}) {
  const scene = useAiScene(drawingId, ai?.version, Boolean(ai?.scene));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const started = useRef(false);

  const post = async (step: "extract" | "scene") => {
    const r = await apiFetch(`/api/drawings/${drawingId}/ai`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j as { error?: string }).error ?? `Ошибка ${r.status}`);
  };
  const build = async () => {
    setBusy(true); setErr("");
    try {
      if (isPdf && !ai?.extracted) await post("extract"); // для PDF сначала ИИ читает документ
      await post("scene");
      onBuilt();
    } catch (e) { setErr(trServer((e as Error).message)); }
    finally { setBusy(false); }
  };

  // первое открытие вкладки 3D: модели ИИ нет — строим автоматически (один раз)
  useEffect(() => {
    if (!ai || ai.scene || !ai.available || started.current) return;
    started.current = true;
    build();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai?.scene, ai?.available]);

  if (ai?.scene && scene && scene.objects.length) {
    return (
      <div className="relative h-full">
        <AiScene3D scene={scene} />
        {ai.available && (
          <button className="btn absolute bottom-3 right-3 text-xs" disabled={busy} onClick={build} title={tr("Перестроить 3D (ИИ)")}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} {busy ? tr("ИИ строит 3D…") : tr("Перестроить 3D (ИИ)")}
          </button>
        )}
      </div>
    );
  }
  const status = busy
    ? <span className="flex items-center gap-1.5 text-accent2"><Loader2 size={13} className="animate-spin" /> {tr("ИИ строит 3D-модель… обычно 1–2 минуты")}</span>
    : err ? <span className="flex items-center gap-1.5 text-warn"><AlertTriangle size={13} /> {err}</span>
    : !ai?.available ? <span className="flex items-center gap-1.5 text-warn"><AlertTriangle size={13} /> {tr("ИИ не настроен (нет OPENAI_API_KEY) — показана модель, построенная алгоритмом")}</span>
    : ai?.scene ? <span className="flex items-center gap-1.5 text-muted"><Loader2 size={13} className="animate-spin" /> {tr("Загружаю 3D-модель ИИ…")}</span>
    : null;
  return (
    <div className="relative h-full min-h-[460px]">
      {fallback}
      {status && (
        <div className="absolute bottom-14 left-3 right-3 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg/90 px-3 py-2 text-xs">
          <Sparkles size={13} className="text-accent2" />{status}
          {err && ai?.available && <button className="ml-auto text-accent2 hover:underline" onClick={build}>{tr("Повторить")}</button>}
        </div>
      )}
    </div>
  );
}
