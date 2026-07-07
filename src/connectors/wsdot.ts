// WSDOT (Washington State DOT) Traveler Information API — highway cameras.
// Public, open, requires a free AccessCode (instant signup). Still images.
// Set WSDOT_ACCESS_CODE to enable; skips gracefully without it.

import type { Connector } from "./types";
import type { CameraRecord } from "@/lib/types";
import { optionalEnv } from "@/lib/env";

interface WsdotCam {
  CameraID?: number;
  CameraLocation?: {
    Latitude?: number;
    Longitude?: number;
    RoadName?: string;
    Description?: string;
  };
  DisplayLatitude?: number;
  DisplayLongitude?: number;
  ImageURL?: string;
  IsActive?: boolean;
  Region?: string;
  Title?: string;
}

export const wsdotConnector: Connector = {
  source: {
    id: "wsdot",
    name: "WSDOT (Washington State DOT)",
    kind: "government-open-data",
    license_class: "redistributable",
    attribution: "Camera data: WSDOT Traveler Information API",
    homepage: "https://wsdot.wa.gov/traffic/api/",
  },
  async discover(): Promise<CameraRecord[]> {
    const key = optionalEnv("WSDOT_ACCESS_CODE");
    if (!key) {
      console.warn("[wsdot] no WSDOT_ACCESS_CODE — skipping");
      return [];
    }
    const url = `https://wsdot.wa.gov/Traffic/api/HighwayCameras/HighwayCamerasREST.svc/GetCamerasAsJson?AccessCode=${encodeURIComponent(key)}`;
    const res = await fetch(url, { headers: { "User-Agent": "CamForge/0.1" } });
    if (!res.ok) {
      console.warn(`[wsdot] HTTP ${res.status}`);
      return [];
    }
    const cams = (await res.json()) as WsdotCam[];
    const out: CameraRecord[] = [];
    for (const c of cams) {
      const lat = c.DisplayLatitude ?? c.CameraLocation?.Latitude;
      const lon = c.DisplayLongitude ?? c.CameraLocation?.Longitude;
      const img = c.ImageURL;
      if (lat == null || lon == null || !img || !img.startsWith("https://")) continue;
      out.push({
        source_id: "wsdot",
        external_id: String(c.CameraID ?? `${lat},${lon}`),
        name: c.Title ?? c.CameraLocation?.Description ?? "WSDOT camera",
        description: c.CameraLocation?.RoadName ?? null,
        publish_signal: "gov-open-data",
        type: "traffic",
        lat,
        lon,
        country_code: "US",
        region: "Washington",
        city: c.Region ?? null,
        vendor: null,
        protocol: "http-snapshot",
        source_url: img,
        thumbnail_url: img,
        has_audio: false,
        license_class: "redistributable",
        attribution: "Camera data: WSDOT Traveler Information API",
        tags: c.IsActive === false ? ["inactive"] : ["active"],
      });
    }
    return out;
  },
};
