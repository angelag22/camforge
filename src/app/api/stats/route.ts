import { NextResponse } from "next/server";
import { sql } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const [totals] = await sql`
    select
      (select count(*) from cameras where visibility = 'public') as cameras,
      (select count(*) from sources) as sources,
      (select count(*) from observations) as observations,
      (select count(*) from exposure_findings) as exposures
  `;
  const bySource = await sql`
    select source_id, count(*) as n from cameras where visibility='public'
    group by source_id order by n desc
  `;
  const byType = await sql`
    select type, count(*) as n from cameras where visibility='public'
    group by type order by n desc
  `;
  const byCountry = await sql`
    select country_code, count(*) as n from cameras where visibility='public'
    group by country_code order by n desc
  `;
  return NextResponse.json({
    totals: {
      cameras: Number(totals.cameras),
      sources: Number(totals.sources),
      observations: Number(totals.observations),
      exposures: Number(totals.exposures),
    },
    bySource,
    byType,
    byCountry,
  });
}
