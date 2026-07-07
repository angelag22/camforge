import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "not found" }, { status: 404 });

  const rows = await sql`
    select c.id, c.name, c.description, c.type, c.source_id, c.status,
           c.thumbnail_url, c.source_url, c.stream_url, c.video_url, c.relay_url, c.protocol, c.vendor,
           c.attribution, c.license_class, c.publish_signal,
           c.city, c.region, c.country_code, c.tags, c.has_audio,
           c.first_seen, c.last_seen, c.last_checked_at,
           ST_Y(c.geog::geometry) as lat, ST_X(c.geog::geometry) as lon
    from cameras c
    where c.id = ${id}
    limit 1
  `;
  if (!rows.length) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const c = rows[0];

  const observations = await sql`
    select id, event_type, observed_at, caption, answer, alert_level, objects, scene, model_id
    from observations
    where camera_id = ${id}
    order by observed_at desc
    limit 20
  `;

  return NextResponse.json({
    camera: {
      ...c,
      lat: Number(c.lat),
      lon: Number(c.lon),
    },
    observations,
  });
}
