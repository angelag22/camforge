// Geo helpers for the advanced search. The "target a zone / country / place"
// feature resolves a free-text place into a bounding box (or a country code)
// which then drives a PostGIS query.

export interface GeocodeResult {
  displayName: string;
  lat: number;
  lon: number;
  bbox: [number, number, number, number]; // [west, south, east, north]
  countryCode?: string;
  type?: string; // country | state | city | ...
}

// Nominatim (OpenStreetMap) is free and public; its usage policy requires a
// descriptive User-Agent and low request rates. We geocode on demand (not in a
// loop), so this stays well within policy. Swap for a self-hosted/commercial
// geocoder for production volume.
const NOMINATIM = "https://nominatim.openstreetmap.org/search";

export async function geocodePlace(
  place: string,
  signal?: AbortSignal,
): Promise<GeocodeResult | null> {
  const url = new URL(NOMINATIM);
  url.searchParams.set("q", place);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("addressdetails", "1");

  const res = await fetch(url, {
    headers: { "User-Agent": "CamForge/0.1 (public-webcam aggregator)" },
    signal,
  });
  if (!res.ok) return null;
  const arr = (await res.json()) as Array<{
    display_name: string;
    lat: string;
    lon: string;
    boundingbox: [string, string, string, string]; // [south, north, west, east]
    type?: string;
    address?: { country_code?: string };
  }>;
  if (!arr.length) return null;
  const r = arr[0];
  // Nominatim boundingbox order is [south, north, west, east]; normalize to
  // [west, south, east, north].
  const [south, north, west, east] = r.boundingbox.map(Number) as [
    number,
    number,
    number,
    number,
  ];
  return {
    displayName: r.display_name,
    lat: Number(r.lat),
    lon: Number(r.lon),
    bbox: [west, south, east, north],
    countryCode: r.address?.country_code?.toUpperCase(),
    type: r.type,
  };
}

// Clamp a bbox to valid lat/lon ranges (guards against malformed input).
export function sanitizeBbox(
  b: [number, number, number, number],
): [number, number, number, number] {
  const [w, s, e, n] = b;
  return [
    Math.max(-180, Math.min(180, w)),
    Math.max(-90, Math.min(90, s)),
    Math.max(-180, Math.min(180, e)),
    Math.max(-90, Math.min(90, n)),
  ];
}
