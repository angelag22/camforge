"use client";

import { useEffect, useState } from "react";

// In-app capabilities & usage reference: every tool, feature, endpoint, source,
// and command in CamForge, with how to use it. Static content + live stats.

interface Row {
  name: string;
  meta?: string;
  desc: string;
  code?: string;
}

const CONNECTORS: Row[] = [
  { name: "caltrans", meta: "no key · California", desc: "Caltrans CWWP2 district CCTV. Keyless, redistributable snapshots." },
  { name: "tfl-jamcams", meta: "optional key · London", desc: "TfL JamCams -- short MP4 clips (video_url) + stills. Free key via TFL_APP_KEY." },
  { name: "windy", meta: "key · global", desc: "Windy Webcams -- largest global directory (display-only). Preview URLs expire, so served via the /api/thumb proxy. WINDY_WEBCAMS_API_KEY." },
  { name: "youtube-live", meta: "key · embed-only", desc: "Famous public livecams as official embeds (no frame-grab). YOUTUBE_API_KEY." },
  { name: "wsdot", meta: "free code · Washington", desc: "Washington DOT cameras. WSDOT_ACCESS_CODE." },
  { name: "five11", meta: "per-state keys · US", desc: "US 511 state DOT feeds. JSON array of endpoints in the FIVE11 env var." },
  { name: "vegvesen", meta: "free creds · Norway", desc: "Norway Statens Vegvesen DATEX II. VEGVESEN_DATEX_USER / _PASS." },
];

const API: Row[] = [
  { name: "GET /api/cameras/search", desc: "Geo/attribute search. Filters: bbox, type, source, q (name), region, city, limit.", code: "curl 'http://localhost:3939/api/cameras/search?bbox=-119,36,-118,37&type=traffic&limit=50'" },
  { name: "GET /api/cameras/:id", desc: "Camera detail + last 20 AI observations.", code: "curl http://localhost:3939/api/cameras/<uuid>" },
  { name: "GET /api/stats", desc: "Totals (cameras/sources/observations/exposures) + breakdowns by source/type/country.", code: "curl http://localhost:3939/api/stats" },
  { name: "GET /api/geocode", desc: "Nominatim place -> bounding box (drives 'Target a place').", code: "curl 'http://localhost:3939/api/geocode?q=London'" },
  { name: "GET /api/thumb/:id", desc: "SSRF-safe thumbnail proxy. Re-resolves expired Windy previews; enforces the publication gate before caching." },
  { name: "POST /api/relay/:id", desc: "AI relay: grab the current public frame and return a structured analysis (caption, alert, objects, scene, answer). Persists an observation.", code: "curl -X POST http://localhost:3939/api/relay/<uuid> -d '{\"question\":\"how busy?\"}'" },
  { name: "POST /api/relay-stream/:id", desc: "Register/resolve the MediaMTX on-demand relay path for a stream camera; returns HLS + WHEP URLs." },
  { name: "POST /api/osint/scan", desc: "Scope-gated Shodan exposure scan (metadata only). Refused unless the scope is in OSINT_AUTHORIZED_SCOPES.", code: "curl -X POST http://localhost:3939/api/osint/scan -d '{\"scope\":\"net:203.0.113.0/24\"}'" },
  { name: "GET /api/osint/findings", desc: "List exposure findings ranked by score. Filter: state, limit." },
  { name: "POST /api/osint/findings/:id", desc: "Advance a finding through the disclosure state machine (discovered -> reported -> acknowledged -> remediated -> disclosed)." },
];

const FEATURES: Row[] = [
  { name: "Map (/)", desc: "MapLibre dark map of public cams. Target a place, filter by type/source/name, click a marker to open the live panel + AI relay + observation history." },
  { name: "Multiview (/multiview)", desc: "Tile wall of the filtered set with live-refreshing snapshots; click any tile to focus (live video, low-latency toggle, AI relay)." },
  { name: "Exposure OSINT (/osint)", desc: "Authorized-only exposure dashboard: run scoped Shodan scans and drive coordinated disclosure. Metadata only -- never device access." },
  { name: "Live video", desc: "HLS-first player via our MediaMTX relay (audio stripped), with an opt-in sub-second WebRTC/WHEP tier. Snapshot sources refresh in place; YouTube plays as an official embed." },
  { name: "AI relay", desc: "Ollama-first local VLM (RTX 4070) with a Claude vision fallback. Same structured JSON contract either way. Detection, not recognition -- never identifies people or reads plates." },
];

const AI_BACKENDS: Row[] = [
  { name: "CAMFORGE_AI_BACKEND", meta: "auto | ollama | claude", desc: "auto = Ollama-first, Claude fallback only if a key is set. ollama = local only. claude = cloud only." },
  { name: "OLLAMA_VISION_MODEL", meta: "default qwen2.5vl:3b", desc: "Local vision model. qwen2.5vl:3b = strong structured output (fits 12GB). llama3.2-vision = bigger/better. moondream = small/fast.", code: "ollama pull qwen2.5vl:3b" },
  { name: "OLLAMA_BASE_URL", meta: "http://localhost:11434", desc: "Ollama endpoint. Loopback by default." },
  { name: "ANTHROPIC_API_KEY / CAMFORGE_AI_MODEL", meta: "cloud fallback", desc: "Enables the Claude vision fallback (default model claude-opus-4-8)." },
];

const COMMANDS: Row[] = [
  { name: "npm run db:up", desc: "Start PostGIS (+ MediaMTX with --profile media)." },
  { name: "npm run db:migrate", desc: "Apply db/migrations/*.sql in order." },
  { name: "npm run ingest [id]", desc: "Pull cameras through the ingest gate (all connectors, or one by id)." },
  { name: "npm run relay:sync", desc: "Pre-register every stream cam as an on-demand MediaMTX relay path." },
  { name: "npm run dev", desc: "Dev server at http://localhost:3939." },
  { name: "npm run typecheck", desc: "tsc --noEmit -- the minimum gate before 'done'." },
  { name: "tsx scripts/test-ollama-relay.ts", desc: "One-shot local AI-relay check on a real public frame." },
  { name: "tsx scripts/verify-relay-hardening.ts", desc: "Verifies the relay's SSRF/size guards + dispatcher fallback + local analyze." },
];

function Section({ title, note, rows }: { title: string; note?: string; rows: Row[] }) {
  return (
    <section style={{ marginBottom: 26 }}>
      <h2 style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: "1px", color: "#6f8091", margin: "0 0 10px" }}>
        {title}
      </h2>
      {note && <p style={{ color: "#9fb0c0", fontSize: 13, margin: "0 0 10px" }}>{note}</p>}
      <div style={{ display: "grid", gap: 8 }}>
        {rows.map((r) => (
          <div
            key={r.name}
            style={{ background: "#0d131a", border: "1px solid #1c2530", borderRadius: 10, padding: "10px 12px" }}
          >
            <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
              <code style={{ color: "#7fc4ff", fontSize: 13 }}>{r.name}</code>
              {r.meta && <span style={{ fontSize: 11, color: "#6f8091" }}>{r.meta}</span>}
            </div>
            <div style={{ fontSize: 13, color: "#c9d4de", marginTop: 4 }}>{r.desc}</div>
            {r.code && (
              <pre
                style={{
                  margin: "8px 0 0",
                  padding: "8px 10px",
                  background: "#05080b",
                  border: "1px solid #16222e",
                  borderRadius: 8,
                  fontSize: 12,
                  color: "#9fd0a0",
                  overflowX: "auto",
                }}
              >
                {r.code}
              </pre>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export default function Guide() {
  const [stats, setStats] = useState<{
    totals?: { cameras: number; sources: number; observations: number; exposures: number };
  } | null>(null);

  useEffect(() => {
    fetch("/api/stats")
      .then((r) => r.json())
      .then(setStats)
      .catch(() => {});
  }, []);

  const t = stats?.totals;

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
        <a href="/" style={{ textDecoration: "none" }}>
          ← map
        </a>
        <b>
          Cam<span style={{ color: "#4cc2ff" }}>Forge</span> guide
        </b>
        <nav style={{ marginLeft: "auto", display: "flex", gap: 14, fontSize: 13 }}>
          <a href="/multiview">▦ Multiview</a>
          <a href="/osint">◎ Exposure OSINT</a>
        </nav>
      </header>

      <div style={{ padding: 20, maxWidth: 900, margin: "0 auto" }}>
        <p style={{ color: "#c9d4de", fontSize: 14, lineHeight: 1.6, marginTop: 0 }}>
          CamForge aggregates <b>public-by-design</b> camera feeds worldwide, relays them
          live through our own media server (audio stripped), analyzes frames with a local-first
          AI relay, and runs <b>authorized-only</b> OSINT exposure monitoring. Guardrails
          (public-by-design ingest gate, OSINT scope gate, audio kill-switch, detection-not-recognition)
          are enforced in code, not docs.
        </p>

        {t && (
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap", margin: "14px 0 24px" }}>
            {[
              ["public cameras", t.cameras],
              ["sources", t.sources],
              ["AI observations", t.observations],
              ["exposure findings", t.exposures],
            ].map(([label, n]) => (
              <div
                key={label as string}
                style={{ background: "#0d131a", border: "1px solid #1c2530", borderRadius: 10, padding: "10px 16px" }}
              >
                <div style={{ fontSize: 22, fontWeight: 700 }}>{Number(n).toLocaleString()}</div>
                <div style={{ fontSize: 12, color: "#6f8091" }}>{label as string}</div>
              </div>
            ))}
          </div>
        )}

        <Section
          title="Sources (connectors)"
          note="Each is a plugin exporting a Connector; all must pass the public-by-design ingest gate. Keys are optional -- keyless connectors run without them."
          rows={CONNECTORS}
        />
        <Section title="Features" rows={FEATURES} />
        <Section title="API endpoints" rows={API} />
        <Section
          title="AI relay backends"
          note="Ollama-first (local VLM on the GPU), Claude vision as fallback. Same structured JSON contract."
          rows={AI_BACKENDS}
        />
        <Section title="Commands (CLI)" rows={COMMANDS} />

        <section style={{ marginBottom: 40 }}>
          <h2 style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: "1px", color: "#6f8091", margin: "0 0 10px" }}>
            Guardrails
          </h2>
          <ul style={{ color: "#c9d4de", fontSize: 13, lineHeight: 1.7, paddingLeft: 18 }}>
            <li><b>Public-by-design only</b> -- the ingest gate rejects any non-public feed. No unauthorized access to private cameras.</li>
            <li><b>Audio kill-switch</b> -- the relay strips audio (ffmpeg <code>-an</code>) on every path.</li>
            <li><b>OSINT scope gate</b> -- exposure scans are refused outside OSINT_AUTHORIZED_SCOPES; metadata only, never device access.</li>
            <li><b>Detection, not recognition</b> -- the AI relay never identifies individuals or reads plates; raw third-party imagery is not persisted.</li>
            <li><b>Localhost-bound</b> -- DB and the (unauthenticated) MediaMTX control API bind to 127.0.0.1 only.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
