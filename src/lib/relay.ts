// Phase 4 media relay. Registers a camera's stream as an on-demand path in
// MediaMTX, which pulls the source only while someone is watching and republishes
// it on OUR unified endpoints (HLS + WebRTC/WHEP). By default we TRANSCODE with
// ffmpeg and strip audio (-an) — that normalizes heterogeneous camera codecs to
// H.264 AND enforces the audio kill-switch (a passthrough would leak source
// audio). Requires `docker compose --profile media up -d`.

import { optionalEnv } from "./env";

const API = optionalEnv("MEDIAMTX_API_URL", "http://localhost:19997");
const HLS = optionalEnv("MEDIAMTX_HLS_URL", "http://localhost:18888");
const WEBRTC = optionalEnv("MEDIAMTX_WEBRTC_URL", "http://localhost:18889");

export interface RelayUrls {
  path: string;
  hlsUrl: string;
  whepUrl: string;
  transcode: boolean;
}

export function relayPathName(cameraId: string): string {
  return "cam" + cameraId.replace(/[^a-zA-Z0-9]/g, "");
}

// Reject anything that isn't a clean http(s)/rtsp URL — the source is embedded in
// the ffmpeg command MediaMTX runs, so no whitespace/metacharacters.
function validSource(url: string): boolean {
  return /^(https?|rtsp):\/\/[^\s`$;|&<>()]+$/i.test(url);
}

export async function relayHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`${API}/v3/paths/list`, {
      signal: AbortSignal.timeout(2500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Is this relay path already configured in MediaMTX? Lets the endpoint skip
// re-registration for already-synced cameras (persistence + scale).
export async function relayPathExists(name: string): Promise<boolean> {
  try {
    const res = await fetch(`${API}/v3/config/paths/get/${name}`, {
      signal: AbortSignal.timeout(2500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function relayUrlsFor(name: string): RelayUrls {
  return {
    path: name,
    hlsUrl: `${HLS}/${name}/index.m3u8`,
    whepUrl: `${WEBRTC}/${name}/whep`,
    transcode: false,
  };
}

export async function registerRelay(
  name: string,
  sourceUrl: string,
  opts: { transcode?: boolean } = {},
): Promise<RelayUrls> {
  if (!validSource(sourceUrl)) throw new Error("invalid or unsafe stream source URL");
  // Default: remux (copy video) + strip audio. Fast start, audio killed, and
  // most cameras are already browser-friendly H.264. Full transcode is opt-in
  // for exotic codecs (H.265, etc.). $MTX_PATH is substituted by MediaMTX.
  const transcode = opts.transcode ?? false;
  const runCmd = transcode
    ? `ffmpeg -hide_banner -loglevel error -nostdin -i ${sourceUrl} ` +
      `-an -c:v libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p ` +
      `-f rtsp rtsp://localhost:8554/$MTX_PATH`
    : `ffmpeg -hide_banner -loglevel error -nostdin -i ${sourceUrl} ` +
      `-c:v copy -an -f rtsp rtsp://localhost:8554/$MTX_PATH`;

  const config = {
    runOnDemand: runCmd,
    runOnDemandRestart: true,
    runOnDemandStartTimeout: "12s",
    runOnDemandCloseAfter: "60s",
  };

  // replace = upsert: creates or overwrites, so a changed command always applies
  // (add would 400 on an existing path and keep the stale config).
  const res = await fetch(`${API}/v3/config/paths/replace/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(config),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`MediaMTX configure path failed: HTTP ${res.status}`);
  }
  return {
    path: name,
    hlsUrl: `${HLS}/${name}/index.m3u8`,
    whepUrl: `${WEBRTC}/${name}/whep`,
    transcode,
  };
}
