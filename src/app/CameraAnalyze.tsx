"use client";

import { useState } from "react";

// One AI-relay observation (matches /api/cameras/[id].observations and the shape
// /api/relay/[id] returns). Shared by the map panel and the multiview focus.
export interface Observation {
  id: string;
  event_type?: string;
  observed_at: string;
  caption: string;
  answer?: string | null;
  alert_level: string;
  objects?: { label: string; count: number }[];
  scene?: { weather?: string; lighting?: string };
  model_id?: string;
}

function fmtTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function ObsCard({ o }: { o: Observation }) {
  return (
    <div className="analysis">
      <div>
        <b>Alert:</b> <span className={`alert-${o.alert_level}`}>{o.alert_level}</span>
        {o.model_id && <span className="muted"> · {o.model_id}</span>}
      </div>
      <p style={{ margin: "6px 0" }}>{o.caption}</p>
      {o.answer && (
        <p style={{ margin: "6px 0" }}>
          <b>Answer:</b> {o.answer}
        </p>
      )}
      {o.objects && o.objects.length > 0 && (
        <div className="muted">{o.objects.map((x) => `${x.count}× ${x.label}`).join(", ")}</div>
      )}
      {o.scene && (o.scene.weather || o.scene.lighting) && (
        <div className="muted" style={{ marginTop: 2 }}>
          {[o.scene.weather, o.scene.lighting].filter(Boolean).join(" · ")}
        </div>
      )}
      <div className="muted" style={{ marginTop: 4 }}>
        {fmtTime(o.observed_at)}
      </div>
    </div>
  );
}

// Runs the AI relay over a camera's current frame and shows the running history
// of observations. Redaction/guardrails live server-side in the relay route.
export function CameraAnalyze({
  camId,
  canAnalyze,
  initialObservations = [],
}: {
  camId: string;
  canAnalyze: boolean;
  initialObservations?: Observation[];
}) {
  const [question, setQuestion] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<{ error: string; hint?: string } | null>(null);
  const [observations, setObservations] = useState<Observation[]>(initialObservations);

  async function analyze() {
    setAnalyzing(true);
    setError(null);
    try {
      const res = await fetch(`/api/relay/${camId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: question || undefined }),
      });
      const data = await res.json();
      if (!res.ok || data.error || !data.analysis) {
        setError({ error: data.error ?? `relay HTTP ${res.status}`, hint: data.hint });
        return;
      }
      const a = data.analysis;
      setObservations((prev) => [
        {
          id: data.observation_id ?? `local-${Date.now()}`,
          observed_at: data.observed_at ?? new Date().toISOString(),
          caption: a.caption,
          answer: a.answer,
          alert_level: a.alert_level,
          objects: a.objects,
          scene: a.scene,
          model_id: data.model,
        },
        ...prev,
      ]);
      setQuestion("");
    } catch (e) {
      setError({ error: (e as Error).message });
    } finally {
      setAnalyzing(false);
    }
  }

  if (!canAnalyze) {
    return (
      <p className="muted" style={{ marginTop: 10 }}>
        Embed-only feed (official player). The AI relay is disabled -- frame-grab for
        embeds needs a downloader (later phase).
      </p>
    );
  }

  return (
    <div style={{ marginTop: 12 }}>
      <div className="field">
        <label>Ask the AI relay (optional)</label>
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. how heavy is traffic? any incidents?"
        />
      </div>
      <button className="primary" onClick={() => void analyze()} disabled={analyzing}>
        {analyzing ? "Analyzing…" : "Analyze frame with AI relay"}
      </button>
      {error && (
        <div className="analysis">
          <div className="alert-warning">{error.error}</div>
          {error.hint && <div className="muted">{error.hint}</div>}
        </div>
      )}
      {observations.length > 0 && (
        <>
          <div className="muted" style={{ margin: "12px 0 4px" }}>
            Recent AI observations ({observations.length})
          </div>
          {observations.map((o) => (
            <ObsCard key={o.id} o={o} />
          ))}
        </>
      )}
    </div>
  );
}
