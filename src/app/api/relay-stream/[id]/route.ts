import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { looksLikeStream } from "@/lib/media";
import {
  registerRelay,
  relayHealthy,
  relayPathName,
  relayPathExists,
  relayUrlsFor,
} from "@/lib/relay";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/relay-stream/:id
// Registers the camera's stream as a MediaMTX on-demand path and returns our
// unified HLS + WHEP URLs. Transcodes to H.264 with audio stripped.
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "camera not found" }, { status: 404 });
  const rows = await sql`
    select id, protocol, source_url, stream_url
    from cameras where id = ${id} and visibility = 'public' limit 1
  `;
  if (!rows.length) return NextResponse.json({ error: "camera not found" }, { status: 404 });
  const cam = rows[0];

  if (cam.protocol === "embed") {
    return NextResponse.json(
      { error: "embed-only feed can't be relayed (official player only)" },
      { status: 400 },
    );
  }
  let source: string | null = cam.stream_url ?? null;
  if (!source && cam.source_url && looksLikeStream(cam.source_url, cam.protocol)) {
    source = cam.source_url;
  }
  if (!source) {
    return NextResponse.json(
      { error: "no stream to relay (snapshot-only camera)" },
      { status: 400 },
    );
  }

  if (!(await relayHealthy())) {
    return NextResponse.json(
      {
        error: "media relay (MediaMTX) is not running",
        hint: "start it with: docker compose --profile media up -d",
      },
      { status: 503 },
    );
  }

  try {
    const name = relayPathName(id);
    // Fast path: path already registered (e.g. by relay:sync) — return it as-is.
    if (await relayPathExists(name)) {
      return NextResponse.json({ ...relayUrlsFor(name), cached: true });
    }
    // Otherwise register on demand (copy-mode remux, audio stripped).
    const relay = await registerRelay(name, source);
    await sql`update cameras set relay_url = ${relay.hlsUrl} where id = ${id}`;
    await sql`
      insert into audit_log (action, subject, detail)
      values ('relay.register', ${id}, ${sql.json({ path: relay.path, transcode: relay.transcode })})
    `;
    return NextResponse.json(relay);
  } catch (err) {
    return NextResponse.json(
      { error: "relay registration failed", detail: (err as Error).message },
      { status: 502 },
    );
  }
}
