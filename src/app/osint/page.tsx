"use client";

import { useCallback, useEffect, useState } from "react";

// Defensive exposure dashboard. Lists metadata-only findings (never device
// access) and drives the coordinated-disclosure state machine. Scans are
// scope-gated server-side (OSINT_AUTHORIZED_SCOPES) -- this UI cannot bypass that.

const STATES = ["discovered", "reported", "acknowledged", "remediated", "disclosed"] as const;

interface Finding {
  id: string;
  scope: string;
  engine: string;
  ip: string;
  port: number;
  product?: string;
  transport?: string;
  country_code?: string;
  asn?: string;
  cve_matches?: string[];
  exposure_score?: number;
  disclosure_state: string;
  owner_contact?: string;
  first_seen: string;
  last_seen: string;
  lat?: number;
  lon?: number;
}

function scoreColor(s?: number): string {
  if (s == null) return "#6f8091";
  if (s >= 70) return "#ff6b6b";
  if (s >= 40) return "#ffb454";
  return "#7fc4ff";
}

export default function OsintDashboard() {
  const [findings, setFindings] = useState<Finding[]>([]);
  const [stateFilter, setStateFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [scope, setScope] = useState("");
  const [scanBusy, setScanBusy] = useState(false);
  const [scanResult, setScanResult] = useState<
    | { error: string; reason?: string; howto?: string; hint?: string; status?: number }
    | { total: number; stored: number; note?: string }
    | null
  >(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ limit: "500" });
      if (stateFilter) q.set("state", stateFilter);
      const res = await fetch(`/api/osint/findings?${q.toString()}`);
      const data = await res.json();
      setFindings(Array.isArray(data.findings) ? data.findings : []);
    } finally {
      setLoading(false);
    }
  }, [stateFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function scan() {
    if (!scope.trim()) return;
    setScanBusy(true);
    setScanResult(null);
    try {
      const res = await fetch("/api/osint/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: scope.trim(), engine: "shodan" }),
      });
      setScanResult({ status: res.status, ...(await res.json()) });
      await load();
    } finally {
      setScanBusy(false);
    }
  }

  async function advance(id: string, disclosure_state: string) {
    setBusyId(id);
    try {
      await fetch(`/api/osint/findings/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ disclosure_state }),
      });
      setFindings((prev) =>
        prev.map((f) => (f.id === id ? { ...f, disclosure_state } : f)),
      );
    } finally {
      setBusyId(null);
    }
  }

  const th: React.CSSProperties = {
    textAlign: "left",
    padding: "6px 10px",
    color: "#6f8091",
    fontWeight: 600,
    fontSize: 11,
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    borderBottom: "1px solid #1c2530",
    whiteSpace: "nowrap",
  };
  const td: React.CSSProperties = {
    padding: "6px 10px",
    borderBottom: "1px solid #131b23",
    whiteSpace: "nowrap",
  };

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
          Cam<span style={{ color: "#4cc2ff" }}>Forge</span> exposure OSINT
        </b>
        <span style={{ fontSize: 12, color: "#6f8091" }}>
          metadata-only · authorized scopes only · coordinated disclosure
        </span>
        <nav style={{ marginLeft: "auto", display: "flex", gap: 14, fontSize: 13 }}>
          <a href="/multiview">▦ Multiview</a>
          <a href="/guide">❔ Guide</a>
        </nav>
      </header>

      <div style={{ padding: 18, maxWidth: 1200, margin: "0 auto" }}>
        {/* Scan */}
        <section
          style={{
            background: "#0d131a",
            border: "1px solid #1c2530",
            borderRadius: 12,
            padding: 14,
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div className="field" style={{ flex: "1 1 320px", marginBottom: 0 }}>
              <label>Authorized scope (net: / asn: / org:)</label>
              <input
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                placeholder="net:203.0.113.0/24 · asn:AS64500"
              />
            </div>
            <button className="primary" style={{ width: "auto" }} onClick={() => void scan()} disabled={scanBusy}>
              {scanBusy ? "Scanning…" : "Scan exposure (Shodan)"}
            </button>
          </div>
          {scanResult && (
            <div className="analysis" style={{ marginTop: 10 }}>
              {"error" in scanResult ? (
                <>
                  <div className="alert-warning">
                    {scanResult.status === 403 ? "🚫 " : ""}
                    {scanResult.error}
                  </div>
                  {scanResult.reason && <div className="muted">{scanResult.reason}</div>}
                  {scanResult.howto && <div className="muted">{scanResult.howto}</div>}
                  {scanResult.hint && <div className="muted">{scanResult.hint}</div>}
                </>
              ) : (
                <div>
                  Found <b>{scanResult.total}</b> · stored <b>{scanResult.stored}</b> exposure records.
                </div>
              )}
            </div>
          )}
        </section>

        {/* Findings */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Filter by disclosure state</label>
            <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
              <option value="">all states</option>
              {STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <span style={{ fontSize: 13, color: "#9fb0c0", alignSelf: "flex-end", paddingBottom: 8 }}>
            {loading ? "loading…" : `${findings.length} finding${findings.length === 1 ? "" : "s"}`}
          </span>
          <button
            className="ghost"
            style={{ marginLeft: "auto", alignSelf: "flex-end" }}
            onClick={() => void load()}
          >
            ↻ Refresh
          </button>
        </div>

        <div style={{ overflowX: "auto", border: "1px solid #1c2530", borderRadius: 12 }}>
          <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
            <thead>
              <tr>
                <th style={th}>Score</th>
                <th style={th}>Host</th>
                <th style={th}>Port</th>
                <th style={th}>Product</th>
                <th style={th}>Country</th>
                <th style={th}>ASN</th>
                <th style={th}>CVEs</th>
                <th style={th}>State</th>
                <th style={th}>Last seen</th>
                <th style={th}>Advance</th>
              </tr>
            </thead>
            <tbody>
              {findings.map((f) => (
                <tr key={f.id}>
                  <td style={{ ...td, color: scoreColor(f.exposure_score), fontWeight: 700 }}>
                    {f.exposure_score ?? "–"}
                  </td>
                  <td style={td}>
                    <code>{f.ip}</code>
                    {f.lat != null && f.lon != null && (
                      <a
                        style={{ marginLeft: 6, fontSize: 11 }}
                        href={`https://www.openstreetmap.org/?mlat=${f.lat}&mlon=${f.lon}#map=12/${f.lat}/${f.lon}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        map
                      </a>
                    )}
                  </td>
                  <td style={td}>
                    {f.port}
                    {f.transport ? `/${f.transport}` : ""}
                  </td>
                  <td style={{ ...td, whiteSpace: "normal", maxWidth: 220 }}>{f.product ?? "–"}</td>
                  <td style={td}>{f.country_code ?? "–"}</td>
                  <td style={td}>{f.asn ?? "–"}</td>
                  <td style={{ ...td, color: f.cve_matches?.length ? "#ff6b6b" : "#6f8091" }}>
                    {f.cve_matches?.length ? f.cve_matches.join(", ") : "–"}
                  </td>
                  <td style={td}>
                    <span className="badge">{f.disclosure_state}</span>
                  </td>
                  <td style={{ ...td, color: "#9fb0c0" }}>
                    {new Date(f.last_seen).toLocaleDateString()}
                  </td>
                  <td style={td}>
                    <select
                      value={f.disclosure_state}
                      disabled={busyId === f.id}
                      onChange={(e) => void advance(f.id, e.target.value)}
                      style={{
                        padding: "4px 6px",
                        borderRadius: 6,
                        border: "1px solid #26313d",
                        background: "#0b0f14",
                        color: "#e6edf3",
                        fontSize: 12,
                      }}
                    >
                      {STATES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
              {!loading && findings.length === 0 && (
                <tr>
                  <td style={{ ...td, textAlign: "center", color: "#6f8091" }} colSpan={10}>
                    No findings. Run a scoped scan above (requires SHODAN_API_KEY and an
                    entry in OSINT_AUTHORIZED_SCOPES).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
