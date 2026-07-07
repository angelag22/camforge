import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { geocodePlace, sanitizeBbox } from "@/lib/geo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Advanced geo-targeted search. Target by:
//   ?place=Los Angeles            (geocoded to a bbox server-side)
//   ?bbox=w,s,e,n                 (viewport / explicit box)
//   ?lat=..&lon=..&radiusKm=..    (radius around a point)
//   ?country=US&region=California&city=...
//   ?type=traffic&status=online&source=caltrans&q=bridge
function parseNum(v: string | null): number | undefined {
  if (v == null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const limit = Math.min(Math.max(parseNum(p.get("limit")) ?? 500, 1), 2000);
  const offset = Math.max(parseNum(p.get("offset")) ?? 0, 0);

  // Resolve a place name into a bbox if given and no explicit bbox.
  let bbox: [number, number, number, number] | undefined;
  let resolvedPlace: string | undefined;
  const bboxParam = p.get("bbox");
  if (bboxParam) {
    const parts = bboxParam.split(",").map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite)) {
      bbox = sanitizeBbox(parts as [number, number, number, number]);
    }
  }
  const place = p.get("place");
  if (!bbox && place) {
    const g = await geocodePlace(place).catch(() => null);
    if (g) {
      bbox = sanitizeBbox(g.bbox);
      resolvedPlace = g.displayName;
    }
  }

  const lat = parseNum(p.get("lat"));
  const lon = parseNum(p.get("lon"));
  const radiusKm = parseNum(p.get("radiusKm"));
  const near =
    lat != null && lon != null && radiusKm != null ? { lat, lon, radiusKm } : undefined;

  const country = p.get("country")?.toUpperCase();
  const region = p.get("region");
  const city = p.get("city");
  const type = p.get("type");
  const status = p.get("status");
  const source = p.get("source");
  const q = p.get("q");

  // Build the WHERE clause from nested sql fragments.
  const conds = [sql`visibility = 'public'`];
  if (bbox) {
    const [w, s, e, n] = bbox;
    // A near-global geography envelope inverts in PostGIS (it spans > half the
    // globe), so at very low zoom we drop the bbox filter and just page results.
    const nearGlobal = e - w >= 340 || n - s >= 160;
    if (!nearGlobal) {
      conds.push(
        sql`ST_Intersects(geog, ST_MakeEnvelope(${w}, ${s}, ${e}, ${n}, 4326)::geography)`,
      );
    }
  }
  if (near) {
    conds.push(
      sql`ST_DWithin(geog, ST_MakePoint(${near.lon}, ${near.lat})::geography, ${near.radiusKm * 1000})`,
    );
  }
  if (country) conds.push(sql`country_code = ${country}`);
  // Exact (case-insensitive) match -- ILIKE with the raw value would let a
  // user-supplied % or _ wildcard silently bypass the filter.
  if (region) conds.push(sql`lower(region) = lower(${region})`);
  if (city) conds.push(sql`lower(city) = lower(${city})`);
  if (type) conds.push(sql`type = ${type}`);
  if (status) conds.push(sql`status = ${status}`);
  if (source) conds.push(sql`source_id = ${source}`);
  if (q) conds.push(sql`(name ILIKE ${"%" + q + "%"} OR description ILIKE ${"%" + q + "%"})`);

  let where = sql``;
  conds.forEach((c, i) => {
    where = i === 0 ? sql`where ${c}` : sql`${where} and ${c}`;
  });

  const orderBy = near
    ? sql`order by geog <-> ST_MakePoint(${near.lon}, ${near.lat})::geography`
    : sql`order by name asc`;

  const rows = await sql`
    select id, name, type, source_id, status, thumbnail_url, source_url, protocol,
           attribution, license_class, city, region, country_code,
           ST_Y(geog::geometry) as lat, ST_X(geog::geometry) as lon,
           count(*) over() as total
    from cameras
    ${where}
    ${orderBy}
    limit ${limit} offset ${offset}
  `;

  const total = rows.length ? Number(rows[0].total) : 0;
  const cameras = rows.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    source: r.source_id,
    status: r.status,
    lat: Number(r.lat),
    lon: Number(r.lon),
    thumbnail_url: r.thumbnail_url,
    source_url: r.source_url,
    protocol: r.protocol,
    attribution: r.attribution,
    license_class: r.license_class,
    city: r.city,
    region: r.region,
    country_code: r.country_code,
  }));

  return NextResponse.json({
    total,
    count: cameras.length,
    limit,
    offset,
    bbox,
    resolvedPlace,
    cameras,
  });
}
