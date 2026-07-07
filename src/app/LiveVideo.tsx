"use client";

import { useEffect, useRef, useState } from "react";

export interface LiveCam {
  id: string;
  name?: string;
  protocol?: string;
  source_url?: string;
  stream_url?: string;
  video_url?: string;
  thumbnail_url?: string;
}

// Robust live player. Priority:
//   1. video_url  -> direct-playable video (MP4 loop / HLS), no relay
//   2. stream_url -> MediaMTX relay, played as HLS (reliable for any H.264),
//                    or sub-second WebRTC/WHEP if lowLatency is on
// HLS uses aggressive retry so it survives the relay's ~8s ffmpeg warm-up, and
// every path resolves to a definite live/error state (never a stuck spinner).
export function LiveVideo({
  cam,
  lowLatency = false,
}: {
  cam: LiveCam;
  lowLatency?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<"connecting" | "live" | "error">("connecting");
  const [err, setErr] = useState("");

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // Reset so the overlay reflects THIS camera, not the previous one.
    setStatus("connecting");
    setErr("");

    let cancelled = false;
    let settled = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let hls: any;
    let whep: { close: () => void } | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let hlsRebuilds = 0;

    const markLive = () => {
      if (cancelled || settled) return;
      settled = true;
      setStatus("live");
    };
    const markError = (m: string) => {
      if (cancelled || settled) return;
      settled = true;
      setStatus("error");
      setErr(m);
    };
    // Backstop: nothing playable within 25s -> surface an error, never spin forever.
    const connectTimer = setTimeout(() => markError("timed out connecting"), 25000);

    const play = () => video.play().catch(() => {});
    const wireDirect = () => {
      video.addEventListener("playing", markLive, { once: true });
      video.addEventListener("error", () => markError("media failed to load"), { once: true });
    };

    const attachHls = async (url: string) => {
      if (cancelled) return;
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = url; // Safari native HLS
        wireDirect();
        play();
        return;
      }
      const { default: Hls } = await import("hls.js");
      if (cancelled) return;
      if (!Hls.isSupported()) {
        video.src = url;
        wireDirect();
        play();
        return;
      }
      const h = new Hls({
        liveDurationInfinity: true,
        manifestLoadingMaxRetry: 12,
        manifestLoadingRetryDelay: 1000,
        levelLoadingMaxRetry: 12,
        levelLoadingRetryDelay: 1000,
        fragLoadingMaxRetry: 12,
        fragLoadingRetryDelay: 1000,
      });
      h.loadSource(url);
      h.attachMedia(video);
      h.on(Hls.Events.MANIFEST_PARSED, () => {
        markLive();
        play();
      });
      h.on(Hls.Events.ERROR, (_evt: unknown, data: { fatal: boolean; type: string }) => {
        if (!data.fatal || cancelled) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          try {
            h.startLoad();
          } catch {
            /* noop */
          }
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          try {
            h.recoverMediaError();
          } catch {
            /* noop */
          }
        } else if (hlsRebuilds < 6) {
          // Unrecoverable but maybe still warming -- bounded rebuilds, then error.
          hlsRebuilds++;
          retryTimer = setTimeout(() => {
            if (cancelled) return;
            try {
              h.loadSource(url);
              h.startLoad();
            } catch {
              /* noop */
            }
          }, 2000);
        } else {
          try {
            h.destroy();
          } catch {
            /* noop */
          }
          markError("stream is not playable");
        }
      });
      hls = h;
    };

    (async () => {
      // 1) direct video
      if (cam.video_url) {
        if (/\.m3u8(\?|$)/i.test(cam.video_url)) {
          await attachHls(cam.video_url);
        } else {
          video.src = cam.video_url;
          video.loop = true; // short clips loop for continuous motion
          wireDirect();
          play();
        }
        return;
      }

      // 2) relay a stream
      const hasStream =
        cam.stream_url || (cam.source_url && /\.m3u8(\?|$)|^rtsp:\/\//i.test(cam.source_url));
      if (hasStream) {
        try {
          const res = await fetch(`/api/relay-stream/${cam.id}`, { method: "POST" });
          const data = await res.json();
          if (cancelled) return;
          if (!res.ok || !data.hlsUrl) {
            markError(data.error || "relay unavailable");
            return;
          }
          if (lowLatency && data.whepUrl) {
            try {
              const { playWhep } = await import("@/lib/whep");
              const session = await playWhep(video, data.whepUrl);
              if (cancelled) {
                session.close(); // effect torn down mid-handshake -- don't leak
                return;
              }
              whep = session;
              markLive();
              play();
              return;
            } catch {
              /* WebRTC failed -- fall through to reliable HLS */
            }
          }
          await attachHls(data.hlsUrl);
        } catch (e) {
          markError((e as Error).message);
        }
        return;
      }

      markError("no live stream for this camera");
    })();

    return () => {
      cancelled = true;
      clearTimeout(connectTimer);
      if (retryTimer) clearTimeout(retryTimer);
      try {
        hls?.destroy();
      } catch {
        /* noop */
      }
      try {
        whep?.close();
      } catch {
        /* noop */
      }
    };
  }, [cam.id, cam.stream_url, cam.video_url, cam.source_url, lowLatency]);

  return (
    <div
      style={{
        position: "relative",
        background: "#000",
        borderRadius: 8,
        overflow: "hidden",
      }}
    >
      <video
        ref={videoRef}
        controls
        autoPlay
        muted
        playsInline
        poster={cam.thumbnail_url}
        style={{ width: "100%", display: "block", aspectRatio: "16 / 9", objectFit: "cover" }}
      />
      {status !== "live" && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeItems: "center",
            pointerEvents: "none",
            background: "rgba(0,0,0,0.3)",
            color: status === "error" ? "#ffb454" : "#8fd0ff",
            fontSize: 13,
            textAlign: "center",
            padding: 8,
          }}
        >
          {status === "connecting" ? "● connecting live…" : `stream unavailable — ${err}`}
        </div>
      )}
    </div>
  );
}
