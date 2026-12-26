"use client";

import { useEffect, useState } from "react";
import { LiveVideo } from "../LiveVideo";
import { CameraAnalyze, type Observation } from "../CameraAnalyze";

interface Cam {
  id: string;
  name: string;
  type: string;
  source: string;
  status: string;
  thumbnail_url?: string;
  source_url?: string;
  stream_url?: string;
  video_url?: string;
  protocol?: string;
  attribution?: string;
  city?: string;
  region?: string;
  country_code?: string;
}

const SOURCE_COLORS: Record<string, string> = {
  caltrans: "#4cc2ff",
  "tfl-jamcams": "#f72585",
  windy: "#06d6a0",
  "youtube-live": "#ff5252",
};

function Tile({ cam, index, onOpen }: { cam: Cam; index: number; onOpen: (c: Cam) => void }) {
  const [t, setT] = useState(() => Date.now());

  useEffect(() => {
    if (cam.protocol === "embed" || !cam.thumbnail_url) return;
    const stagger = (index % 12) * 250;
    const id = setInterval(() => setT(Date.now()), 30000 + stagger);
    return () => clearInterval(id);
  }, [cam.protocol, cam.thumbnail_url, index]);

  const src =
    cam.protocol === "embed"
      ? cam.thumbnail_url
      : cam.source === "windy"
        ? `/api/thumb/${cam.id}?_t=${t}`
        : cam.thumbnail_url
          ? `${cam.thumbnail_url}${cam.thumbnail_url.includes("?") ? "&" : "?"}_t=${t}`
          : undefined;

  return (
    <div
      onClick={() => onOpen(cam)}
      style={{
        position: "relative",
        aspectRatio: "16 / 9",
        background: "#05080b",
        borderRadius: 8,
        overflow: "hidden",
        cursor: "pointer",
        border: "1px solid #16222e",
      }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={cam.name}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <div style={{ display: "grid", placeItems: "center", height: "100%", color: "#456" }}>
          no preview
        </div>
      )}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          padding: "6px 8px",
          fontSize: 11,
          background: "linear-gradient(transparent, rgba(0,0,0,0.85))",
          color: "#e6edf3",
          display: "flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: SOURCE_COLORS[cam.source] ?? "#9fb0c0",
            flex: "none",
          }}
        />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {cam.name}
        </span>
      </div>
    </div>
  );
}

function Focus({ cam, onClose }: { cam: Cam; onClose: () => void }) {
  const [detail, setDetail] = useState<Cam | null>(null);
  const [obs, setObs] = useState<Observation[]>([]);
  const [lowLatency, setLowLatency] = useState(false);
  const [t, setT] = useState(() => Date.now());

  useEffect(() => {
    let stop = false;
    fetch(`/api/cameras/${encodeURIComponent(cam.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (stop || !d?.camera) return;
        setDetail(d.camera);
        setObs(Array.isArray(d.observations) ? (d.observations as Observation[]) : []);
      })
      .catch(() => {});
    const id = setInterval(() => setT(Date.now()), 30000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [cam.id]);

  const c = detail ?? cam;
  const hasLive = !!(c.video_url || c.stream_url);

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.8)",
        display: "grid",
        placeItems: "center",
        zIndex: 20,
        padding: 24,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(900px, 92vw)",
          background: "#0d131a",
          border: "1px solid #1c2530",
          borderRadius: 12,
          padding: 16,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
          <b>{c.name}</b>
          <button className="ghost" onClick={onClose}>
            ✕
          </button>
        </div>
        {c.protocol === "embed" && c.source_url ? (
          <div
            style={{
              position: "relative",
              paddingTop: "56.25%",
              borderRadius: 8,
              overflow: "hidden",
              background: "#000",
            }}
          >
            <iframe
              src={c.source_url}
              title={c.name}
              allow="encrypted-media; picture-in-picture"
              allowFullScreen
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
            />
          </div>
        ) : hasLive ? (
          <>
            <LiveVideo cam={c} lowLatency={lowLatency} />
            {c.stream_url && (
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  marginTop: 6,
                  fontSize: 12,
                  color: "#9fb0c0",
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
        ) : c.thumbnail_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={
              c.source === "windy"
                ? `/api/thumb/${c.id}?_t=${t}`
                : `${c.thumbnail_url}${c.thumbnail_url.includes("?") ? "&" : "?"}_t=${t}`
            }
            alt={c.name}
            style={{ width: "100%", display: "block", borderRadius: 8 }}
          />
        ) : null}
        <div style={{ marginTop: 8, fontSize: 12, color: "#9fb0c0" }}>
          {[c.city, c.region, c.country_code].filter(Boolean).join(" · ")}
          {c.attribution ? ` · ${c.attribution}` : ""}
        </div>
        <CameraAnalyze
          key={c.id}
          camId={c.id}
          canAnalyze={c.protocol !== "embed"}
          initialObservations={obs}
        />
      </div>
    </div>
  );
}

export default function Multiview() {
  const [cams, setCams] = useState<Cam[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [focus, setFocus] = useState<Cam | null>(null);
  const [label, setLabel] = useState("");

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const parts = ["type", "source", "country", "q", "place"]
      .map((k) => (sp.get(k) ? `${k}=${sp.get(k)}` : ""))
      .filter(Boolean);
    setLabel(parts.join(" · ") || "all cameras");

    const query = new URLSearchParams(sp);
    if (!query.get("bbox") && !query.get("place")) query.set("bbox", "-180,-85,180,85");
    query.set("limit", "60");

    fetch(`/api/cameras/search?${query.toString()}`)
      .then((r) => (r.ok ? r.json() : { cameras: [], total: 0 }))
      .then((d) => {
        setCams(Array.isArray(d.cameras) ? d.cameras : []);
        setTotal(Number(d.total ?? 0));
      })
      .catch(() => {
        setCams([]);
        setTotal(0);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <div style={{ minHeight: "100vh", background: "#0b0f14", color: "#e6edf3" }}>
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          padding: "12px 18px",
          borderBottom: "1px solid #1c2530",
          position: "sticky",
          top: 0,
          background: "#0d131a",
          zIndex: 5,
        }}
      >
        <a href="/" style={{ color: "#4cc2ff", textDecoration: "none" }}>
          ← map
        </a>
        <b>
          Cam<span style={{ color: "#4cc2ff" }}>Forge</span> multiview
        </b>
        <span style={{ fontSize: 13, color: "#9fb0c0" }}>
          {loading ? "loading…" : `${cams.length} of ${total} · ${label}`}
        </span>
      </header>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
          gap: 10,
          padding: 12,
        }}
      >
        {cams.map((c, i) => (
          <Tile key={c.id} cam={c} index={i} onOpen={setFocus} />
        ))}
      </div>
      {!loading && cams.length === 0 && (
        <div style={{ padding: 40, textAlign: "center", color: "#6f8091" }}>
          No cameras for this filter. <a href="/">Back to the map</a>.
        </div>
      )}

      {focus && <Focus cam={focus} onClose={() => setFocus(null)} />}
    </div>
  );
}
