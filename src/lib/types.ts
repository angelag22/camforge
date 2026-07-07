// Shared domain types. These mirror the DB schema in db/migrations/0001_init.sql.

export type LicenseClass =
  | "redistributable" // gov open-data, public-domain — we can re-serve
  | "embed-only" // YouTube/Twitch — official player only
  | "display-only" // Windy etc. — show with attribution, no re-export
  | "metadata-only"; // OSINT exposure — never the stream

export type PublishSignal =
  | "platform-api"
  | "operator-page"
  | "gov-open-data"
  | "operator-optin";

export type CameraType =
  | "traffic"
  | "weather"
  | "tourism"
  | "marine"
  | "aviation"
  | "wildlife"
  | "public-space";

export type Protocol = "http-snapshot" | "hls" | "rtsp-public" | "mjpeg" | "embed";

export interface CameraRecord {
  source_id: string;
  external_id: string;
  name: string;
  description?: string | null;
  publish_signal: PublishSignal;
  type: CameraType;
  lat: number;
  lon: number;
  country_code?: string | null;
  region?: string | null;
  city?: string | null;
  vendor?: string | null;
  protocol: Protocol;
  source_url: string;
  stream_url?: string | null; // HLS/RTSP stream for the relay, if the source has one
  video_url?: string | null; // direct-playable video (MP4 loop / HLS), no relay needed
  thumbnail_url?: string | null;
  has_audio?: boolean;
  license_class: LicenseClass;
  attribution?: string | null;
  tags?: string[];
}

export interface SourceRecord {
  id: string;
  name: string;
  kind: string;
  license_class: LicenseClass;
  attribution?: string | null;
  homepage?: string | null;
}

// The advanced geo/attribute search query — the feature that lets an operator
// target a bbox, a radius around a point, a country/region/city, or a text query.
export interface CameraSearchQuery {
  bbox?: [number, number, number, number]; // [west, south, east, north]
  near?: { lat: number; lon: number; radiusKm: number };
  country?: string;
  region?: string;
  city?: string;
  type?: CameraType;
  status?: string;
  source?: string;
  q?: string; // free-text over name/description
  limit?: number;
  offset?: number;
}
