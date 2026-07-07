import { spawn } from "node:child_process";
import { FFMPEG_STRIP_AUDIO } from "./policy";

// The media layer (Phase 4). Grabs a single frame from a stream (HLS/RTSP/etc.)
// as a JPEG buffer so the AI relay can analyze feeds that aren't already still
// images. Audio is stripped (-an) at this boundary, always — the wiretap-law
// kill-switch. In production this runs behind MediaMTX (on-demand pull + unified
// transcode); here it's a direct ffmpeg frame-grab, which is the functional core.

export interface GrabResult {
  base64: string;
  mediaType: "image/jpeg";
}

export async function grabFrame(
  streamUrl: string,
  timeoutMs = 30000,
): Promise<GrabResult> {
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    // network stream read timeout (microseconds) so a dead feed can't hang us
    "-rw_timeout",
    "15000000",
    "-i",
    streamUrl,
    ...FFMPEG_STRIP_AUDIO, // -an : never capture audio
    "-frames:v",
    "1",
    "-q:v",
    "3",
    "-f",
    "image2pipe",
    "-vcodec",
    "mjpeg",
    "pipe:1",
  ];

  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let stderr = "";
    const killer = setTimeout(() => {
      ff.kill("SIGKILL");
      reject(new Error("frame grab timed out"));
    }, timeoutMs);

    ff.stdout.on("data", (d: Buffer) => chunks.push(d));
    ff.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    ff.on("error", (err) => {
      clearTimeout(killer);
      reject(err);
    });
    ff.on("close", (code) => {
      clearTimeout(killer);
      const buf = Buffer.concat(chunks);
      if (code === 0 && buf.length > 0) {
        resolve({ base64: buf.toString("base64"), mediaType: "image/jpeg" });
      } else {
        reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(0, 300)}`));
      }
    });
  });
}

export function looksLikeStream(url: string, protocol?: string): boolean {
  if (protocol === "hls" || protocol === "rtsp-public") return true;
  return /\.m3u8($|\?)|^rtsp:\/\//i.test(url);
}
