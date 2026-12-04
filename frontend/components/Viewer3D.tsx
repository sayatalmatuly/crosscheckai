"use client";
import { tr } from "@/lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RotateCcw } from "lucide-react";
import type { Geometry, IssueRow } from "@/lib/api";

/* Приблизительная 3D-модель по 2D-плану: колонны, стены и балки выдавливаются на высоту этажа,
   перекрытия — плиты по контуру здания. Один и тот же план повторяется на каждом этаже. */

const AXIS = /ОС|AXIS|GRID/i;
const WALL = /СТЕН|WALL|КОНТУР|OUTLINE/i;
const BEAM = /БАЛ|BEAM/i;
const COLUMN = /КОЛОН|COLUMN/i;

type Box = { x: number; y: number; w: number; d: number; issue?: IssueRow };
type Seg = { x1: number; y1: number; x2: number; y2: number; t: number };
interface Model { k: number; columns: Box[]; beams: Box[]; walls: Seg[]; outline: [number, number][]; cx: number; cy: number; span: number }

function hull(points: [number, number][]) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (const p of [...pts].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
const area = (pts: [number, number][]) =>
  Math.abs(pts.reduce((s, [x1, y1], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return s + x1 * y2 - x2 * y1; }, 0)) / 2;

export function buildModel(g: Geometry, issues: IssueRow[]): Model | null {
  if (!g?.bounds) return null;
  const [x0, y0, x1, y1] = g.bounds;
  const k = Math.max(x1 - x0, y1 - y0) > 300 ? 0.001 : 1; // мм → м
  const polys = g.polys ?? [];
  const lines = g.lines ?? [];

  // колонны: небольшие замкнутые контуры (на слое колонн, если он есть)
  const small = polys.filter((p) => {
    if (!p.closed || AXIS.test(p.layer) || WALL.test(p.layer)) return false;
    const xs = p.points.map((q) => q[0]), ys = p.points.map((q) => q[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    return w * k >= 0.1 && w * k <= 1.5 && h * k >= 0.1 && h * k <= 1.5;
  });
  const colPolys = small.some((p) => COLUMN.test(p.layer)) ? small.filter((p) => COLUMN.test(p.layer)) : small;
  const columns: Box[] = colPolys.map((p) => {
    const xs = p.points.map((q) => q[0]), ys = p.points.map((q) => q[1]);
    return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2,
      w: Math.max(...xs) - Math.min(...xs), d: Math.max(...ys) - Math.min(...ys) };
  });

  // балки: пары параллельных линий на слое балок → брус между ними
  const beamLines = lines.filter((l) => BEAM.test(l[4]));
  const used = new Set<number>();
  const beams: Box[] = [];
  beamLines.forEach((a, i) => {
    if (used.has(i)) return;
    const horiz = Math.abs(a[1] - a[3]) < Math.abs(a[0] - a[2]);
    let mate = -1;
    beamLines.forEach((b, j) => {
      if (j === i || used.has(j) || mate >= 0) return;
      const bh = Math.abs(b[1] - b[3]) < Math.abs(b[0] - b[2]);
      if (bh !== horiz) return;
      const gap = horiz ? Math.abs(a[1] - b[1]) : Math.abs(a[0] - b[0]);
      const same = horiz ? Math.abs(Math.min(a[0], a[2]) - Math.min(b[0], b[2])) < 50 : Math.abs(Math.min(a[1], a[3]) - Math.min(b[1], b[3])) < 50;
      if (same && gap * k > 0.1 && gap * k < 1.2) mate = j;
    });
    used.add(i);
    const b = mate >= 0 ? beamLines[mate] : null;
    if (mate >= 0) used.add(mate);
    const xs = [a[0], a[2], ...(b ? [b[0], b[2]] : [])], ys = [a[1], a[3], ...(b ? [b[1], b[3]] : [])];
    const w = Math.max(...xs) - Math.min(...xs), d = Math.max(...ys) - Math.min(...ys);
    beams.push({ x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2,
      w: horiz ? w : Math.max(d ? w : 0, 300), d: horiz ? Math.max(d, 300) : d });
  });

  // стены: отрезки контуров и линий на слое стен
  const walls: Seg[] = [];
  const wallPolys = polys.filter((p) => WALL.test(p.layer));
  wallPolys.forEach((p) => {
    const pts = p.points;
    const n = p.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      walls.push({ x1: ax, y1: ay, x2: bx, y2: by, t: 0.3 / k });
    }
  });
  lines.filter((l) => WALL.test(l[4])).forEach((l) => walls.push({ x1: l[0], y1: l[1], x2: l[2], y2: l[3], t: 0.15 / k }));

  // контур перекрытия: самый большой замкнутый контур стен или оболочка по колоннам
  const closedWalls = wallPolys.filter((p) => p.closed && p.points.length >= 3);
  let outline: [number, number][];
  if (closedWalls.length) outline = closedWalls.reduce((a, b) => (area(b.points) > area(a.points) ? b : a)).points;
  else {
    const corners = columns.flatMap((c) => [[c.x - c.w / 2 - 500, c.y - c.d / 2 - 500], [c.x + c.w / 2 + 500, c.y + c.d / 2 + 500],
      [c.x - c.w / 2 - 500, c.y + c.d / 2 + 500], [c.x + c.w / 2 + 500, c.y - c.d / 2 - 500]] as [number, number][]);
    outline = hull(corners);
  }
  if (!columns.length && !walls.length) return null;

  // расхождения → ближайший элемент
  for (const is of issues) {
    if (is.x === null || is.y === null) continue;
    const pool = is.element.toUpperCase().replace("B", tr("Б")).startsWith(tr("Б")) ? beams : columns;
    let best: Box | null = null, dist = 900;
    for (const b of pool) { const d = Math.hypot(b.x - is.x, b.y - is.y); if (d < dist) { dist = d; best = b; } }
    if (best && (!best.issue || is.level === "critical")) best.issue = is;
  }

  const xs = outline.map((p) => p[0]).concat(columns.map((c) => c.x)), ys = outline.map((p) => p[1]).concat(columns.map((c) => c.y));
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * k;
  return { k, columns, beams, walls, outline, cx, cy, span };
}

const COLORS = { column: 0xb9bdc4, wall: 0x8e949c, beam: 0x9fb4c8, slab: 0x6b7280, crit: 0xd0574f, warn: 0xc9973b, sel: 0xffffff };

export function Viewer3D({ geometry, issues, selected, onSelect }:
  { geometry: Geometry; issues: IssueRow[]; selected: number | null; onSelect: (n: number) => void }) {
  const mount = useRef<HTMLDivElement>(null);
  const ctx = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; group: THREE.Group } | null>(null);
  const [floors, setFloors] = useState(5);
  const [height, setHeight] = useState(3.0);
  const [show, setShow] = useState({ columns: true, beams: true, walls: true, slabs: true });
  const built = useMemo(() => buildModel(geometry, issues), [geometry, issues]);
  // реальный план с тысячами элементов в объёме «повесит» браузер — показываем пояснение
  const size = built ? built.columns.length + built.walls.length + built.beams.length : 0;
  const tooBig = size > 2500;
  const model = tooBig ? null : built;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // сцена, камера, управление — один раз
  useEffect(() => {
    const el = mount.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.setClearColor(0x0d1420);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(30, 60, 40);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.1, 2000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.495;
    const group = new THREE.Group();
    scene.add(group);
    ctx.current = { renderer, scene, camera, controls, group };

    let frame = 0;
    const loop = () => { controls.update(); renderer.render(scene, camera); frame = requestAnimationFrame(loop); };
    loop();
    const ro = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
    });
    ro.observe(el);

    // клик (без перетаскивания) по элементу с расхождением открывает карточку
    const ray = new THREE.Raycaster();
    let down = { x: 0, y: 0 };
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const hit = ray.intersectObjects(group.children, true).find((h) => h.object.userData.issue);
      if (hit) onSelectRef.current(hit.object.userData.issue as number);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    return () => {
      cancelAnimationFrame(frame); ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      controls.dispose(); renderer.dispose(); el.removeChild(renderer.domElement); ctx.current = null;
    };
  }, []);

  const resetView = () => {
    const c = ctx.current;
    if (!c || !model) return;
    const h = floors * height;
    const d = Math.max(model.span, h) * 2.1 + 12;
    c.camera.position.set(d * 0.55, h * 0.6 + d * 0.5, d * 0.95);
    c.controls.target.set(0, h * 0.4, 0);
    c.controls.update();
  };

  // модель — при изменении чертежа, параметров или выбранного расхождения
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    const g = c.group;
    g.children.forEach((o) => { (o as THREE.Mesh).geometry?.dispose(); });
    g.clear();
    if (!model) return;
    const { k, cx, cy } = model;
    const X = (x: number) => (x - cx) * k, Z = (y: number) => -(y - cy) * k;
    const slabT = 0.2, beamH = 0.5;
    const mats = new Map<string, THREE.Material>();
    const mat = (color: number, opacity = 1) => {
      const key = `${color}-${opacity}`;
      if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05, transparent: opacity < 1, opacity }));
      return mats.get(key)!;
    };
    const issueMat = (is?: IssueRow) => !is ? null
      : is.number === selected ? new THREE.MeshStandardMaterial({ color: is.level === "critical" ? COLORS.crit : COLORS.warn, emissive: 0x552222, roughness: 0.5 })
      : mat(is.level === "critical" ? COLORS.crit : COLORS.warn);
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, issue?: IssueRow, rotY = 0) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.rotation.y = rotY;
      if (issue) mesh.userData.issue = issue.number;
      g.add(mesh);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.5 }));
      edges.position.copy(mesh.position); edges.rotation.copy(mesh.rotation);
      g.add(edges);
    };
    const shape = new THREE.Shape(model.outline.map(([x, y]) => new THREE.Vector2(X(x), -Z(y))));
    const slabGeo = new THREE.ExtrudeGeometry(shape, { depth: slabT, bevelEnabled: false });
    const addSlab = (top: number, opacity: number) => {
      const s = new THREE.Mesh(slabGeo, mat(COLORS.slab, opacity));
      s.rotation.x = -Math.PI / 2;
      s.position.y = top - slabT;
      g.add(s);
    };
    if (show.slabs) addSlab(slabT, 1); // фундаментная плита
    for (let f = 0; f < floors; f++) {
      const base = f * height + slabT;
      const clear = height - slabT;
      if (show.columns) for (const c of model.columns)
        box(c.w * k, clear, c.d * k, X(c.x), base + clear / 2, Z(c.y), issueMat(c.issue) ?? mat(COLORS.column), c.issue);
      if (show.walls) for (const w of model.walls) {
        const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * k;
        if (len < 0.05) continue;
        box(len, clear, w.t * k, X((w.x1 + w.x2) / 2), base + clear / 2, Z((w.y1 + w.y2) / 2), mat(COLORS.wall, 0.3), undefined,
          Math.atan2(w.y2 - w.y1, w.x2 - w.x1));
      }
      if (show.beams) for (const b of model.beams)
        box(b.w * k, beamH, b.d * k, X(b.x), base + clear - beamH / 2, Z(b.y), issueMat(b.issue) ?? mat(COLORS.beam), b.issue);
      if (show.slabs) addSlab(base + height, f === floors - 1 ? 0.9 : 0.35);
    }
    const grid = new THREE.GridHelper(Math.ceil(model.span * 2.5), Math.ceil(model.span * 2.5) / 2, 0x334155, 0x1e293b);
    g.add(grid);
  }, [model, floors, height, show, selected]);

  useEffect(() => { resetView(); }, [model]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = model ? { critical: [...model.columns, ...model.beams].filter((b) => b.issue?.level === "critical").length,
    other: [...model.columns, ...model.beams].filter((b) => b.issue && b.issue.level !== "critical").length } : null;
  const missing = issues.filter((i) => i.x === null).length;

  return (
    <div className="relative h-full min-h-[460px] overflow-hidden rounded-xl">
      <div ref={mount} className="absolute inset-0" />
      {!model && (
        <div className="absolute inset-0 flex items-center justify-center px-8 text-center text-sm text-muted">
          {tooBig
            ? tr("3D-модель строится для планов КЖ с колоннами и стенами. На этом чертеже {n} элементов — это не план каркаса (например, ОВ или ЭОМ), объём по нему не построить.", { n: size })
            : tr("Недостаточно геометрии для 3D-модели: нужны колонны (небольшие замкнутые контуры) или стены.")}
        </div>
      )}
      <div className="absolute left-3 top-3 w-52 space-y-2 rounded-lg border border-line-strong bg-bg/85 p-3 text-xs">
        <label className="flex items-center justify-between gap-2">{tr("Этажей")}
          <input type="number" min={1} max={40} value={floors} onChange={(e) => setFloors(Math.max(1, Math.min(40, Number(e.target.value) || 1)))}
            className="w-16 rounded border border-line-strong bg-panel2 px-2 py-1 text-right font-mono" /></label>
        <label className="flex items-center justify-between gap-2">{tr("Высота этажа, м")}
          <input type="number" min={2.4} max={8} step={0.1} value={height} onChange={(e) => setHeight(Math.max(2.4, Math.min(8, Number(e.target.value) || 3)))}
            className="w-16 rounded border border-line-strong bg-panel2 px-2 py-1 text-right font-mono" /></label>
        <div className="grid grid-cols-2 gap-1 border-t border-line pt-2">
          {([["columns", tr("Колонны")], ["beams", tr("Балки")], ["walls", tr("Стены")], ["slabs", tr("Плиты")]] as const).map(([key, label]) => (
            <label key={key} className="flex items-center gap-1.5">
              <input type="checkbox" checked={show[key]} onChange={() => setShow((s) => ({ ...s, [key]: !s[key] }))} />{label}
            </label>
          ))}
        </div>
        <button onClick={resetView} className="flex w-full items-center justify-center gap-1.5 rounded border border-line-strong py-1 hover:bg-panel2">
          <RotateCcw size={12} /> {tr("Сбросить вид")}
        </button>
      </div>
      <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-line bg-bg/80 px-3 py-2 text-[11px] text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-[2px] bg-crit" />{tr("критично")}{counts ? `: ${counts.critical}` : ""}</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-[2px] bg-warn" />{tr("замечание")}{counts ? `: ${counts.other}` : ""}</span>
        {missing > 0 && <span>{tr("нет на чертеже:")} {missing} {tr("(в 3D не показаны)")}</span>}
        <span className="ml-auto">{tr("Приблизительная модель: план повторён на каждом этаже · ЛКМ — вращать, колесо — масштаб, ПКМ — сдвиг")}</span>
      </div>
    </div>
  );
}
