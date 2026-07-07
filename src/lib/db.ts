import postgres from "postgres";
import { requireEnv } from "./env";

// Single shared connection pool. postgres.js is lazy — no connection is opened
// until the first query.
declare global {
  // eslint-disable-next-line no-var
  var __camforgeSql: ReturnType<typeof postgres> | undefined;
}

export const sql =
  global.__camforgeSql ??
  postgres(requireEnv("DATABASE_URL"), {
    max: 10,
    idle_timeout: 20,
    // GEOGRAPHY comes back as GeoJSON text via ST_AsGeoJSON in our queries.
  });

if (process.env.NODE_ENV !== "production") {
  global.__camforgeSql = sql;
}
