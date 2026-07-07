import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { osintScopeGate } from "@/lib/policy";
import { optionalEnv } from "@/lib/env";
import { matchCVEs, scoreExposure } from "@/lib/exposure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/osint/scan  { scope: "net:203.0.113.0/24", engine?: "shodan" }
//
// DEFENSIVE exposure discovery for AUTHORIZED assets only. The scope gate is
// structural: a scope not present in OSINT_AUTHORIZED_SCOPES is refused before
// any network call. This module reads exposure METADATA only (banners, ports,
// product strings, geolocation). It never authenticates to, logs into, or
// streams from any device — that line is the difference between security
// research and unauthorized access.
export async function POST(req: Request) {
  let scope = "";
  let engine = "shodan";
  try {
    const body = (await req.json()) as { scope?: string; engine?: string };
    scope = (body?.scope ?? "").trim();
    engine = (body?.engine ?? "shodan").trim();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  if (!scope) return NextResponse.json({ error: "missing scope" }, { status: 400 });

  const gate = osintScopeGate(scope);
  await sql`
    insert into audit_log (action, subject, detail)
    values ('osint.query', ${scope}, ${sql.json({ engine, authorized: gate.ok, reason: gate.reason ?? null })})
  `;
  if (!gate.ok) {
    return NextResponse.json(
      {
        error: "scope not authorized",
        reason: gate.reason,
        howto:
          "Add the scope to OSINT_AUTHORIZED_SCOPES in .env (e.g. net:203.0.113.0/24,asn:AS64500). Only scan assets you own or are mandated to test.",
      },
      { status: 403 },
    );
  }

  if (engine === "shodan") {
    const key = optionalEnv("SHODAN_API_KEY");
    if (!key) {
      return NextResponse.json(
        {
          error: "shodan not configured",
          hint: "Set SHODAN_API_KEY in .env to enable scoped metadata discovery.",
        },
        { status: 501 },
      );
    }
    // Scoped, metadata-only Shodan query. The scope filter (net:/asn:/org:) is
    // sent verbatim so results cannot spill outside authorized space.
    const url = new URL("https://api.shodan.io/shodan/host/search");
    url.searchParams.set("key", key);
    url.searchParams.set("query", `${scope} device:webcam`);
    url.searchParams.set("minify", "true");
    const res = await fetch(url);
    if (!res.ok) {
      return NextResponse.json(
        { error: `shodan HTTP ${res.status}` },
        { status: 502 },
      );
    }
    const data = (await res.json()) as {
      total?: number;
      matches?: Array<{
        ip_str?: string;
        port?: number;
        product?: string;
        transport?: string;
        location?: { country_code?: string; latitude?: number; longitude?: number };
        asn?: string;
      }>;
    };
    let stored = 0;
    for (const m of data.matches ?? []) {
      if (!m.ip_str || m.port == null) continue;
      const lat = m.location?.latitude;
      const lon = m.location?.longitude;
      const cves = matchCVEs(m.product);
      const score = scoreExposure({ port: m.port, transport: m.transport, product: m.product });
      try {
        await sql`
          insert into exposure_findings
            (scope, engine, ip, port, product, transport, country_code, asn, geog,
             cve_matches, exposure_score)
          values
            (${scope}, 'shodan', ${m.ip_str}::inet, ${m.port}, ${m.product ?? null},
             ${m.transport ?? null}, ${m.location?.country_code ?? null}, ${m.asn ?? null},
             ${lat != null && lon != null ? sql`ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)::geography` : null},
             ${cves}, ${score})
          on conflict (engine, ip, port) do update set
            product = excluded.product, cve_matches = excluded.cve_matches,
            exposure_score = excluded.exposure_score, last_seen = now()
        `;
        stored++;
      } catch {
        // Malformed ip_str (not a valid INET) -- skip this record, keep scanning.
      }
    }
    return NextResponse.json({
      scope,
      engine,
      total: data.total ?? stored,
      stored,
      note: "metadata-only; no device access performed. Route findings to responsible disclosure.",
    });
  }

  return NextResponse.json({ error: `unsupported engine: ${engine}` }, { status: 400 });
}
