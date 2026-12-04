"use client";
import { tr } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { apiFetch } from "@/lib/api";

/** PDF через pdf.js: страницы рисуются на canvas, работает и там, где у браузера нет встроенного просмотрщика. */
export default function PdfPages({ url }: { url: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1.25);
  const [state, setState] = useState<{ pages: number; error: string | null; loading: boolean }>({ pages: 0, error: null, loading: true });
  const docRef = useRef<import("pdfjs-dist").PDFDocumentProxy | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        const r = await apiFetch(url);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await r.arrayBuffer()) }).promise;
        if (!alive) return;
        docRef.current = doc;
        setState({ pages: doc.numPages, error: null, loading: false });
      } catch (e) {
        if (alive) setState({ pages: 0, error: (e as Error).message, loading: false });
      }
    })();
    return () => { alive = false; docRef.current?.destroy(); };
  }, [url]);

  useEffect(() => {
    const doc = docRef.current, el = box.current;
    if (!doc || !el) return;
    let cancelled = false;
    el.innerHTML = "";
    (async () => {
      for (let i = 1; i <= Math.min(doc.numPages, 60); i++) {
        if (cancelled) return;
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width; canvas.height = vp.height;
        canvas.style.width = `${vp.width / (window.devicePixelRatio || 1)}px`;
        canvas.className = "mx-auto mb-4 block max-w-none rounded bg-white shadow-lg";
        el.appendChild(canvas);
        await page.render({ canvasContext: canvas.getContext("2d")!, viewport: vp }).promise;
      }
    })();
    return () => { cancelled = true; };
  }, [state.pages, scale]);

  return (
    <div className="relative">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-panel/90 px-3 py-2 text-xs text-muted backdrop-blur">
        <span>{state.loading ? tr("Загружаю PDF…") : state.error ? tr("PDF не открылся: {e}", { e: state.error }) : tr("Страниц: {n}", { n: state.pages }) + (state.pages > 60 ? " " + tr("(показаны первые 60)") : "")}</span>
        <div className="flex items-center gap-1">
          <button className="rounded p-1 hover:text-fg" onClick={() => setScale((s) => Math.max(0.5, s - 0.25))} aria-label={tr(tr("Уменьшить"))}><Minus size={14} /></button>
          <span className="w-10 text-center">{Math.round(scale * 100)}%</span>
          <button className="rounded p-1 hover:text-fg" onClick={() => setScale((s) => Math.min(4, s + 0.25))} aria-label={tr(tr("Увеличить"))}><Plus size={14} /></button>
        </div>
      </div>
      <div ref={box} className="h-[calc(100vh-260px)] min-h-[520px] overflow-auto bg-panel2 p-4" />
    </div>
  );
}
