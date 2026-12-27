// YouTube live public webcams — EMBED-ONLY. YouTube's ToS requires embedding via
// the official player and forbids ripping the underlying stream, so we store
// protocol='embed' and license_class='embed-only'; the AI relay is disabled for
// these (frame-grab would need a downloader). Rather than hardcode fragile video
// IDs, we resolve CURRENT live videos for curated locations via the Data API.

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
  maxResults?: number;
}

const ANCHORS: Anchor[] = [
  // Cataluña (ES)
  { q: "Barcelona webcam live", lat: 41.3874, lon: 2.1686, city: "Barcelona", cc: "ES", type: "public-space", maxResults: 5 },
  { q: "Girona Costa Brava webcam live", lat: 41.9794, lon: 2.8214, city: "Girona", cc: "ES", type: "tourism", maxResults: 3 },
  { q: "Tarragona Salou webcam live", lat: 41.1189, lon: 1.2445, city: "Tarragona", cc: "ES", type: "tourism", maxResults: 3 },
  { q: "Baqueira Beret Pyrenees webcam live", lat: 42.6997, lon: 0.9347, city: "Vielha", cc: "ES", type: "weather", maxResults: 3 },

  // Resto de España (ES)
  { q: "Madrid webcam live", lat: 40.4168, lon: -3.7038, city: "Madrid", cc: "ES", type: "public-space", maxResults: 4 },
  { q: "Valencia webcam live", lat: 39.4699, lon: -0.3763, city: "Valencia", cc: "ES", type: "public-space", maxResults: 3 },
  { q: "Malaga Marbella webcam live", lat: 36.7213, lon: -4.4214, city: "Málaga", cc: "ES", type: "tourism", maxResults: 3 },
  { q: "Mallorca Ibiza webcam live", lat: 39.5696, lon: 2.6502, city: "Palma", cc: "ES", type: "tourism", maxResults: 3 },
  { q: "Canary Islands webcam live", lat: 28.4636, lon: -16.2518, city: "Santa Cruz de Tenerife", cc: "ES", type: "tourism", maxResults: 3 },

  // Andorra (AD)
  { q: "Andorra Grandvalira webcam live", lat: 42.5463, lon: 1.7336, city: "Canillo", cc: "AD", type: "weather", maxResults: 4 },

  // Sur de Francia (FR)
  { q: "Nice Cote d Azur webcam live", lat: 43.7102, lon: 7.262, city: "Nice", cc: "FR", type: "tourism", maxResults: 4 },
  { q: "Marseille webcam live", lat: 43.2965, lon: 5.3698, city: "Marseille", cc: "FR", type: "public-space", maxResults: 4 },
  { q: "Chamonix Mont Blanc webcam live", lat: 45.9237, lon: 6.8694, city: "Chamonix", cc: "FR", type: "weather", maxResults: 4 },
  { q: "Biarritz Pays Basque webcam live", lat: 43.4832, lon: -1.5586, city: "Biarritz", cc: "FR", type: "tourism", maxResults: 3 },
  { q: "Montpellier Perpignan webcam live", lat: 43.6108, lon: 3.8767, city: "Montpellier", cc: "FR", type: "public-space", maxResults: 3 },

  // Globales / Europa (mantener variedad)
  { q: "Paris Eiffel Tower live cam", lat: 48.86, lon: 2.2945, city: "Paris", cc: "FR", type: "tourism", maxResults: 2 },
  { q: "Rome Trevi Fountain live cam", lat: 41.9009, lon: 12.4833, city: "Rome", cc: "IT", type: "tourism", maxResults: 2 },
  { q: "London Abbey Road live cam", lat: 51.532, lon: -0.1779, city: "London", cc: "GB", type: "public-space", maxResults: 2 },
  { q: "Amsterdam live cam", lat: 52.373, lon: 4.8926, city: "Amsterdam", cc: "NL", type: "public-space", maxResults: 2 },
  { q: "Tokyo Shibuya live cam", lat: 35.6595, lon: 139.7005, city: "Tokyo", cc: "JP", type: "public-space", maxResults: 2 },
  { q: "New York Times Square live cam", lat: 40.758, lon: -73.9855, city: "New York", cc: "US", type: "public-space", maxResults: 2 },
];

interface YtSearchResponse {
  items?: Array<{
    id?: { videoId?: string };
    snippet?: { title?: string; channelTitle?: string };
  }>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
    const seenVideoIds = new Set<string>();

    for (const a of ANCHORS) {
      const maxResults = String(a.maxResults ?? 3);
      const url = new URL("https://www.googleapis.com/youtube/v3/search");
      url.searchParams.set("part", "snippet");
      url.searchParams.set("eventType", "live");
      url.searchParams.set("type", "video");
      url.searchParams.set("maxResults", maxResults);
      url.searchParams.set("q", a.q);
      url.searchParams.set("key", key);

      try {
        const res = await fetch(url);
        if (!res.ok) {
          console.warn(`[youtube] HTTP ${res.status} for "${a.q}"`);
          if (res.status === 403) break; // cuota agotada: parar limpio
          continue;
        }
        const data = (await res.json()) as YtSearchResponse;
        for (const item of data.items ?? []) {
          const vid = item?.id?.videoId;
          if (!vid || seenVideoIds.has(vid)) continue;
          seenVideoIds.add(vid);

          out.push({
            source_id: "youtube-live",
            external_id: `yt:${vid}`,
            name: item?.snippet?.title ?? `${a.city} live cam`,
            description: item?.snippet?.channelTitle ?? null,
            publish_signal: "platform-api",
            type: a.type,
            lat: a.lat,
            lon: a.lon,
            country_code: a.cc,
            region: a.cc === "ES" && ["Barcelona", "Girona", "Tarragona", "Vielha"].includes(a.city) ? "Catalunya" : null,
            city: a.city,
            vendor: null,
            protocol: "embed",
            source_url: `https://www.youtube.com/embed/${vid}`,
            thumbnail_url: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
            has_audio: false,
            license_class: "embed-only",
            attribution: `${item?.snippet?.channelTitle ?? "YouTube"} · via YouTube`,
            tags: ["live", "embed"],
          });
        }
      } catch (err) {
        console.warn(`[youtube] "${a.q}" failed:`, (err as Error).message);
      }

      await sleep(200);
    }

    return out;
  },
};
