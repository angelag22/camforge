import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { isUuid } from "@/lib/validate";
import { optionalEnv } from "@/lib/env";
import { isSafeFetchUrl, fetchImageSafely } from "@/lib/safe-fetch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Thumbnail proxy for sources whose image URLs expire (Windy previews last ~10
// min on the free tier). Serves the stored URL, and when it has gone dead,
// re-resolves a fresh URL via the source API and persists it.
type Entry = { body?: Buffer; ct?: string; failed?: boolean; at: number };
const cache = new Map<string, Entry>();
const TTL_MS = 4 * 60 * 1000; // positive cache
const NEG_TTL_MS = 45 * 1000; // negative cache -- bounds re-resolve/DB writes for dead cams
const MAX_ENTRIES = 1000;

// SSRF + size guard lives in @/lib/safe-fetch (shared with the AI-relay snapshot
// fetch). Thin adapter to this route's {body, ct} shape.
async function fetchImage(url: string): Promise<{ body: Buffer; ct: string } | null> {
  const r = await fetchImageSafely(url, { timeoutMs: 8000 });
  return r ? { body: r.body, ct: r.contentType } : null;
}

async function resolveWindy(externalId: string): Promise<string | null> {
  const key = optionalEnv("WINDY_WEBCAMS_API_KEY");
  if (!key) return null;
  try {
    const res = await fetch(
      `https://api.windy.com/webcams/api/v3/webcams/${encodeURIComponent(externalId)}?include=images`,
      { headers: { "x-windy-api-key": key }, redirect: "error", signal: AbortSignal.timeout(8000) },
    );
    if (!res.ok) return null;
    const w = (await res.json()) as {
      images?: { current?: { preview?: string }; daylight?: { preview?: string } };
    };
    const url = w.images?.current?.preview ?? w.images?.daylight?.preview ?? null;
    return url && isSafeFetchUrl(url) ? url : null;
  } catch {
    return null;
  }
}

function serve(e: { body: Buffer; ct: string }) {
  return new NextResponse(new Uint8Array(e.body), {
    // Browsers re-request after this, so a persistent <img> refreshes.
    headers: { "content-type": e.ct, "cache-control": "public, max-age=60" },
  });
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return new NextResponse("not found", { status: 404 });

  // Publication gate FIRST (cheap indexed lookup) so a takedown is immediate.
  // The cache below only spares the expensive image fetch/re-resolve, not the gate.
  const rows = await sql`
    select source_id, external_id, thumbnail_url
    from cameras where id = ${id} and visibility = 'public' limit 1
  `;
  if (!rows.length) return new NextResponse("not found", { status: 404 });
  const cam = rows[0];

  const cached = cache.get(id);
  if (cached && Date.now() - cached.at < (cached.failed ? NEG_TTL_MS : TTL_MS)) {
    if (cached.failed) return new NextResponse("unavailable", { status: 502 });
    return serve({ body: cached.body!, ct: cached.ct! });
  }

  let img = cam.thumbnail_url ? await fetchImage(cam.thumbnail_url) : null;

  // Expired Windy preview -> re-resolve a fresh URL and persist it.
  if (!img && cam.source_id === "windy" && cam.external_id) {
    const fresh = await resolveWindy(cam.external_id);
    if (fresh) {
      await sql`update cameras set thumbnail_url = ${fresh}, source_url = ${fresh} where id = ${id}`.catch(
        () => {},
      );
      img = await fetchImage(fresh);
    }
  }

  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  if (!img) {
    cache.set(id, { failed: true, at: Date.now() }); // negative cache
    return new NextResponse("unavailable", { status: 502 });
  }
  cache.set(id, { ...img, at: Date.now() });
  return serve(img);
}
