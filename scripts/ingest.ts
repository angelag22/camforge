import { loadEnv } from "@/lib/env";

loadEnv();
const { sql } = await import("@/lib/db");
const { connectors, getConnector } = await import("@/connectors/registry");
const { ingestGate } = await import("@/lib/policy");

const only = process.argv[2];
const list = only ? [getConnector(only)].filter(Boolean) : connectors;

if (only && !list.length) {
  console.error(`Unknown connector: ${only}`);
  console.error(`Available: ${connectors.map((c) => c.source.id).join(", ")}`);
  process.exit(1);
}

let totalAccepted = 0;
let totalRejected = 0;

for (const connector of list) {
  const c = connector!;
  console.log(`\n▶ ${c.source.id} — ${c.source.name}`);

  // Register/refresh the source row.
  await sql`
    insert into sources (id, name, kind, license_class, attribution, homepage)
    values (${c.source.id}, ${c.source.name}, ${c.source.kind},
            ${c.source.license_class}, ${c.source.attribution ?? null},
            ${c.source.homepage ?? null})
    on conflict (id) do update set
      name = excluded.name, kind = excluded.kind,
      license_class = excluded.license_class, attribution = excluded.attribution,
      homepage = excluded.homepage
  `;

  let discovered = 0;
  let accepted = 0;
  let rejected = 0;
  let offlined = 0;
  try {
    const cams = await c.discover();
    discovered = cams.length;
    const reject = async (cam: (typeof cams)[number], reason: string) => {
      rejected++;
      await sql`
        insert into audit_log (action, subject, detail)
        values ('ingest.reject', ${cam.source_url}, ${sql.json({ reason, source: cam.source_id })})
      `.catch(() => {});
    };

    for (const cam of cams) {
      const gate = ingestGate(cam);
      if (!gate.ok) {
        await reject(cam, gate.reason ?? "gate");
        continue;
      }
      // Range-validate coordinates: an out-of-range value would throw on the
      // ::geography cast and, without isolation, abort the whole batch.
      if (
        !Number.isFinite(cam.lat) ||
        !Number.isFinite(cam.lon) ||
        Math.abs(cam.lat) > 90 ||
        Math.abs(cam.lon) > 180
      ) {
        await reject(cam, `coordinate out of range: ${cam.lat},${cam.lon}`);
        continue;
      }
      // Derive real status from the source's own availability flag (each
      // connector records it in tags) instead of faking 'online'.
      const status = (cam.tags ?? []).some((t) =>
        ["out-of-service", "inactive", "unavailable", "offline"].includes(t),
      )
        ? "offline"
        : "online";
      try {
        await sql`
          insert into cameras (
            source_id, external_id, name, description, publish_signal, type,
            geog, country_code, region, city, vendor, protocol, source_url,
            stream_url, video_url, thumbnail_url, has_audio, license_class, attribution, tags,
            status, last_checked_at, last_seen, updated_at
          ) values (
            ${cam.source_id}, ${cam.external_id}, ${cam.name}, ${cam.description ?? null},
            ${cam.publish_signal}, ${cam.type},
            ST_SetSRID(ST_MakePoint(${cam.lon}, ${cam.lat}), 4326)::geography,
            ${cam.country_code ?? null}, ${cam.region ?? null}, ${cam.city ?? null},
            ${cam.vendor ?? null}, ${cam.protocol}, ${cam.source_url},
            ${cam.stream_url ?? null}, ${cam.video_url ?? null}, ${cam.thumbnail_url ?? null},
            ${cam.has_audio ?? false},
            ${cam.license_class}, ${cam.attribution ?? null}, ${cam.tags ?? []},
            ${status}, now(), now(), now()
          )
          on conflict (source_id, external_id) do update set
            name = excluded.name, description = excluded.description,
            geog = excluded.geog, country_code = excluded.country_code,
            region = excluded.region, city = excluded.city,
            protocol = excluded.protocol, source_url = excluded.source_url,
            stream_url = excluded.stream_url, video_url = excluded.video_url,
            thumbnail_url = excluded.thumbnail_url,
            tags = excluded.tags, status = excluded.status, last_checked_at = now(),
            last_seen = now(), updated_at = now()
        `;
        accepted++;
      } catch (rowErr) {
        // One bad row must not abort the batch.
        await reject(cam, (rowErr as Error).message);
      }
    }
    if (discovered > 0) {
      // Key the sweep on the DISCOVERED id set, not last_seen: a row that was
      // seen this run but failed to write (transient DB error) or was rejected
      // is still in the feed and must not be offlined.
      const discoveredIds = cams.map((x) => x.external_id);
      const [{ n: dbCount }] = await sql`
        select count(*)::int as n from cameras where source_id = ${c.source.id}
      `;
      // Only sweep when the feed looks complete -- a truncated/partial discover
      // (far fewer than we already know) must not mass-offline live cameras.
      if (Number(dbCount) === 0 || discovered >= Number(dbCount) * 0.5) {
        const [{ n }] = await sql`
          with upd as (
            update cameras set status = 'offline', updated_at = now()
            where source_id = ${c.source.id} and status <> 'offline'
              and not (external_id = any(${discoveredIds}))
            returning 1
          ) select count(*)::int as n from upd
        `;
        offlined = Number(n);
        if (c.source.id === "youtube-live" && accepted >= 20) {
          const [{ n: pruned }] = await sql`
            with del as (
              delete from cameras
              where source_id = 'youtube-live'
                and status = 'offline'
              returning 1
            ) select count(*)::int as n from del
          `;
          if (Number(pruned) > 0) {
            console.log(`  [youtube-live] pruned ${pruned} offline cameras`);
          }
        }
      } else {
        console.warn(
          `  [${c.source.id}] discovered ${discovered} < 50% of ${dbCount} known -- skipping offline sweep (feed looks truncated)`,
        );
      }
      // One status sample per camera of this source, then recompute 7-day uptime.
      await sql`
        insert into status_samples (camera_id, online)
        select id, status = 'online' from cameras where source_id = ${c.source.id}
      `;
      await sql`
        update cameras cam set uptime_ratio_7d = sub.ratio
        from (
          select camera_id, avg(case when online then 1 else 0 end)::real as ratio
          from status_samples
          where at > now() - interval '7 days'
          group by camera_id
        ) sub
        where cam.id = sub.camera_id and cam.source_id = ${c.source.id}
      `;
    }
    await sql`
      insert into audit_log (action, subject, detail)
      values ('ingest.accept', ${c.source.id}, ${sql.json({ discovered, accepted, rejected, offlined })})
    `;
  } catch (err) {
    console.error(`  ✗ discover failed: ${(err as Error).message}`);
    continue;
  }

  console.log(
    `  discovered ${discovered} · accepted ${accepted} · rejected ${rejected} · offlined ${offlined}`,
  );
  totalAccepted += accepted;
  totalRejected += rejected;
}

// Retain ~8 days of status samples.
await sql`delete from status_samples where at < now() - interval '8 days'`;
console.log(`\n✔ Ingest complete — accepted ${totalAccepted}, rejected ${totalRejected}.`);
await sql.end();
