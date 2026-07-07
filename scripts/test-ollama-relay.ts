// Standalone end-to-end check for the local (Ollama) AI-relay backend.
// Picks a real public snapshot camera, fetches its current frame, and runs the
// local VLM over it -- no dev server, no cloud key. Usage: `tsx scripts/test-ollama-relay.ts`
import { loadEnv } from "@/lib/env";
loadEnv();

import { sql } from "@/lib/db";
import { analyzeFrameOllama } from "@/lib/ollama-relay";
import type { FrameImage } from "@/lib/ai-relay";

async function main() {
  const rows = await sql<{ id: string; name: string; source_id: string; url: string }[]>`
    select id, name, source_id, coalesce(thumbnail_url, source_url) as url
    from cameras
    where visibility = 'public' and protocol = 'http-snapshot'
      and coalesce(thumbnail_url, source_url) is not null and status = 'online'
    order by random() limit 1
  `;
  if (!rows.length) {
    console.error("no analyzable snapshot camera found");
    process.exit(1);
  }
  const cam = rows[0];
  console.log(`camera: ${cam.name} (${cam.source_id}) ${cam.id}`);
  console.log(`frame:  ${cam.url}`);

  const res = await fetch(cam.url, {
    headers: { "User-Agent": "CamForge/0.1" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`snapshot HTTP ${res.status}`);
  const ct = res.headers.get("content-type") ?? "";
  const image: FrameImage = {
    mediaType: ct.includes("png") ? "image/png" : "image/jpeg",
    data: Buffer.from(await res.arrayBuffer()).toString("base64"),
  };
  console.log(`fetched ${((image.data.length * 3) / 4 / 1024).toFixed(0)} KB, ${image.mediaType}`);

  const t0 = Date.now();
  const { analysis, model } = await analyzeFrameOllama({
    image,
    question: "How busy is this scene right now?",
  });
  console.log(`\nmodel: ${model}   (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  console.log(JSON.stringify(analysis, null, 2));
  await sql.end({ timeout: 5 });
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});
