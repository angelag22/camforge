import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnv } from "@/lib/env";

loadEnv();
const { sql } = await import("@/lib/db");

const dir = resolve(process.cwd(), "db/migrations");
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

if (!files.length) {
  console.log("No migrations found.");
} else {
  for (const f of files) {
    const text = readFileSync(resolve(dir, f), "utf8");
    process.stdout.write(`Applying ${f} ... `);
    await sql.unsafe(text);
    console.log("ok");
  }
  console.log(`\nApplied ${files.length} migration(s).`);
}

await sql.end();
