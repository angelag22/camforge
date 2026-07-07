// TfL JamCams — ~900 CCTV cameras across London. Open data (attribution:
// "Powered by TfL Open Data"). A free app key raises rate limits; without one
// this runs at the anonymous tier. One of the cleanest EU redistribution sources.

import type { Connector } from "./types";
import type { CameraRecord } from "@/lib/types";
import { optionalEnv } from "@/lib/env";

interface TflProp {
  key?: string;
  value?: string;
}
interface TflPlace {
  id?: string;
  commonName?: string;
  lat?: number;
  lon?: number;
  additionalProperties?: TflProp[];
}

function prop(place: TflPlace, key: string): string | undefined {
  return place.additionalProperties?.find((p) => p.key === key)?.value;
}

export const tflConnector: Connector = {
  source: {
    id: "tfl-jamcams",
    name: "Transport for London — JamCams",
    kind: "government-open-data",
    license_class: "redistributable",
    attribution: "Powered by TfL Open Data",
    homepage: "https://tfl.gov.uk/info-for/open-data-users/our-open-data",
  },
  async discover(): Promise<CameraRecord[]> {
    const key = optionalEnv("TFL_APP_KEY");
    const url = new URL("https://api.tfl.gov.uk/Place/Type/JamCam");
    if (key) url.searchParams.set("app_key", key);

    const res = await fetch(url, {
      headers: { "User-Agent": "CamForge/0.1 (public-webcam aggregator)" },
    });
    if (!res.ok) {
      console.warn(`[tfl] HTTP ${res.status}`);
      return [];
    }
    const places = (await res.json()) as TflPlace[];
    const out: CameraRecord[] = [];
    for (const p of places) {
      const img = prop(p, "imageUrl");
      if (p.lat == null || p.lon == null || !img || !img.startsWith("https://")) {
        continue;
      }
      const available = prop(p, "available");
      // TfL serves a 5-second MP4 clip per camera — real (looping) video.
      const video = prop(p, "videoUrl");
      out.push({
        source_id: "tfl-jamcams",
        external_id: p.id ?? `${p.lat},${p.lon}`,
        name: p.commonName ?? "London JamCam",
        description: null,
        publish_signal: "gov-open-data",
        type: "traffic",
        lat: p.lat,
        lon: p.lon,
        country_code: "GB",
        region: "England",
        city: "London",
        vendor: null,
        protocol: "http-snapshot",
        source_url: img,
        video_url: video && video.startsWith("https://") ? video : null,
        thumbnail_url: img,
        has_audio: false,
        license_class: "redistributable",
        attribution: "Powered by TfL Open Data",
        tags: available === "false" ? ["unavailable"] : ["available"],
      });
    }
    return out;
  },
};
