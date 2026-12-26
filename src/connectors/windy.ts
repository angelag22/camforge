// Windy Webcams API v3 — the largest curated GLOBAL webcam directory. This is a
// DISPLAY-ONLY source: Windy's ToS forbids redistributing its data as your own
// API and requires visible "Webcams provided by windy.com" attribution. We store
// license_class = 'display-only' so a production API gateway can exclude these
// from any re-exported feed; the UI renders the required attribution. Image URLs
// expire (~10 min free tier), so previews are refreshed on each ingest.

import type { Connector } from "./types";
import type { CameraRecord, CameraType } from "@/lib/types";
import { optionalEnv } from "@/lib/env";

const MAX = Number(process.env.WINDY_MAX ?? "3000"); // overall cap
const PER_REGION = Number(process.env.WINDY_PER_REGION ?? "800"); // per-continent cap
const PAGE = 50; // Windy v3 max page size
// Global pagination caps at ~1050, so we page PER CONTINENT to pull a diverse
// worldwide set, then dedup by webcamId.
const COUNTRIES = ["ES", "FR", "AD"]; // España, Francia y Andorra

interface WindyWebcam {
  webcamId?: number;
  title?: string;
  status?: string;
  location?: {
    city?: string;
    region?: string;
    country?: string;
    country_code?: string;
    latitude?: number;
    longitude?: number;
  };
  images?: { current?: { preview?: string }; daylight?: { preview?: string } };
  categories?: Array<{ id?: string; name?: string }>;
  player?: {
    live?: string;
    day?: string;
    lifetime?: string;
  };
}
interface WindyResponse {
  total?: number;
  webcams?: WindyWebcam[];
}

function mapType(cats: Array<{ id?: string; name?: string }> = []): CameraType {
  const ids = cats.map((c) => (c.id ?? c.name ?? "").toLowerCase());
  if (ids.some((c) => c.includes("traffic"))) return "traffic";
  if (ids.some((c) => c.includes("airport") || c.includes("aviation"))) return "aviation";
  if (ids.some((c) => c.includes("harbor") || c.includes("port") || c.includes("sea"))) {
    return "marine";
  }
  if (ids.some((c) => c.includes("beach") || c.includes("mountain") || c.includes("landscape"))) {
    return "tourism";
  }
  if (ids.some((c) => c.includes("weather"))) return "weather";
  return "tourism";
}

export const windyConnector: Connector = {
  source: {
    id: "windy",
    name: "Windy Webcams (global)",
    kind: "directory",
    license_class: "display-only",
    attribution: "Webcams provided by windy.com",
    homepage: "https://api.windy.com/webcams/docs",
  },
  async discover(): Promise<CameraRecord[]> {
    const key = optionalEnv("WINDY_WEBCAMS_API_KEY");
    if (!key) {
      console.warn("[windy] no WINDY_WEBCAMS_API_KEY — skipping (display-only source)");
      return [];
    }
    const out: CameraRecord[] = [];
    const seen = new Set<string>();

    for (const country of COUNTRIES) {
      if (out.length >= MAX) break;
      for (let offset = 0; offset < PER_REGION; offset += PAGE) {
        if (out.length >= MAX) break;
        const url = new URL("https://api.windy.com/webcams/api/v3/webcams");
        url.searchParams.set("limit", String(PAGE));
        url.searchParams.set("offset", String(offset));
        url.searchParams.set("countries", country);
        url.searchParams.set("include", "images,location,categories,player");
        const res = await fetch(url, {
          headers: { "x-windy-api-key": key, "User-Agent": "CamForge/0.1" },
        });
        if (!res.ok) {
          console.warn(`[windy] ${country} HTTP ${res.status} at offset ${offset}`);
          break;
        }
        const data = (await res.json()) as WindyResponse;
        const cams = data.webcams ?? [];
        if (!cams.length) break;
        for (const w of cams) {
          const lat = w.location?.latitude;
          const lon = w.location?.longitude;
          const preview = w.images?.current?.preview ?? w.images?.daylight?.preview;
          const wid = String(w.webcamId ?? `${lat},${lon}`);
          if (
            lat == null ||
            lon == null ||
            !preview ||
            !preview.startsWith("https://") ||
            seen.has(wid)
          ) {
            continue;
          }
          seen.add(wid);
          out.push({
            source_id: "windy",
            external_id: wid,
            name: w.title ?? "Windy webcam",
            description: null,
            publish_signal: "platform-api",
            type: mapType(w.categories),
            lat,
            lon,
            country_code: w.location?.country_code?.toUpperCase() ?? null,
            region: w.location?.region ?? null,
            city: w.location?.city ?? null,
            vendor: null,
            protocol: w.player?.live ? "embed" : "http-snapshot",
            source_url: w.player?.live ?? w.player?.day ?? preview,
            thumbnail_url: preview,
            has_audio: false,
            license_class: "display-only",
            attribution: "Webcams provided by windy.com",
            tags: w.status ? [w.status] : [],
          });
        }
        if (cams.length < PAGE) break;
      }
    }
    return out;
  },
};
