import { loadEnv } from "@/lib/env";

// Bulk-registers every stream-capable camera as an on-demand MediaMTX relay path
// and persists relay_url. On-demand means these paths cost nothing until someone
// watches them, so this scales to thousands. Run after ingest, and after any
// MediaMTX restart (runtime paths are lost on restart).
loadEnv();
const { sql } = await import("@/lib/db");
const { registerRelay, relayPathName, relayHealthy } = await import("@/lib/relay");

if (!(await relayHealthy())) {
  console.error("MediaMTX not reachable — start it: docker compose --profile media up -d");
  process.exit(1);
}

const MAX = Number(process.env.RELAY_SYNC_MAX ?? "5000");
const CONC = Number(process.env.RELAY_SYNC_CONCURRENCY ?? "10");

const cams = (await sql`
  select id, stream_url from cameras
  where stream_url is not null and visibility = 'public'
  limit ${MAX}
`) as Array<{ id: string; stream_url: string }>;

console.log(`Registering ${cams.length} on-demand relay paths (concurrency ${CONC})…`);
let ok = 0;
let fail = 0;
let idx = 0;

async function worker() {
  while (idx < cams.length) {
    const c = cams[idx++];
    try {
      const name = relayPathName(c.id);
      const relay = await registerRelay(name, c.stream_url);
      await sql`update cameras set relay_url = ${relay.hlsUrl} where id = ${c.id}`;
      ok++;
    } catch {
      fail++;
    }
    const done = ok + fail;
    if (done % 200 === 0) console.log(`  ${done}/${cams.length}`);
  }
}

await Promise.all(Array.from({ length: CONC }, () => worker()));
console.log(`\n✔ relay sync done — ${ok} registered, ${fail} failed.`);
await sql.end();
