// Verifies the review-fix batch end-to-end (no dev server needed):
//   1. fetchImageSafely: real image passes, SSRF host blocked, non-image blocked
//   2. sniffImageType: magic bytes -> correct media type
//   3. dispatcher: Ollama unreachable + no cloud key -> clear "local down" error
//   4. real local analyze through the Ollama backend
// Force a local-only, dead-Ollama config for the dispatcher test BEFORE imports.
process.env.CAMFORGE_AI_BACKEND = "auto";
process.env.ANTHROPIC_API_KEY = ""; // no cloud fallback

import { loadEnv } from "@/lib/env";
loadEnv();
import { sql } from "@/lib/db";
import { fetchImageSafely, sniffImageType, isSafeFetchUrl } from "@/lib/safe-fetch";
import { analyzeFrameOllama } from "@/lib/ollama-relay";
import { analyzeFrameAuto } from "@/lib/relay-ai";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  -- " + detail : ""}`);
  ok ? pass++ : fail++;
}

async function main() {
  // Pick a stable real JPEG (TfL S3 snapshots).
  const [cam] = await sql<{ id: string; url: string }[]>`
    select id, coalesce(thumbnail_url, source_url) as url
    from cameras
    where source_id = 'tfl-jamcams' and coalesce(thumbnail_url, source_url) like 'https://%'
    order by random() limit 1
  `;

  // 1a. real image passes the safe fetch
  const img = cam ? await fetchImageSafely(cam.url) : null;
  check("fetchImageSafely accepts a real https image", !!img, cam?.url ?? "no cam");

  // 2. magic-byte sniff
  const mt = img ? sniffImageType(img.body) : null;
  check("sniffImageType returns jpeg/png", mt === "image/jpeg" || mt === "image/png", String(mt));

  // 1b. SSRF: loopback / internal host blocked (both the predicate and the fetch)
  check("isSafeFetchUrl blocks loopback", isSafeFetchUrl("http://127.0.0.1:19997/") === false);
  check("isSafeFetchUrl blocks http scheme", isSafeFetchUrl("http://example.com/x.jpg") === false);
  check("isSafeFetchUrl blocks metadata IP", isSafeFetchUrl("https://169.254.169.254/") === false);
  const ssrf = await fetchImageSafely("https://127.0.0.1:19997/");
  check("fetchImageSafely rejects loopback", ssrf === null);

  // 1c. non-image body blocked (example.com returns text/html)
  const html = await fetchImageSafely("https://example.com/");
  check("fetchImageSafely rejects non-image body", html === null);

  // 3. dispatcher clear error: force Ollama unreachable, no cloud key
  const savedBase = process.env.OLLAMA_BASE_URL;
  process.env.OLLAMA_BASE_URL = "http://127.0.0.1:1"; // dead port
  let dispatcherErr = "";
  try {
    await analyzeFrameAuto({ image: { mediaType: "image/jpeg", data: "" } });
  } catch (e) {
    dispatcherErr = (e as Error).message;
  }
  process.env.OLLAMA_BASE_URL = savedBase;
  check(
    "dispatcher throws clear local-down error (not Anthropic auth)",
    dispatcherErr.includes("Local AI backend unavailable"),
    dispatcherErr.slice(0, 60),
  );

  // 4. real local analyze
  if (img && mt) {
    const t0 = Date.now();
    const { analysis, model } = await analyzeFrameOllama({
      image: { mediaType: mt, data: img.body.toString("base64") },
      question: "How busy is this scene?",
    });
    const good =
      analysis.caption.length > 0 &&
      ["none", "info", "warning", "critical"].includes(analysis.alert_level);
    check(`local analyze returns usable JSON (${model}, ${((Date.now() - t0) / 1000).toFixed(1)}s)`, good);
    console.log("   caption:", analysis.caption);
    console.log("   alert:", analysis.alert_level, "| objects:", JSON.stringify(analysis.objects));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  await sql.end({ timeout: 5 });
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});
