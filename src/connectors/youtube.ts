// YouTube live public webcams — EMBED-ONLY. YouTube's ToS requires embedding via
// the official player and forbids ripping the underlying stream, so we store
// protocol='embed' and license_class='embed-only'; the AI relay is disabled for
// these (frame-grab would need a downloader). Rather than hardcode fragile video
// IDs, we resolve the CURRENT live video for a curated set of famous public
// locations via the Data API — the coordinates are anchored, the video is live.

import type { Connector } from "./types";
import type { CameraRecord, CameraType } from "@/lib/types";
import { optionalEnv } from "@/lib/env";

interface Anchor {
  q: string;
  lat: number;
  lon: number;
  city: string;
  cc: string;
  type: CameraType;
}

// Curated public-space / tourism livecam locations. Stable data (coords + query);
// the actual video is discovered live each ingest.
const ANCHORS: Anchor[] = [
  { q: "Shibuya crossing live cam", lat: 35.6595, lon: 139.7005, city: "Tokyo", cc: "JP", type: "public-space" },
  { q: "Times Square live cam", lat: 40.758, lon: -73.9855, city: "New York", cc: "US", type: "public-space" },
  { q: "Venice St Mark's Square live cam", lat: 45.4342, lon: 12.3388, city: "Venice", cc: "IT", type: "tourism" },
  { q: "Abbey Road crossing live cam", lat: 51.532, lon: -0.1779, city: "London", cc: "GB", type: "public-space" },
  { q: "Waikiki beach live cam Honolulu", lat: 21.2762, lon: -157.8267, city: "Honolulu", cc: "US", type: "tourism" },
  { q: "Jackson Hole town square live cam", lat: 43.4799, lon: -110.7624, city: "Jackson", cc: "US", type: "public-space" },
  { q: "Dublin Temple Bar live cam", lat: 53.3455, lon: -6.2637, city: "Dublin", cc: "IE", type: "public-space" },
  { q: "Venice Beach California live cam", lat: 33.985, lon: -118.4695, city: "Los Angeles", cc: "US", type: "tourism" },
  { q: "Paris Eiffel Tower live cam", lat: 48.86, lon: 2.2945, city: "Paris", cc: "FR", type: "tourism" },
  { q: "Rome Trevi Fountain live cam", lat: 41.9009, lon: 12.4833, city: "Rome", cc: "IT", type: "tourism" },
  { q: "Amsterdam live cam", lat: 52.373, lon: 4.8926, city: "Amsterdam", cc: "NL", type: "public-space" },
  { q: "Barcelona Ramblas live cam", lat: 41.3809, lon: 2.1228, city: "Barcelona", cc: "ES", type: "public-space" },
  { q: "New Orleans Bourbon Street live cam", lat: 29.9584, lon: -90.0644, city: "New Orleans", cc: "US", type: "public-space" },
  { q: "Nashville Broadway live cam", lat: 36.1591, lon: -86.7766, city: "Nashville", cc: "US", type: "public-space" },
  { q: "Key West Duval Street live cam", lat: 24.5601, lon: -81.8065, city: "Key West", cc: "US", type: "tourism" },
  { q: "Miami Beach live cam", lat: 25.7907, lon: -80.13, city: "Miami", cc: "US", type: "tourism" },
  { q: "Bondi Beach Sydney live cam", lat: -33.8908, lon: 151.2743, city: "Sydney", cc: "AU", type: "tourism" },
  { q: "Niagara Falls live cam", lat: 43.0799, lon: -79.0747, city: "Niagara Falls", cc: "US", type: "tourism" },
  { q: "Prague Old Town Square live cam", lat: 50.087, lon: 14.4207, city: "Prague", cc: "CZ", type: "tourism" },
  { q: "Reykjavik live cam", lat: 64.1466, lon: -21.9426, city: "Reykjavik", cc: "IS", type: "public-space" },
];

interface YtSearchResponse {
  items?: Array<{
    id?: { videoId?: string };
    snippet?: { title?: string; channelTitle?: string };
  }>;
}

export const youtubeConnector: Connector = {
  source: {
    id: "youtube-live",
    name: "YouTube Live (public livecams)",
    kind: "livestream-platform",
    license_class: "embed-only",
    attribution: "Streamed via YouTube",
    homepage: "https://developers.google.com/youtube/v3/live",
  },
  async discover(): Promise<CameraRecord[]> {
    const key = optionalEnv("YOUTUBE_API_KEY");
    if (!key) {
      console.warn("[youtube] no YOUTUBE_API_KEY — skipping (embed-only source)");
      return [];
    }
    const out: CameraRecord[] = [];
    for (const a of ANCHORS) {
      const url = new URL("https://www.googleapis.com/youtube/v3/search");
      url.searchParams.set("part", "snippet");
      url.searchParams.set("eventType", "live");
      url.searchParams.set("type", "video");
      url.searchParams.set("maxResults", "1");
      url.searchParams.set("q", a.q);
      url.searchParams.set("key", key);
      try {
        const res = await fetch(url);
        if (!res.ok) {
          console.warn(`[youtube] HTTP ${res.status} for "${a.q}"`);
          continue;
        }
        const data = (await res.json()) as YtSearchResponse;
        const item = data.items?.[0];
        const vid = item?.id?.videoId;
        if (!vid) continue;
        out.push({
          source_id: "youtube-live",
          external_id: a.q, // stable across ingests even as the live video rotates
          name: item?.snippet?.title ?? `${a.city} live cam`,
          description: item?.snippet?.channelTitle ?? null,
          publish_signal: "platform-api",
          type: a.type,
          lat: a.lat,
          lon: a.lon,
          country_code: a.cc,
          region: null,
          city: a.city,
          vendor: null,
          protocol: "embed",
          source_url: `https://www.youtube.com/embed/${vid}`,
          thumbnail_url: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
          has_audio: false, // we never re-serve audio; embed plays via YouTube's own player
          license_class: "embed-only",
          attribution: `${item?.snippet?.channelTitle ?? "YouTube"} · via YouTube`,
          tags: ["live", "embed"],
        });
      } catch (err) {
        console.warn(`[youtube] "${a.q}" failed:`, (err as Error).message);
      }
    }
    return out;
  },
};
