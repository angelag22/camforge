// Windy Webcams API v3 — global webcam directory (display-only).
// Requires visible "Webcams provided by windy.com" attribution.
// Preview URLs expire quickly, so previews are refreshed on each ingest.

import type { Connector } from "./types";
import type { CameraRecord, CameraType } from "@/lib/types";
import { optionalEnv } from "@/lib/env";

const MAX = Number(process.env.WINDY_MAX ?? "3000"); // overall cap
const PER_REGION = Number(process.env.WINDY_PER_REGION ?? "1050"); // per-country pagination cap
const PAGE = 50; // Windy v3 max page size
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
    let rawCount = 0;

    for (const country of COUNTRIES) {
      if (out.length >= MAX) break;
      let countryAccepted = 0;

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
          const body = (await res.text().catch(() => "")).slice(0, 160);
          if (res.status === 400 && offset >= 1000) {
            console.info(`[windy] ${country} hit pagination cap at offset ${offset} (400)`);
          } else {
            console.warn(`[windy] ${country} HTTP ${res.status} at offset ${offset}: ${body}`);
          }
          break;
        }

        const data = (await res.json()) as WindyResponse;
        const cams = data.webcams ?? [];
        if (!cams.length) break;
        rawCount += cams.length;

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
          countryAccepted += 1;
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
        await sleep(120);
      }

      console.info(`[windy] ${country} accepted=${countryAccepted} (total=${out.length})`);
    }

    console.info(`[windy] done rawCount=${rawCount} acceptedCount=${out.length}`);
    return out;
  },
};
