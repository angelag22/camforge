import type { CameraRecord, SourceRecord } from "@/lib/types";

// A connector is one pluggable source. discover() returns normalized camera
// records; the ingest pipeline runs each through the policy gate before upsert.
export interface Connector {
  source: SourceRecord;
  discover(): Promise<CameraRecord[]>;
}
