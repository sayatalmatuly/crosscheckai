"use client";
import { tr } from "@/lib/i18n";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { area as turfArea, booleanIntersects, buffer, difference, featureCollection, intersect, polygon } from "@turf/turf";
import type { Feature, Polygon, MultiPolygon } from "geojson";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Crosshair, Info, MapPin, Move, PenLine, RotateCw, Trash2, X } from "lucide-react";
import { apiFetch, send, STATUS, usePoll, type ProjectStatus } from "@/lib/api";
import { Badge } from "./ui";
import SiteMap3D from "./SiteMap3D";

type LngLat = [number, number];
interface Site { parcel?: LngLat[]; setback?: number; building?: { lng: number; lat: number; rotation: number }; drawing_id?: number;
  floors?: number; floor_height?: number }
interface Footprint { points: [number, number][]; source: string; width: number; depth: number; area: number }
interface MapProject {
  id: number; name: string; city: string; status: ProjectStatus; is_demo: boolean; critical: number; site: Site;
  drawing: { id: number; name: string } | null; drawings: { id: number; name: string }[]; footprint: Footprint | null;
}
interface OsmBuilding { id: number; name: string; kind: string; levels: string | null; height?: string | null; coords: LngLat[] }

const M_LAT = 110540;
const mLng = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);

/** Контур здания (м, относительно центра) → координаты на карте с поворотом по часовой стрелке. */
function placeFootprint(fp: Footprint, b: { lng: number; lat: number; rotation: number }): LngLat[] {
  const t = (b.rotation * Math.PI) / 180;
  const ring = fp.points.map(([x, y]) => {
    const xr = x * Math.cos(t) + y * Math.sin(t);
    const yr = -x * Math.sin(t) + y * Math.cos(t);
    return [b.lng + xr / mLng(b.lat), b.lat + yr / M_LAT] as LngLat;
  });
  return [...ring, ring[0]];
}
const closeRing = (r: LngLat[]) => (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) ? [...r, r[0]] : r);
const toLatLngs = (r: LngLat[]) => r.map(([lng, lat]) => L.latLng(lat, lng));
const centroid = (r: LngLat[]) => {
  const pts = r.slice(0, closeRing(r).length - 1 || r.length);
  return { lng: pts.reduce((s, p) => s + p[0], 0) / pts.length, lat: pts.reduce((s, p) => s + p[1], 0) / pts.length };
};

interface Check { ok: boolean; outside: number; conflicts: { name: string; area: number }[]; noParcel: boolean }

function evaluate(building: LngLat[], site: Site, osm: OsmBuilding[], others: { name: string; ring: LngLat[] }[]): Check {
  const b = polygon([building]);
  const conflicts: { name: string; area: number }[] = [];
  let outside = 0;
  const noParcel = !site.parcel || site.parcel.length < 3;
  if (!noParcel) {
    let inner: Feature<Polygon | MultiPolygon> | null = polygon([closeRing(site.parcel!)]);
    if (site.setback && site.setback > 0) inner = buffer(inner, -site.setback, { units: "meters" }) ?? null;
    if (!inner) outside = turfArea(b);
    else {
      const diff = difference(featureCollection([b, inner]));
      outside = diff ? turfArea(diff) : 0;
    }
  }
  // быстрый отсев по рамке, затем точное пересечение
  const xs = building.map((p) => p[0]), ys = building.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const near = (ring: LngLat[]) => ring.some(([x, y]) => x >= x0 - 0.0006 && x <= x1 + 0.0006 && y >= y0 - 0.0006 && y <= y1 + 0.0006);
  const test = (name: string, ring: LngLat[]) => {
    if (ring.length < 4 || !near(ring)) return;
    const o = polygon([closeRing(ring)]);
    if (!booleanIntersects(b, o)) return;
    const inter = intersect(featureCollection([b, o]));
    const a = inter ? turfArea(inter) : 0;
    if (a > 0.5) conflicts.push({ name, area: a });
  };
  for (const o of osm) test(o.name ? `«${o.name}»` : tr("здание OSM №{id}", { id: o.id }), o.coords);
  for (const o of others) test(tr("проект «{name}»", { name: o.name }), o.ring);
  return { ok: !noParcel && outside < 0.1 && conflicts.length === 0, outside, conflicts, noParcel };
}

export default function SiteMap({ projectId, compact = false }: { projectId?: number; compact?: boolean }) {
  const { data, error, reload } = usePoll<{ center: [number, number]; projects: MapProject[] }>("/api/map", 5000);
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<{ osm: L.LayerGroup; projects: L.LayerGroup; edit: L.LayerGroup } | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(projectId ?? null);
  const [site, setSite] = useState<Site | null>(null); // локальная копия участка выбранного проекта
  const dirty = useRef(false);
  const dragging = useRef(false);
  const [mode, setMode] = useState<"move" | "draw">("move");
  const [draft, setDraft] = useState<LngLat[]>([]);
  const [osm, setOsm] = useState<Map<number, OsmBuilding>>(new Map());
  const [osmState, setOsmState] = useState<{ loading: boolean; error: string | null; note: string | null }>({ loading: false, error: null, note: null });
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [zoom, setZoom] = useState(14);
  const [view, setView] = useState<"2d" | "3d">("2d");

  const projects = useMemo(() => data?.projects ?? [], [data]);
  const sel = projects.find((p) => p.id === selectedId) ?? null;

  // выбор проекта по умолчанию
  useEffect(() => {
    if (selectedId === null && projects.length) setSelectedId((projects.find((p) => p.site?.parcel) ?? projects[0]).id);
  }, [projects, selectedId]);
  // локальная копия участка: берём с сервера, пока пользователь ничего не меняет
  useEffect(() => {
    if (sel && !dirty.current && !dragging.current) setSite(sel.site ?? {});
  }, [sel]);

  // ---------------------------------------------------------------- карта
  useEffect(() => {
    if (!mapEl.current || map.current) return;
    const m = L.map(mapEl.current, { center: [44.8488, 65.5092], zoom: 14, zoomControl: true, attributionControl: true });
    const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 20, maxNativeZoom: 17, // по Кызылорде у Esri снимки есть до 17-го масштаба, дальше — увеличение
      attribution: tr("Спутник © Esri, Maxar, Earthstar Geographics"),
    });
    const street = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 20, maxNativeZoom: 19, attribution: tr("© участники OpenStreetMap"),
    });
    sat.addTo(m);
    L.control.layers({ [tr("Спутник")]: sat, [tr("Схема (OSM)")]: street }, {}, { position: "topright" }).addTo(m);
    L.control.scale({ imperial: false }).addTo(m);
    m.attributionControl.addAttribution(tr("Контуры зданий © OpenStreetMap (ODbL)"));
    layers.current = { osm: L.layerGroup().addTo(m), projects: L.layerGroup().addTo(m), edit: L.layerGroup().addTo(m) };
    m.on("zoomend", () => setZoom(m.getZoom()));
    map.current = m;
    setTimeout(() => m.invalidateSize(), 50);
    return () => { m.remove(); map.current = null; };
  }, []);

  // ---------------------------------------------------------------- здания OpenStreetMap
  const loadOsm = useCallback(async (s: number, w: number, n: number, e: number) => {
    setOsmState((x) => ({ ...x, loading: true }));
    try {
      const r = await apiFetch(`/api/osm/buildings?bbox=${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || tr("ошибка {code}", { code: r.status }));
      if (j.too_large) { setOsmState({ loading: false, error: null, note: tr("Приблизьте карту, чтобы загрузить контуры зданий") }); return; }
      setOsm((prev) => {
        const next = new Map(prev);
        for (const b of j.buildings as OsmBuilding[]) next.set(b.id, b);
        return next;
      });
      setOsmState({ loading: false, error: null, note: null });
    } catch (x) {
      setOsmState({ loading: false, error: tr("Контуры зданий не загружены: {e}. Карта и участок работают, проверка — только по границе участка.", { e: (x as Error).message }), note: null });
    }
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const onMove = () => {
      if (m.getZoom() < 16) { setOsmState((x) => ({ ...x, note: tr("Приблизьте карту (масштаб 16+), чтобы показать контуры зданий") })); return; }
      const b = m.getBounds();
      loadOsm(b.getSouth(), b.getWest(), b.getNorth(), b.getEast());
    };
    m.on("moveend", onMove);
    return () => { m.off("moveend", onMove); };
  }, [loadOsm]);

  // при выборе проекта — перелёт к участку и загрузка зданий вокруг
  const focused = useRef<number | null>(null);
  useEffect(() => {
    const m = map.current;
    if (!m || !sel || focused.current === sel.id) return;
    focused.current = sel.id;
    const ring = sel.site?.parcel;
    const c = ring?.length ? centroid(ring) : sel.site?.building ?? null;
    if (c) {
      m.invalidateSize();
      m.setView([c.lat, c.lng], 18, { animate: false });
      setZoom(18);
      loadOsm(c.lat - 0.003, c.lng - 0.004, c.lat + 0.003, c.lng + 0.004);
    }
  }, [sel, loadOsm]);

  // здания OSM подгружаются и вокруг самого здания — его могут утащить далеко от участка
  const requested = useRef(new Set<string>());
  const bLat = site?.building?.lat, bLng = site?.building?.lng;
  useEffect(() => {
    if (bLat === undefined || bLng === undefined) return;
    const key = `${Math.round(bLat / 0.004)}:${Math.round(bLng / 0.004)}`;
    if (requested.current.has(key)) return;
    const t = setTimeout(() => {
      requested.current.add(key);
      loadOsm(bLat - 0.002, bLng - 0.003, bLat + 0.002, bLng + 0.003);
    }, 300);
    return () => clearTimeout(t);
  }, [bLat, bLng, loadOsm]);

  // ---------------------------------------------------------------- проверка размещения
  const buildingRing = useMemo(() => (sel?.footprint && site?.building ? placeFootprint(sel.footprint, site.building) : null), [sel, site]);
  const others = useMemo(() => projects.filter((p) => p.id !== selectedId && p.footprint && p.site?.building)
    .map((p) => ({ name: p.name, ring: placeFootprint(p.footprint!, p.site.building!),
      height: (p.site.floors ?? 5) * (p.site.floor_height ?? 3) })), [projects, selectedId]);
  const osmList = useMemo(() => [...osm.values()], [osm]);
  const check = useMemo(() => (buildingRing && site ? evaluate(buildingRing, site, osmList, others) : null), [buildingRing, site, osmList, others]);

  // ---------------------------------------------------------------- сохранение (с задержкой)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useCallback((next: Site) => {
    if (!selectedId) return;
    dirty.current = true;
    setSaveState("saving");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        await send(`/api/projects/${selectedId}/site`, "PATCH", next);
        setSaveState("saved");
        dirty.current = false;
        reload();
      } catch { setSaveState("error"); }
    }, 400);
  }, [selectedId, reload]);
  const update = useCallback((patch: Partial<Site>, persist = true) => {
    setSite((s) => {
      const next = { ...(s ?? {}), ...patch };
      if (persist) save(next);
      return next;
    });
  }, [save]);

  // ---------------------------------------------------------------- отрисовка
  useEffect(() => {
    const g = layers.current;
    if (!g) return;
    g.osm.clearLayers();
    for (const b of osmList) {
      L.polygon(toLatLngs(b.coords), { color: "#94a3b8", weight: 1, fillColor: "#64748b", fillOpacity: 0.25, interactive: true })
        .bindTooltip(b.name || tr("Здание OSM №{id}", { id: b.id }), { sticky: true }).addTo(g.osm);
    }
  }, [osmList]);

  useEffect(() => {
    const g = layers.current;
    if (!g) return;
    g.projects.clearLayers();
    for (const p of projects) {
      if (p.id === selectedId) continue;
      if (p.site?.parcel?.length) L.polygon(toLatLngs(p.site.parcel), { color: "#cbd5e1", weight: 1.5, dashArray: "5 5", fill: false, interactive: false }).addTo(g.projects);
      if (p.footprint && p.site?.building) {
        L.polygon(toLatLngs(placeFootprint(p.footprint, p.site.building)), { color: "#60a5fa", weight: 1.5, fillColor: "#3b82f6", fillOpacity: 0.3 })
          .bindTooltip(p.name, { sticky: true }).on("click", () => { setSelectedId(p.id); dirty.current = false; })
          .addTo(g.projects);
      }
    }
  }, [projects, selectedId]);

  // выбранный проект: участок, здание, ручки
  useEffect(() => {
    const m = map.current, g = layers.current;
    if (!m || !g) return;
    g.edit.clearLayers();
    if (!site) return;
    if (site.parcel?.length) {
      L.polygon(toLatLngs(site.parcel), { color: "#facc15", weight: 2, dashArray: "6 4", fillColor: "#facc15", fillOpacity: 0.06, interactive: false }).addTo(g.edit);
      if (site.setback && site.setback > 0) {
        const inner = buffer(polygon([closeRing(site.parcel)]), -site.setback, { units: "meters" });
        if (inner && inner.geometry.type === "Polygon")
          L.polygon(toLatLngs(inner.geometry.coordinates[0] as LngLat[]), { color: "#facc15", weight: 1, opacity: 0.6, dashArray: "2 4", fill: false, interactive: false }).addTo(g.edit);
      }
      // вершины участка можно двигать
      if (mode === "move" && zoom >= 16) site.parcel.forEach((pt, i) => {
        const h = L.circleMarker([pt[1], pt[0]], { radius: 5, color: "#facc15", weight: 2, fillColor: "#0b1220", fillOpacity: 1 }).addTo(g.edit);
        h.on("mousedown", (e: L.LeafletMouseEvent) => {
          L.DomEvent.stop(e); dragging.current = true; m.dragging.disable();
          const onMoveV = (ev: L.LeafletMouseEvent) => {
            const parcel = [...(site.parcel ?? [])]; parcel[i] = [ev.latlng.lng, ev.latlng.lat]; update({ parcel }, false);
          };
          const onUp = () => {
            m.off("mousemove", onMoveV); m.off("mouseup", onUp); m.dragging.enable(); dragging.current = false;
            setSite((s) => { if (s) save(s); return s; });
          };
          m.on("mousemove", onMoveV); m.on("mouseup", onUp);
        });
      });
    }
    if (buildingRing && site.building && check) {
      const color = check.ok ? "#4ade80" : "#ef4444";
      const poly = L.polygon(toLatLngs(buildingRing), { color, weight: 2.5, fillColor: color, fillOpacity: 0.35, className: "cursor-move" }).addTo(g.edit);
      poly.bindTooltip(sel?.name ?? "", { sticky: true });
      // перетаскивание здания
      poly.on("mousedown", (e: L.LeafletMouseEvent) => {
        if (mode !== "move") return;
        L.DomEvent.stop(e); dragging.current = true; m.dragging.disable();
        const start = e.latlng, b0 = { ...site.building! };
        const onMoveB = (ev: L.LeafletMouseEvent) =>
          update({ building: { ...b0, lng: b0.lng + (ev.latlng.lng - start.lng), lat: b0.lat + (ev.latlng.lat - start.lat) } }, false);
        const onUp = () => {
          m.off("mousemove", onMoveB); m.off("mouseup", onUp); m.dragging.enable(); dragging.current = false;
          setSite((s) => { if (s) save(s); return s; });
        };
        m.on("mousemove", onMoveB); m.on("mouseup", onUp);
      });
      // ручка поворота над зданием (только на крупном масштабе)
      const b = site.building;
      if (zoom >= 16) {
      const r = Math.max(sel!.footprint!.width, sel!.footprint!.depth) / 2 + 6;
      const t = (b.rotation * Math.PI) / 180;
      const hp: [number, number] = [b.lat + (r * Math.cos(t)) / M_LAT, b.lng + (r * Math.sin(t)) / mLng(b.lat)];
      L.polyline([[b.lat, b.lng], hp], { color: "#e2e8f0", weight: 1, dashArray: "3 3", interactive: false }).addTo(g.edit);
      const handle = L.circleMarker(hp, { radius: 7, color: "#e2e8f0", weight: 2, fillColor: "#3b82f6", fillOpacity: 1 })
        .bindTooltip(tr("Потяните, чтобы повернуть здание")).addTo(g.edit);
      handle.on("mousedown", (e: L.LeafletMouseEvent) => {
        L.DomEvent.stop(e); dragging.current = true; m.dragging.disable();
        const onMoveR = (ev: L.LeafletMouseEvent) => {
          const dx = (ev.latlng.lng - b.lng) * mLng(b.lat), dy = (ev.latlng.lat - b.lat) * M_LAT;
          let deg = (Math.atan2(dx, dy) * 180) / Math.PI;
          if (deg < 0) deg += 360;
          if (!(ev.originalEvent as MouseEvent).shiftKey) deg = Math.round(deg); // Shift — плавно
          update({ building: { ...b, rotation: deg } }, false);
        };
        const onUp = () => {
          m.off("mousemove", onMoveR); m.off("mouseup", onUp); m.dragging.enable(); dragging.current = false;
          setSite((s) => { if (s) save(s); return s; });
        };
        m.on("mousemove", onMoveR); m.on("mouseup", onUp);
      });
      }
    }
    if (mode === "draw" && draft.length) {
      L.polyline(toLatLngs(draft), { color: "#facc15", weight: 2 }).addTo(g.edit);
      draft.forEach(([lng, lat]) => L.circleMarker([lat, lng], { radius: 4, color: "#facc15", fillOpacity: 1 }).addTo(g.edit));
    }
  }, [site, buildingRing, check, mode, draft, sel, update, save, zoom]);

  // рисование участка кликами
  useEffect(() => {
    const m = map.current;
    if (!m || mode !== "draw") return;
    const onClick = (e: L.LeafletMouseEvent) => setDraft((d) => [...d, [e.latlng.lng, e.latlng.lat]]);
    m.on("click", onClick);
    m.getContainer().style.cursor = "crosshair";
    return () => { m.off("click", onClick); m.getContainer().style.cursor = ""; };
  }, [mode]);

  const finishDraw = () => {
    if (draft.length < 3) return;
    const c = centroid(draft);
    const next: Partial<Site> = { parcel: draft };
    if (!site?.building) next.building = { lng: c.lng, lat: c.lat, rotation: 0 };
    update(next);
    setDraft([]); setMode("move");
  };
  const centerOnParcel = () => {
    if (!site?.parcel?.length) return;
    const c = centroid(site.parcel);
    update({ building: { lng: c.lng, lat: c.lat, rotation: site.building?.rotation ?? 0 } });
  };
  const placeHere = () => {
    const m = map.current;
    if (!m) return;
    const c = m.getCenter();
    update({ building: { lng: c.lng, lat: c.lat, rotation: site?.building?.rotation ?? 0 } });
  };

  // ---------------------------------------------------------------- панель
  return (
    <div className={`grid gap-4 ${compact ? "lg:grid-cols-[minmax(0,1fr)_320px]" : "xl:grid-cols-[minmax(0,1fr)_340px]"}`}>
      <div className="card relative self-start overflow-hidden p-0">
        <div ref={mapEl} className={`${compact ? "h-[560px]" : "h-[calc(100vh-150px)] min-h-[560px]"} ${view === "3d" ? "cc-hide-leaflet-ui" : ""}`} style={{ background: "#0b1220" }} />
        {view === "3d" && site && (
          <div className="absolute inset-0 z-[600]">
            <SiteMap3D
              center={site.building ?? (site.parcel?.length ? centroid(site.parcel) : { lng: 65.5092, lat: 44.8488 })}
              building={buildingRing} buildingOk={Boolean(check?.ok)}
              buildingHeight={(site.floors ?? 5) * (site.floor_height ?? 3)}
              parcel={site.parcel ?? null} others={others} osm={osmList}
              onMove={(lng, lat) => site.building && update({ building: { ...site.building, lng, lat } }, false)}
              onDrop={() => setSite((s) => { if (s) save(s); return s; })}
              onView={(s_, w, n, e) => loadOsm(s_, w, n, e)} />
          </div>
        )}
        <div className="absolute left-1/2 top-3 z-[700] flex -translate-x-1/2 rounded-lg border border-line-strong bg-bg/90 p-1 text-xs font-semibold">
          {(["2d", "3d"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} className={`rounded-md px-3 py-1 ${view === v ? "bg-accent/25 text-fg" : "text-muted hover:text-fg"}`}>{v.toUpperCase()}</button>
          ))}
        </div>
        {(osmState.note || osmState.loading) && (
          <div className="pointer-events-none absolute bottom-8 left-1/2 z-[500] -translate-x-1/2 rounded-md border border-line-strong bg-bg/90 px-3 py-1.5 text-xs text-muted">
            {osmState.loading ? tr("Загружаю контуры зданий OpenStreetMap…") : osmState.note}
          </div>
        )}
        {mode === "draw" && (
          <div className="absolute left-1/2 top-3 z-[500] flex -translate-x-1/2 items-center gap-2 rounded-md border border-line-strong bg-bg/95 px-3 py-2 text-xs">
            {tr("Кликайте по углам участка ({n} т.)", { n: draft.length })}
            <button className="btn-primary px-2 py-1 text-xs" disabled={draft.length < 3} onClick={finishDraw}>{tr("Готово")}</button>
            <button className="btn px-2 py-1 text-xs" onClick={() => { setDraft([]); setMode("move"); }}><X size={12} /></button>
          </div>
        )}
      </div>

      <aside className="space-y-4">
        {error && <div className="rounded-md border border-warn/40 px-3 py-2 text-xs text-warn">{error}</div>}
        {!compact && (
          <section className="card p-4">
            <h2 className="mb-2 text-sm font-semibold">{tr("Проекты на карте")}</h2>
            <div className="max-h-56 divide-y divide-line overflow-auto">
              {projects.map((p) => (
                <button key={p.id} onClick={() => { setSelectedId(p.id); dirty.current = false; focused.current = null; }}
                  className={`flex w-full items-center gap-2 px-1 py-2 text-left text-sm ${p.id === selectedId ? "text-fg" : "text-muted hover:text-fg"}`}>
                  <MapPin size={14} className={p.id === selectedId ? "text-accent2" : ""} />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  {!p.site?.parcel && <span className="text-[11px]">{tr("нет участка")}</span>}
                </button>
              ))}
            </div>
          </section>
        )}

        {sel && site && (
          <section className="card space-y-3 p-4 text-sm">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="truncate font-semibold">{sel.name}</h2>
                <Badge tone={STATUS[sel.status].tone}>{tr(STATUS[sel.status].label)}</Badge>
              </div>
              {!compact && <Link href={`/projects/${sel.id}`} className="text-xs text-muted hover:text-fg">{tr("Открыть проект")} →</Link>}
            </div>

            {!sel.footprint ? (
              <p className="flex gap-2 text-xs text-muted"><Info size={14} className="mt-0.5 shrink-0" />{tr("У проекта нет чертежа с геометрией — загрузите DXF, чтобы поставить здание на участок.")}</p>
            ) : (
              <>
                <div className={`rounded-md border px-3 py-2 ${!check ? "border-line" : check.ok ? "border-ok/50 bg-ok/10" : "border-crit/50 bg-crit/10"}`}>
                  {!check ? <span className="text-muted">{tr("Здание ещё не размещено")}</span>
                    : check.ok ? <span className="text-ok">{tr("Здание в границах участка, пересечений нет")}</span>
                    : (
                      <ul className="space-y-1 text-crit">
                        {check.noParcel && <li>{tr("Участок не задан — нарисуйте его на карте")}</li>}
                        {check.outside >= 0.1 && <li>{site.setback ? tr("Выходит за границу с отступом {s} м на {a} м²", { s: site.setback, a: check.outside.toFixed(1) }) : tr("Выходит за участок на {a} м²", { a: check.outside.toFixed(1) })}</li>}
                        {check.conflicts.slice(0, 4).map((c, i) => <li key={i}>{tr("Пересекает")} {c.name} ({c.area.toFixed(1)} {tr("м²)")}</li>)}
                        {check.conflicts.length > 4 && <li>{tr("…и ещё")} {check.conflicts.length - 4}</li>}
                      </ul>
                    )}
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted">{tr("Чертёж")}</dt><dd className="truncate text-right">{sel.drawing?.name}</dd>
                  <dt className="text-muted">{tr("Габариты")}</dt><dd className="text-right font-mono">{sel.footprint.width} × {sel.footprint.depth} {tr("м")}</dd>
                  <dt className="text-muted">{tr("Площадь")}</dt><dd className="text-right font-mono">{sel.footprint.area} {tr("м²")}</dd>
                  <dt className="text-muted">{tr("Контур")}</dt><dd className="text-right">{sel.footprint.source}</dd>
                </dl>
                {sel.drawings.length > 1 && (
                  <label className="block text-xs text-muted">{tr("Чертёж для контура")}
                    <select className="input mt-1 py-1.5" value={sel.drawing?.id} onChange={(e) => { update({ drawing_id: Number(e.target.value) }); }}>
                      {sel.drawings.map((d) => <option key={d.id} value={d.id} className="bg-bg">{d.name}</option>)}
                    </select>
                  </label>
                )}
                <label className="block text-xs text-muted">{tr("Поворот здания, °")}
                  <div className="mt-1 flex items-center gap-2">
                    <input type="range" min={0} max={359} value={Math.round(site.building?.rotation ?? 0)} disabled={!site.building}
                      onChange={(e) => site.building && update({ building: { ...site.building, rotation: Number(e.target.value) } })} className="flex-1" />
                    <input type="number" min={0} max={359} value={Math.round(site.building?.rotation ?? 0)} disabled={!site.building}
                      onChange={(e) => site.building && update({ building: { ...site.building, rotation: ((Number(e.target.value) % 360) + 360) % 360 } })}
                      className="w-16 rounded border border-line-strong bg-panel2 px-2 py-1 text-right font-mono text-fg" />
                  </div>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs text-muted">{tr("Этажей")}
                    <input type="number" min={1} max={60} value={site.floors ?? 5}
                      onChange={(e) => update({ floors: Math.max(1, Math.min(60, Number(e.target.value) || 1)) })}
                      className="mt-1 w-full rounded border border-line-strong bg-panel2 px-2 py-1 text-right font-mono text-fg" />
                  </label>
                  <label className="block text-xs text-muted">{tr("Высота этажа, м")}
                    <input type="number" min={2.4} max={8} step={0.1} value={site.floor_height ?? 3}
                      onChange={(e) => update({ floor_height: Math.max(2.4, Math.min(8, Number(e.target.value) || 3)) })}
                      className="mt-1 w-full rounded border border-line-strong bg-panel2 px-2 py-1 text-right font-mono text-fg" />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button className="btn justify-center px-2 text-xs" onClick={centerOnParcel} disabled={!site.parcel?.length}><Crosshair size={14} /> {tr("В центр участка")}</button>
                  <button className="btn justify-center px-2 text-xs" onClick={placeHere}><Move size={14} /> {tr("В центр экрана")}</button>
                </div>
              </>
            )}

            <div className="space-y-2 border-t border-line pt-3">
              <div className="text-xs font-medium">{tr("Участок")}</div>
              <label className="flex items-center justify-between gap-2 text-xs text-muted">{tr("Отступ от границы, м")}
                <input type="number" min={0} max={50} step={0.5} value={site.setback ?? 0}
                  onChange={(e) => update({ setback: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-16 rounded border border-line-strong bg-panel2 px-2 py-1 text-right font-mono text-fg" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button className="btn justify-center px-2 text-xs" onClick={() => { setDraft([]); setMode("draw"); }}><PenLine size={14} /> {site.parcel?.length ? tr("Перерисовать") : tr("Нарисовать")}</button>
                <button className="btn justify-center px-2 text-xs" disabled={!site.parcel?.length} onClick={() => update({ parcel: [] })}><Trash2 size={14} /> {tr("Удалить")}</button>
              </div>
              <p className="text-[11px] text-muted">{tr("Здание перетаскивается мышью, поворот — синей ручкой или полем выше. Углы участка (жёлтые точки) тоже можно двигать.")}</p>
            </div>
            <div className="flex items-center justify-between border-t border-line pt-2 text-[11px] text-muted">
              <span className="flex items-center gap-1"><RotateCw size={12} />{saveState === "saving" ? tr("Сохраняю…") : saveState === "error" ? tr("Не сохранено") : tr("Сохранено")}</span>
              <span>{tr("зданий OSM рядом:")} {osm.size}</span>
            </div>
          </section>
        )}
        {osmState.error && <div className="rounded-md border border-warn/40 px-3 py-2 text-xs text-warn">{osmState.error}</div>}
        <p className="text-[11px] text-muted">{tr("Существующие здания — из OpenStreetMap; там может быть не всё построенное. Сверяйтесь со спутниковым снимком.")}</p>
      </aside>
    </div>
  );
}
