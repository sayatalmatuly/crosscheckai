"use client";
import { tr } from "@/lib/i18n";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RotateCcw, Sparkles } from "lucide-react";
import type { AiScene } from "@/lib/api";

/* 3D-модель, которую построил ИИ: сайт ничего не вычисляет, а только рисует объекты из ответа
   (центр x/y, низ z, размеры sx/sy/sz в метрах). Элементы с расхождениями подсвечены. */

const COLOR: Record<string, number> = { concrete: 0x94a3b8, steel: 0x60a5fa, masonry: 0xd6a37a, glass: 0x7dd3fc, other: 0xa8a29e };
const KIND_OPACITY: Record<string, number> = { slab: 0.55, roof: 0.45, wall: 0.35 };

export function AiScene3D({ scene }: { scene: AiScene }) {
  const mount = useRef<HTMLDivElement>(null);
  const reset = useRef<() => void>(() => {});

  useEffect(() => {
    const el = mount.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.setClearColor(0x0d1420);
    el.appendChild(renderer.domElement);
    const s = new THREE.Scene();
    s.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(30, 60, 40);
    s.add(sun);
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / Math.max(1, el.clientHeight), 0.1, 5000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.495;

    // в three.js «вверх» — ось Y; план ИИ (x, y) кладём в плоскость X–Z
    const objs = scene.objects;
    const minX = Math.min(...objs.map((o) => o.x - o.sx / 2)), maxX = Math.max(...objs.map((o) => o.x + o.sx / 2));
    const minY = Math.min(...objs.map((o) => o.y - o.sy / 2)), maxY = Math.max(...objs.map((o) => o.y + o.sy / 2));
    const maxZ = Math.max(...objs.map((o) => o.z + o.sz), 1);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const span = Math.max(maxX - minX, maxY - minY, 1);
    const mats = new Map<string, THREE.Material>();
    const mat = (o: AiScene["objects"][number]) => {
      const key = `${o.material}-${o.kind}-${o.issue}`;
      if (!mats.has(key)) {
        const opacity = KIND_OPACITY[o.kind] ?? 1;
        mats.set(key, new THREE.MeshStandardMaterial({
          color: o.issue ? 0xef4444 : COLOR[o.material] ?? COLOR.other, roughness: 0.8, metalness: o.material === "steel" ? 0.4 : 0.05,
          transparent: opacity < 1, opacity, emissive: o.issue ? 0x441111 : 0x000000,
        }));
      }
      return mats.get(key)!;
    };
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.5 });
    for (const o of objs) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(o.sx, o.sz, o.sy), mat(o));
      mesh.position.set(o.x - cx, o.z + o.sz / 2, -(o.y - cy));
      mesh.rotation.y = ((o.rotation_deg || 0) * Math.PI) / 180;
      s.add(mesh);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), edgeMat);
      edges.position.copy(mesh.position); edges.rotation.copy(mesh.rotation);
      s.add(edges);
    }
    s.add(new THREE.GridHelper(Math.ceil(span * 2), Math.ceil(span * 2) / 2, 0x334155, 0x1e293b));

    reset.current = () => {
      const d = Math.max(span, maxZ) * 1.9 + 8;
      camera.position.set(d * 0.6, maxZ * 0.6 + d * 0.5, d * 0.9);
      controls.target.set(0, maxZ * 0.35, 0);
      controls.update();
    };
    reset.current();
    let frame = 0;
    const loop = () => { controls.update(); renderer.render(s, camera); frame = requestAnimationFrame(loop); };
    loop();
    const ro = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame); ro.disconnect(); controls.dispose();
      s.traverse((o) => { (o as THREE.Mesh).geometry?.dispose?.(); });
      mats.forEach((m) => m.dispose()); edgeMat.dispose();
      renderer.dispose(); el.removeChild(renderer.domElement);
    };
  }, [scene]);

  const issues = scene.objects.filter((o) => o.issue).length;
  return (
    <div className="relative flex h-full min-h-[460px] flex-col">
      <div ref={mount} className="relative flex-1 overflow-hidden rounded-xl" />
      <div className="pointer-events-none absolute left-3 top-3 max-w-[70%] rounded-lg border border-accent/40 bg-bg/85 px-3 py-2 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-accent2"><Sparkles size={13} /> {tr("3D-модель построена ИИ")}</div>
        <div className="mt-0.5 text-muted">{scene.title} · {tr("объектов")}: {scene.objects.length}{issues ? ` · ${tr("с расхождениями")}: ${issues}` : ""}</div>
        {scene.stale && <div className="mt-0.5 text-warn">{tr("Данные изменились после построения — постройте модель заново")}</div>}
      </div>
      <button className="btn absolute right-3 top-3 px-2" title={tr("Вид по умолчанию")} onClick={() => reset.current()}><RotateCcw size={15} /></button>
    </div>
  );
}
