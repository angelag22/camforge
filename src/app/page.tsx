"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { LiveVideo } from "./LiveVideo";
import { CameraAnalyze, type Observation } from "./CameraAnalyze";

// Friendly labels for source ids; unknown ids fall back to the raw id.
const SOURCE_LABELS: Record<string, string> = {
  caltrans: "Caltrans (California)",
  "tfl-jamcams": "TfL (London)",
  windy: "Windy (global)",
  "youtube-live": "YouTube Live",
  wsdot: "WSDOT (Washington)",
  vegvesen: "Norway (Vegvesen)",
};

const TYPE_COLORS: Record<string, string> = {
  traffic: "#4cc2ff",
  weather: "#ffd166",
  tourism: "#06d6a0",
  marine: "#4361ee",
  aviation: "#b5179e",
  wildlife: "#90be6d",
  "public-space": "#f72585",
};

const DARK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    carto: {
      type: "raster",
      tiles: [
        "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        ],
      tileSize: 256,
      attribution: "© OpenStreetMap · © CARTO",
    },
  },
  layers: [{ id: "carto", type: "raster", source: "carto" }],
};

interface Cam {
  id: string;
  name: string;
  type: string;
  source: string;
  status: string;
  lat: number;
  lon: number;
  thumbnail_url?: string;
  source_url?: string;
  stream_url?: string;
  video_url?: string;
  relay_url?: string;
  protocol?: string;
  attribution?: string;
  city?: string;
  region?: string;
  country_code?: string;
}

export default function Home() {
  const mapRef = useRef<maplibregl.Map | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [place, setPlace] = useState("");
  const [type, setType] = useState("");
  const [source, setSource] = useState("");
  const [country, setCountry] = useState("");
  const [q, setQ] = useState("");
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<{ cameras: number; sources: number } | null>(null);
  const [sourceList, setSourceList] = useState<{ source_id: string; n: number }[]>([]);

  const [selected, setSelected] = useState<Cam | null>(null);
  const [selectedObs, setSelectedObs] = useState<Observation[]>([]);
  const [tick, setTick] = useState(0); // drives live snapshot refresh

  const [osintScope, setOsintScope] = useState("");
  const [osintResult, setOsintResult] = useState<any>(null);
  const [osintBusy, setOsintBusy] = useState(false);

  // Live playback (HLS-first, WebRTC opt-in) is handled by <LiveVideo>.
  const [lowLatency, setLowLatency] = useState(false);

  async function osintScan() {
    if (!osintScope.trim()) return;
    setOsintBusy(true);
    setOsintResult(null);
    try {
      const res = await fetch("/api/osint/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: osintScope.trim(), engine: "shodan" }),
      });
      setOsintResult({ status: res.status, ...(await res.json()) });
    } finally {
      setOsintBusy(false);
    }
  }

  const runSearch = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;
    const b = map.getBounds();
    const params = new URLSearchParams({
      bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].join(","),
      limit: "800",
    });
    if (type) params.set("type", type);
    if (source) params.set("source", source);
    if (country) params.set("country", country);
    if (q) params.set("q", q);
    const res = await fetch(`/api/cameras/search?${params}`);
    if (!res.ok) return;
    const data = await res.json();
    setTotal(data.total ?? 0);
    const cams: Cam[] = Array.isArray(data.cameras) ? data.cameras : [];
    const fc = {
      type: "FeatureCollection" as const,
      features: cams.map((c) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [c.lon, c.lat] },
        properties: c as unknown as Record<string, unknown>,
      })),
    };
    const src = map.getSource("cameras") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(fc as unknown as GeoJSON.FeatureCollection);
  }, [type, source, q, country]);

  const scheduleSearch = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void runSearch(), 350);
  }, [runSearch]);

  // The moveend handler is bound once at mount; point it at the latest closure
  // so active filters (which live in runSearch's deps) survive map movement.
  const scheduleSearchRef = useRef(scheduleSearch);
  const countryMountedRef = useRef(false);
  scheduleSearchRef.current = scheduleSearch;

  // Init map once.
  useEffect(() => {
    if (!countryMountedRef.current) {
      countryMountedRef.current = true;
      return;
    }
    scheduleSearchRef.current();
  }, [country]);

  useEffect(() => {
    if (mapRef.current || !containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DARK_STYLE,
      center: [-119, 36.2], // California — where most of the seeded cams are
      zoom: 5,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl(), "top-left");

    map.on("load", () => {
      map.addSource("cameras", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      const colorMatch: any = ["match", ["get", "type"]];
      for (const [t, c] of Object.entries(TYPE_COLORS)) colorMatch.push(t, c);
      colorMatch.push("#9fb0c0");
      map.addLayer({
        id: "cam-layer",
        type: "circle",
        source: "cameras",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 3, 12, 6],
          "circle-color": colorMatch,
          "circle-stroke-width": 1,
          "circle-stroke-color": "#0b0f14",
          "circle-opacity": 0.9,
        },
      });
      map.on("mouseenter", "cam-layer", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "cam-layer", () => {
        map.getCanvas().style.cursor = "";
      });
      map.on("click", "cam-layer", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        void openCamera((f.properties as any).id as string);
      });
      void runSearch();
    });
    map.on("moveend", () => scheduleSearchRef.current());

    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetch("/api/stats")
      .then((r) => r.json())
      .then((d) => {
        setStats(d.totals);
        if (Array.isArray(d.bySource)) {
          setSourceList(d.bySource.map((s: { source_id: string; n: string | number }) => ({
            source_id: s.source_id,
            n: Number(s.n),
          })));
        }
      })
      .catch(() => {});
  }, []);

  // Live in-app monitor: refresh snapshots every few seconds and auto-start the
  // stream relay so a selected camera plays live from OUR system, not the source.
  useEffect(() => {
    if (!selected) return;
    setTick(Date.now());
    if (selected.protocol === "http-snapshot") {
      const t = setInterval(() => setTick(Date.now()), 30000);
      return () => clearInterval(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  async function openCamera(id: string) {
    const res = await fetch(`/api/cameras/${id}`);
    if (!res.ok) return;
    const data = await res.json();
    setSelected(data.camera as Cam);
    setSelectedObs(Array.isArray(data.observations) ? (data.observations as Observation[]) : []);
  }

  async function goToPlace(e?: React.FormEvent) {
    e?.preventDefault();
    if (!place.trim()) {
      void runSearch();
      return;
    }
    const res = await fetch(`/api/geocode?q=${encodeURIComponent(place)}`);
    if (!res.ok) return;
    const g = await res.json();
    mapRef.current?.fitBounds(
      [
        [g.bbox[0], g.bbox[1]],
        [g.bbox[2], g.bbox[3]],
      ],
      { padding: 40, maxZoom: 14, duration: 800 },
    );
    // moveend fires runSearch automatically
  }

  return (
    <div id="app">
      <header className="topbar">
        <div className="brand">
          Cam<span>Forge</span>
        </div>
        <div className="stats">
          <div>
            <b>{stats?.cameras ?? "…"}</b> public cams
          </div>
          <div>
            <b>{stats?.sources ?? "…"}</b> sources
          </div>
          <div>
            <b>{total}</b> in view
          </div>
        </div>
        <nav style={{ marginLeft: "auto", display: "flex", gap: 14, fontSize: 13 }}>
          <a href="/multiview">▦ Multiview</a>
          <a href="/osint">◎ Exposure OSINT</a>
          <a href="/guide">❔ Guide</a>
        </nav>
      </header>

      <aside className="sidebar">
        <h2>Target a place</h2>
        <form onSubmit={goToPlace}>
          <div className="field">
            <label>Zone · country · city · landmark</label>
            <input
              value={place}
              onChange={(e) => setPlace(e.target.value)}
              placeholder="e.g. Los Angeles, London, France"
            />
          </div>
          <button className="primary" type="submit">
            Go
          </button>
        </form>

        <h2>Filters</h2>
        <div className="field">
          <label>Type</label>
          <select
            value={type}
            onChange={(e) => {
              setType(e.target.value);
            }}
          >
            <option value="">all types</option>
            {Object.keys(TYPE_COLORS).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Source</label>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">all sources</option>
            {sourceList.map((s) => (
              <option key={s.source_id} value={s.source_id}>
                {(SOURCE_LABELS[s.source_id] ?? s.source_id)} ({s.n})
              </option>
            ))}
          </select>
          <select value={country} onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => setCountry(e.target.value)}>
            <option value="">Todos</option>
            <option value="FR">FR</option>
            <option value="ES">ES</option>
            <option value="AD">AD</option>
          </select>
        </div>
        <div className="field">
          <label>Text in name</label>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g. bridge, tunnel, pier"
          />
        </div>
        <button className="ghost" onClick={() => void runSearch()}>
          Apply filters to view
        </button>
        <a
          className="ghost"
          style={{ display: "block", textAlign: "center", marginTop: 8, textDecoration: "none" }}
          href={`/multiview?${new URLSearchParams({
            ...(type ? { type } : {}),
            ...(source ? { source } : {}),
            ...(q ? { q } : {}),
            ...(place ? { place } : {}),
          }).toString()}`}
        >
          ▦ Open multiview wall
        </a>

        <h2>Exposure OSINT (authorized)</h2>
        <div className="field">
          <label>Authorized scope only</label>
          <input
            value={osintScope}
            onChange={(e) => setOsintScope(e.target.value)}
            placeholder="net:203.0.113.0/24 · asn:AS64500"
          />
        </div>
        <button className="ghost" onClick={() => void osintScan()} disabled={osintBusy}>
          {osintBusy ? "Scanning…" : "Scan exposure (Shodan, metadata-only)"}
        </button>
        {osintResult && (
          <div className="analysis" style={{ marginTop: 10 }}>
            {osintResult.error ? (
              <>
                <div className="alert-warning">
                  {osintResult.status === 403 ? "🚫 " : ""}
                  {osintResult.error}
                </div>
                {osintResult.reason && <div className="muted">{osintResult.reason}</div>}
                {osintResult.howto && <div className="muted">{osintResult.howto}</div>}
                {osintResult.hint && <div className="muted">{osintResult.hint}</div>}
              </>
            ) : (
              <div>
                Found <b>{osintResult.total}</b> · stored <b>{osintResult.stored}</b>{" "}
                exposure records. Route to responsible disclosure.
              </div>
            )}
          </div>
        )}

        <h2>About</h2>
        <p className="muted">
          Public-by-design feeds only. Audio is stripped at relay. The OSINT
          exposure module is scoped to authorized assets. Click a marker to open a
          camera and run the AI relay.
        </p>
      </aside>

      <div id="map" ref={containerRef}>
        <div className="legend">
          {Object.entries(TYPE_COLORS).map(([t, c]) => (
            <div className="row" key={t}>
              <span className="dot" style={{ background: c }} />
              {t}
            </div>
          ))}
        </div>

        {selected && (
          <div className="panel">
            <button
              className="ghost"
              style={{ float: "right" }}
              onClick={() => setSelected(null)}
            >
              ✕
            </button>
            <h3>{selected.name}</h3>
            <div className="meta">
              <span className="badge">{selected.type}</span>
              <span className="badge">{selected.source}</span>
              {[selected.city, selected.region, selected.country_code]
                .filter(Boolean)
                .join(" · ")}
            </div>
            {selected.protocol === "embed" ? (
              selected.source_url && (
                <div
                  style={{
                    position: "relative",
                    paddingTop: "56.25%",
                    borderRadius: 8,
                    overflow: "hidden",
                    marginBottom: 8,
                  }}
                >
                  <iframe
                    src={selected.source_url}
                    title={selected.name}
                    allow="accelerometer; encrypted-media; picture-in-picture"
                    allowFullScreen
                    style={{
                      position: "absolute",
                      inset: 0,
                      width: "100%",
                      height: "100%",
                      border: 0,
                    }}
                  />
                </div>
              )
            ) : selected.video_url || selected.stream_url ? (
              <>
                <LiveVideo cam={selected} lowLatency={lowLatency} />
                {selected.stream_url && (
                  <label
                    className="muted"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      marginTop: 6,
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={lowLatency}
                      onChange={(e) => setLowLatency(e.target.checked)}
                    />
                    ⚡ low-latency (WebRTC) — falls back to HLS
                  </label>
                )}
              </>
            ) : (
              selected.thumbnail_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={
                    selected.source === "windy"
                      ? `/api/thumb/${selected.id}?_t=${tick}`
                      : `${selected.thumbnail_url}?_t=${tick}`
                  }
                  alt={selected.name}
                />
              )
            )}
            {selected.attribution && <div className="attr">{selected.attribution}</div>}

            <CameraAnalyze
              key={selected.id}
              camId={selected.id}
              canAnalyze={selected.protocol !== "embed"}
              initialObservations={selectedObs}
            />
          </div>
        )}
      </div>
    </div>
  );
}
