-- Per-ingest status observations. Each ingest run records one sample per camera
-- (online/offline), from which uptime_ratio_7d is computed. Kept ~8 days.
CREATE TABLE IF NOT EXISTS status_samples (
  camera_id UUID NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
  at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  online    BOOLEAN NOT NULL
);
CREATE INDEX IF NOT EXISTS status_samples_cam_at ON status_samples (camera_id, at DESC);
CREATE INDEX IF NOT EXISTS status_samples_at ON status_samples (at);
