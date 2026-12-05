"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import maplibregl, { type GeoJSONSource, type StyleSpecification } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { tr } from "@/lib/i18n";

type LngLat = [number, number];
export interface Osm3D { id: number; name: string; levels: string | null; height?: string | null; coords: LngLat[] }

/** Высота существующего здания: тег height, иначе этажность × 3 м, иначе 9 м. */
function osmHeight(b: Osm3D) {
  const h = parseFloat(String(b.height ?? "").replace(",", "."));
  if (h > 0) return h;
  const lv = parseFloat(String(b.levels ?? ""));
  return lv > 0 ? lv * 3 : 9;
}

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const poly = (ring: LngLat[], props: Record<string, unknown>): GeoJSON.Feature => ({
  type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring : [...ring, ring[0]]] },
});

const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    sat: { type: "raster", tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256, maxzoom: 17, attribution: "Спутник © Esri, Maxar, Earthstar Geographics" },
    street: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19,
      attribution: "© участники OpenStreetMap" },
  },
  layers: [
    { id: "sat", type: "raster", source: "sat" },
    { id: "street", type: "raster", source: "street", layout: { visibility: "none" } },
  ],
};

export default function SiteMap3D({ center, building, buildingOk, buildingHeight, parcel, others, osm, onMove, onDrop, onView }: {
  center: { lng: number; lat: number };
  building: LngLat[] | null; buildingOk: boolean; buildingHeight: number;
  parcel: LngLat[] | null;
  others: { name: string; ring: LngLat[]; height: number }[];
  osm: Osm3D[];
  onMove(lng: number, lat: number): void; onDrop(): void;
  onView(s: number, w: number, n: number, e: number): void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [base, setBase] = useState<"sat" | "street">("sat");
  const cb = useRef({ onMove, onDrop, onView });
  cb.current = { onMove, onDrop, onView };
  const centerRef = useRef(center);
  centerRef.current = center;

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({ container: el.current, style: STYLE, center: [center.lng, center.lat], zoom: 17.3,
      pitch: 58, bearing: -25, maxPitch: 80, attributionControl: false });
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: tr("Контуры зданий © OpenStreetMap (ODbL)") }));
    m.addControl(new maplibregl.ScaleControl({ unit: "metric" }));
    m.on("load", () => {
      for (const id of ["osm", "others", "parcel", "bld"]) m.addSource(id, { type: "geojson", data: fc([]) });
      m.addLayer({ id: "osm", type: "fill-extrusion", source: "osm",
        paint: { "fill-extrusion-color": "#cbd5e1", "fill-extrusion-height": ["get", "h"], "fill-extrusion-opacity": 0.82 } });
      m.addLayer({ id: "others", type: "fill-extrusion", source: "others",
        paint: { "fill-extrusion-color": "#60a5fa", "fill-extrusion-height": ["get", "h"], "fill-extrusion-opacity": 0.75 } });
      m.addLayer({ id: "parcel-fill", type: "fill", source: "parcel", paint: { "fill-color": "#facc15", "fill-opacity": 0.08 } });
      m.addLayer({ id: "parcel", type: "line", source: "parcel", paint: { "line-color": "#facc15", "line-width": 2.5, "line-dasharray": [2, 1.5] } });
      m.addLayer({ id: "bld", type: "fill-extrusion", source: "bld",
        paint: { "fill-extrusion-color": ["get", "color"], "fill-extrusion-height": ["get", "h"], "fill-extrusion-opacity": 0.9 } });
      setReady(true);
      const b = m.getBounds();
      cb.current.onView(b.getSouth(), b.getWest(), b.getNorth(), b.getEast());
    });
    m.on("moveend", () => {
      if (m.getZoom() < 15) return;
      const b = m.getBounds();
      cb.current.onView(b.getSouth(), b.getWest(), b.getNorth(), b.getEast());
    });
    // перетаскивание здания проекта мышью
    m.on("mouseenter", "bld", () => { m.getCanvas().style.cursor = "move"; });
    m.on("mouseleave", "bld", () => { m.getCanvas().style.cursor = ""; });
    m.on("mousedown", "bld", (e) => {
      e.preventDefault();
      m.dragPan.disable();
      const start = e.lngLat, c0 = { ...centerRef.current };
      const move = (ev: maplibregl.MapMouseEvent) =>
        cb.current.onMove(c0.lng + (ev.lngLat.lng - start.lng), c0.lat + (ev.lngLat.lat - start.lat));
      const up = () => { m.off("mousemove", move); m.dragPan.enable(); cb.current.onDrop(); };
      m.on("mousemove", move);
      m.once("mouseup", up);
    });
    m.on("error", (e) => console.warn("maplibre:", e.error?.message ?? e));
    if (process.env.NODE_ENV === "development") (window as unknown as { __cc3d?: maplibregl.Map }).__cc3d = m;
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.setLayoutProperty("sat", "visibility", base === "sat" ? "visible" : "none");
    m.setLayoutProperty("street", "visibility", base === "street" ? "visible" : "none");
  }, [base, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("osm") as GeoJSONSource).setData(fc(osm.filter((b) => b.coords.length >= 4).map((b) => poly(b.coords, { h: osmHeight(b) }))));
  }, [osm, ready]);
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("others") as GeoJSONSource).setData(fc(others.map((o) => poly(o.ring, { h: o.height }))));
    (m.getSource("parcel") as GeoJSONSource).setData(fc(parcel && parcel.length >= 3 ? [poly(parcel, {})] : []));
    (m.getSource("bld") as GeoJSONSource).setData(fc(building ? [poly(building, { h: buildingHeight, color: buildingOk ? "#22c55e" : "#ef4444" })] : []));
  }, [others, parcel, building, buildingOk, buildingHeight, ready]);

  return (
    <div className="absolute inset-0" style={{ background: "#0b1220" }}>
      {/* стиль maplibre задаёт .maplibregl-map {position: relative} — позиционируем инлайном, иначе высота 0 */}
      <div ref={el} style={{ position: "absolute", inset: 0 }} />
      <div className="absolute left-3 top-3 z-10 flex gap-1 rounded-lg border border-line-strong bg-bg/90 p-1 text-xs">
        {([["sat", "Спутник"], ["street", "Схема (OSM)"]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setBase(k)} className={`rounded-md px-2 py-1 ${base === k ? "bg-accent/25 text-fg" : "text-muted hover:text-fg"}`}>{tr(l)}</button>
        ))}
      </div>
      <div className="pointer-events-none absolute bottom-8 left-3 rounded-md border border-line bg-bg/85 px-2.5 py-1 text-[11px] text-muted">
        {tr("Перетащите здание мышью · правая кнопка или Ctrl — наклон и поворот карты")}
      </div>
    </div>
  );
}
