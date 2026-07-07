import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/osint/findings?state=discovered&limit=200
// Lists exposure findings (metadata only), ranked by exposure score, for the
// responsible-disclosure dashboard.
export async function GET(req: NextRequest) {
  const state = req.nextUrl.searchParams.get("state");
  // Number(null) and Number("") are 0 (finite), which would collapse to 1 --
  // treat a missing/empty param as "use the default".
  const rawLimit = req.nextUrl.searchParams.get("limit");
  const parsedLimit = rawLimit == null || rawLimit === "" ? NaN : Number(rawLimit);
  const limit = Math.min(Math.max(Number.isFinite(parsedLimit) ? parsedLimit : 200, 1), 1000);

  const conds = [sql`true`];
  if (state) conds.push(sql`disclosure_state = ${state}`);
  let where = sql``;
  conds.forEach((c, i) => {
    where = i === 0 ? sql`where ${c}` : sql`${where} and ${c}`;
  });

  const rows = await sql`
    select id, scope, engine, host(ip) as ip, port, product, transport,
           country_code, asn, cve_matches, exposure_score, disclosure_state,
           owner_contact, first_seen, last_seen,
           ST_Y(geog::geometry) as lat, ST_X(geog::geometry) as lon
    from exposure_findings
    ${where}
    order by exposure_score desc nulls last, last_seen desc
    limit ${limit}
  `;
  return NextResponse.json({ count: rows.length, findings: rows });
}
