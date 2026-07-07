import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Next.js loads .env for the app automatically. The standalone tsx scripts
// (migrate, ingest) don't, so this loads .env into process.env for any key that
// is missing. Idempotent and safe to import anywhere.
//
// The read is gated only on `loaded` -- NOT on an ambient DATABASE_URL. Gating on
// one var meant that if DATABASE_URL was already exported, the rest of .env (e.g.
// OLLAMA_VISION_MODEL) was silently never loaded. The per-key guard below already
// prevents overwriting any var that is already in the environment.
let loaded = false;
export function loadEnv(): void {
  if (loaded) return;
  loaded = true;
  try {
    const text = readFileSync(resolve(process.cwd(), ".env"), "utf8");
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim();
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {
    // no .env file — rely on the ambient environment
  }
  loaded = true;
}

export function requireEnv(name: string): string {
  loadEnv();
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

export function optionalEnv(name: string, fallback = ""): string {
  loadEnv();
  return process.env[name] ?? fallback;
}
