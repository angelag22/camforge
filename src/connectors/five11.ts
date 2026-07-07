// Generic 511 / US-state-DOT connector. Many states run the iteris/ibi511
// "Advantage" platform behind a free per-state developer key. Configure one or
// more endpoints via the FIVE11 env var (JSON), each with the key baked into the
// URL. Skips gracefully if unset. Parses the common camera schemas defensively.
//
// FIVE11 example (in .env):
//   FIVE11=[{"id":"511ny","name":"511 New York","url":"https://511ny.org/api/getcameras?key=YOURKEY&format=json","country":"US","region":"New York"}]

import type { Connector } from "./types";
import type { CameraRecord } from "@/lib/types";
import { optionalEnv } from "@/lib/env";

interface Endpoint {
  id: string;
  name: string;
  url: string;
  country?: string;
  region?: string;
}

type Raw = Record<string, unknown>;

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function firstStr(...vals: unknown[]): string | undefined {
  for (const v of vals) if (typeof v === "string" && v) return v;
  return undefined;
}
function pickImage(c: Raw): string | null {
  const flat = firstStr(c.ImageUrl, c.ImageURL, c.imageUrl, c.Image, c.url, c.URL);
  if (flat && /^https?:\/\//.test(flat)) return flat;
  const views = (c.Views ?? c.views) as Array<Raw> | undefined;
  if (Array.isArray(views)) {
    for (const v of views) {
      const u = firstStr(v.Url, v.url, v.ImageUrl, v.ImageURL);
      if (u && /^https?:\/\//.test(u)) return u;
    }
  }
  return null;
}

function parseEndpoints(): Endpoint[] {
  const raw = optionalEnv("FIVE11").trim();
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as Endpoint[];
    return Array.isArray(arr) ? arr.filter((e) => e.id && e.url) : [];
  } catch {
    console.warn("[five11] FIVE11 env is not valid JSON — skipping");
    return [];
  }
}

export const five11Connector: Connector = {
  source: {
    id: "five11",
    name: "US 511 / state DOT cameras",
    kind: "government-open-data",
    license_class: "redistributable",
    attribution: "Camera data: state 511 / DOT open data",
    homepage: "https://511.org/",
  },
  async discover(): Promise<CameraRecord[]> {
    const endpoints = parseEndpoints();
    if (!endpoints.length) {
      console.warn("[five11] no FIVE11 endpoints configured — skipping");
      return [];
    }
    const out: CameraRecord[] = [];
    for (const ep of endpoints) {
      try {
        const res = await fetch(ep.url, { headers: { "User-Agent": "CamForge/0.1" } });
        if (!res.ok) {
          console.warn(`[five11] ${ep.id} HTTP ${res.status}`);
          continue;
        }
        const json = await res.json();
        const rows: Raw[] = Array.isArray(json)
          ? json
          : ((json as Raw).cameras as Raw[]) ?? ((json as Raw).data as Raw[]) ?? [];
        for (const c of rows) {
          const lat = num(c.Latitude ?? c.latitude ?? c.lat);
          const lon = num(c.Longitude ?? c.longitude ?? c.lon);
          const img = pickImage(c);
          if (lat == null || lon == null || !img) continue;
          // These feeds often return numeric ids, so coerce to string rather
          // than relying on firstStr (which rejects non-strings) -- otherwise
          // distinct cameras collide on the coordinate fallback key.
          const rawId = c.ID ?? c.Id ?? c.id ?? c.CameraID;
          const camId = rawId != null && rawId !== "" ? String(rawId) : undefined;
          out.push({
            source_id: "five11",
            external_id: `${ep.id}:${camId ?? `${lat},${lon}`}`,
            name:
              firstStr(c.Name, c.Location, c.Roadway, c.name, c.Title) ?? `${ep.name} camera`,
            description: firstStr(c.Direction, c.DirectionOfTravel) ?? null,
            publish_signal: "gov-open-data",
            type: "traffic",
            lat,
            lon,
            country_code: ep.country ?? "US",
            region: ep.region ?? null,
            city: firstStr(c.County, c.City) ?? null,
            vendor: null,
            protocol: "http-snapshot",
            source_url: img,
            thumbnail_url: img,
            has_audio: false,
            license_class: "redistributable",
            attribution: `Camera data: ${ep.name}`,
            tags: [ep.id],
          });
        }
      } catch (err) {
        console.warn(`[five11] ${ep.id} failed:`, (err as Error).message);
      }
    }
    return out;
  },
};
