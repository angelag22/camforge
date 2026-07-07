// Server-side fetch guards for URLs that come from external feeds (camera
// snapshot/thumbnail URLs ingested from third-party sources). Any server-side
// fetch of such a URL is an SSRF sink, so every path goes through here:
//   - https only, never a private/loopback/link-local/metadata host
//   - never follow a redirect (a public URL could 302 to an internal one)
//   - must be an image/*, non-empty, and under a hard size cap (streamed, so a
//     body with no Content-Length cannot OOM the process)
// Shared by the thumbnail proxy and the AI-relay snapshot fetch.

export function isSafeFetchUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local")) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|::1$|fc|fd|fe80)/i.test(h)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
  return true;
}

export interface SafeImage {
  body: Buffer;
  contentType: string;
}

// Fetch an image with SSRF + size protection. Returns null on any rejection
// (unsafe URL, non-2xx, non-image, empty, over cap, network error) -- callers
// map that to their own 404/502. Never throws.
export async function fetchImageSafely(
  url: string,
  opts: { maxBytes?: number; userAgent?: string; timeoutMs?: number } = {},
): Promise<SafeImage | null> {
  const { maxBytes = 10 * 1024 * 1024, userAgent = "CamForge/0.1", timeoutMs = 15000 } = opts;
  if (!isSafeFetchUrl(url)) return null;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": userAgent },
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.startsWith("image/")) return null;
    const declared = res.headers.get("content-length");
    if (declared && Number(declared) > maxBytes) return null;

    // Stream with a running cap so a body without Content-Length still cannot
    // buffer past the limit.
    const reader = res.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    if (total === 0) return null;
    return { body: Buffer.concat(chunks), contentType: ct };
  } catch {
    return null;
  }
}

// JPEG/PNG magic-byte sniff. The VLM/Claude frame contract only accepts these
// two, so trust the bytes, not the (often wrong/missing) Content-Type.
export function sniffImageType(buf: Buffer): "image/jpeg" | "image/png" | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  )
    return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  return null;
}
