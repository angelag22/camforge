// Statens Vegvesen (Norwegian Public Roads Administration) DATEX II CCTV feed.
// Free of charge but NOT keyless — the endpoint requires registered credentials
// (HTTP Basic). Set VEGVESEN_DATEX_USER / VEGVESEN_DATEX_PASS to enable.
//
// XML shape varies across DATEX versions, so we parse tolerantly: walk the tree,
// find the camera list (array of nodes carrying lat/lon), and pull id/name/image
// from each. Verify field mapping against your live feed once credentials are set.

import type { Connector } from "./types";
import type { CameraRecord } from "@/lib/types";
import { optionalEnv } from "@/lib/env";
import { XMLParser } from "fast-xml-parser";

const ENDPOINT =
  optionalEnv("VEGVESEN_DATEX_URL") ||
  "https://datex-server-get-v3-1.atlas.vegvesen.no/datexapi/GetCCTVSiteTable/pullsnapshotdata";

type Node = Record<string, unknown>;

function hasCoord(n: unknown): boolean {
  return findNum(n, ["latitude", "lat"]) != null && findNum(n, ["longitude", "lon", "lng"]) != null;
}
function findNum(node: unknown, keys: string[]): number | null {
  const found = findStr(node, keys, (v) => Number.isFinite(Number(v)));
  return found == null ? null : Number(found);
}
function findStr(
  node: unknown,
  keys: string[],
  filter: (v: string) => boolean = () => true,
): string | null {
  if (node == null) return null;
  if (typeof node === "object" && !Array.isArray(node)) {
    for (const [k, v] of Object.entries(node as Node)) {
      const bare = k.replace(/^@_/, "").toLowerCase();
      if (keys.includes(bare)) {
        const s = typeof v === "object" ? findStr(v, ["value", "#text"], filter) : String(v);
        if (s != null && filter(s)) return s;
      }
    }
    for (const v of Object.values(node as Node)) {
      const s = findStr(v, keys, filter);
      if (s != null) return s;
    }
  } else if (Array.isArray(node)) {
    for (const it of node) {
      const s = findStr(it, keys, filter);
      if (s != null) return s;
    }
  }
  return null;
}
function findCameraArrays(node: unknown, out: Node[][]): void {
  if (Array.isArray(node)) {
    if (node.length > 1 && node.some((it) => hasCoord(it))) out.push(node as Node[]);
    node.forEach((it) => findCameraArrays(it, out));
  } else if (node && typeof node === "object") {
    Object.values(node as Node).forEach((v) => findCameraArrays(v, out));
  }
}

export const vegvesenConnector: Connector = {
  source: {
    id: "vegvesen",
    name: "Statens Vegvesen (Norway DOT)",
    kind: "government-open-data",
    license_class: "redistributable",
    attribution: "Camera data: Statens Vegvesen (NPRA) DATEX II",
    homepage: "https://www.vegvesen.no/en/fag/technology/open-data/",
  },
  async discover(): Promise<CameraRecord[]> {
    const user = optionalEnv("VEGVESEN_DATEX_USER");
    const pass = optionalEnv("VEGVESEN_DATEX_PASS");
    if (!user || !pass) {
      console.warn("[vegvesen] no VEGVESEN_DATEX_USER/PASS — skipping (auth-gated feed)");
      return [];
    }
    const auth = "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
    const res = await fetch(ENDPOINT, {
      headers: { Authorization: auth, Accept: "application/xml", "User-Agent": "CamForge/0.1" },
    });
    if (!res.ok) {
      console.warn(`[vegvesen] HTTP ${res.status}`);
      return [];
    }
    const xml = await res.text();
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      removeNSPrefix: true,
    });
    const obj = parser.parse(xml);

    const arrays: Node[][] = [];
    findCameraArrays(obj, arrays);
    // Use the largest camera-bearing array.
    const cameras = arrays.sort((a, b) => b.length - a.length)[0] ?? [];

    const out: CameraRecord[] = [];
    for (const c of cameras) {
      const lat = findNum(c, ["latitude", "lat"]);
      const lon = findNum(c, ["longitude", "lon", "lng"]);
      if (lat == null || lon == null) continue;
      const img = findStr(c, ["urllinkaddress", "url"], (v) => /^https?:\/\//i.test(v));
      const id =
        findStr(c, ["id", "cameraid", "camerareferenceid"]) ?? `${lat.toFixed(5)},${lon.toFixed(5)}`;
      const name =
        findStr(c, ["cctvcameraname", "name", "description", "roadnumber"]) ?? "Vegvesen camera";
      if (!img) continue; // no image reference → skip
      out.push({
        source_id: "vegvesen",
        external_id: String(id),
        name,
        description: null,
        publish_signal: "gov-open-data",
        type: "traffic",
        lat,
        lon,
        country_code: "NO",
        region: "Norway",
        city: null,
        vendor: null,
        protocol: "http-snapshot",
        source_url: img,
        thumbnail_url: img,
        has_audio: false,
        license_class: "redistributable",
        attribution: "Camera data: Statens Vegvesen (NPRA) DATEX II",
        tags: [],
      });
    }
    console.log(`[vegvesen] parsed ${out.length} cameras from ${cameras.length} nodes`);
    return out;
  },
};
