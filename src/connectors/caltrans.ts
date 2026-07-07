// Caltrans CWWP2 — California statewide traffic cameras. Public, no auth, open
// data. Each district publishes a JSON status file with camera locations and a
// live snapshot URL (currentImageURL) plus an HLS stream (streamingVideoURL).
// This is the cleanest redistribution base after US federal public-domain cams.

import type { Connector } from "./types";
import type { CameraRecord } from "@/lib/types";

const DISTRICTS = (process.env.CALTRANS_DISTRICTS ?? "3,4,7,10,11")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

interface CwwpLocation {
  district?: string;
  locationName?: string;
  nearbyPlace?: string;
  longitude?: string;
  latitude?: string;
  county?: string;
  route?: string;
}
interface CwwpStatic {
  currentImageURL?: string;
}
interface CwwpImageData {
  streamingVideoURL?: string;
  static?: CwwpStatic;
}
interface CwwpCctv {
  index?: string;
  location?: CwwpLocation;
  inService?: string;
  imageData?: CwwpImageData;
}
interface CwwpFile {
  data?: Array<{ cctv?: CwwpCctv }>;
}

function num(v: string | undefined): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export const caltransConnector: Connector = {
  source: {
    id: "caltrans",
    name: "Caltrans CWWP2 (California DOT)",
    kind: "government-open-data",
    license_class: "redistributable",
    attribution: "Traffic camera data: Caltrans QuickMap / CWWP2",
    homepage: "https://cwwp2.dot.ca.gov/documentation/cctv/cctv.htm",
  },
  async discover(): Promise<CameraRecord[]> {
    const out: CameraRecord[] = [];
    for (const d of DISTRICTS) {
      const dd = d.padStart(2, "0");
      const url = `https://cwwp2.dot.ca.gov/data/d${d}/cctv/cctvStatusD${dd}.json`;
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": "CamForge/0.1 (public-webcam aggregator)" },
        });
        if (!res.ok) {
          console.warn(`[caltrans] D${d} HTTP ${res.status}`);
          continue;
        }
        const json = (await res.json()) as CwwpFile;
        for (const row of json.data ?? []) {
          const c = row.cctv;
          if (!c) continue;
          const loc = c.location ?? {};
          const lat = num(loc.latitude);
          const lon = num(loc.longitude);
          const snapshot = c.imageData?.static?.currentImageURL;
          if (lat == null || lon == null || !snapshot) continue;
          if (!snapshot.startsWith("https://")) continue;
          const hls = c.imageData?.streamingVideoURL;
          const streamUrl = hls && hls.startsWith("https://") ? hls : null;
          const name =
            loc.locationName?.trim() ||
            loc.nearbyPlace?.trim() ||
            `Caltrans D${d} cam`;
          // `index` is reused across distinct cameras (keying on it collapses
          // ~half the catalog) and coordinates get nudged (keying on them spawns
          // duplicates). The snapshot URL carries a stable, unique per-camera
          // path segment -- key on that.
          const keyMatch = snapshot.match(/\/cctv\/image\/([^/]+)\//i);
          const camKey = keyMatch
            ? keyMatch[1]
            : `${c.index ?? "x"}:${lat.toFixed(5)},${lon.toFixed(5)}`;
          out.push({
            source_id: "caltrans",
            external_id: `d${d}:${camKey}`,
            name,
            description: [loc.route, loc.county].filter(Boolean).join(" · ") || null,
            publish_signal: "gov-open-data",
            type: "traffic",
            lat,
            lon,
            country_code: "US",
            region: "California",
            city: loc.county ?? null,
            vendor: null,
            protocol: "http-snapshot",
            source_url: snapshot,
            stream_url: streamUrl,
            thumbnail_url: snapshot,
            has_audio: false,
            license_class: "redistributable",
            attribution: "Traffic camera data: Caltrans QuickMap / CWWP2",
            tags: c.inService === "true" ? ["in-service"] : ["out-of-service"],
          });
        }
      } catch (err) {
        console.warn(`[caltrans] D${d} failed:`, (err as Error).message);
      }
    }
    return out;
  },
};
