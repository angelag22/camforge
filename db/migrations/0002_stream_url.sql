-- Store the source stream (HLS/RTSP) alongside the snapshot, so stream-capable
-- cameras can be relayed through MediaMTX (Phase 4) with unified encoding.
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS stream_url TEXT;
CREATE INDEX IF NOT EXISTS cameras_has_stream_idx ON cameras ((stream_url IS NOT NULL));
