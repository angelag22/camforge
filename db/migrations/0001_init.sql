-- CamForge schema — the "camera" is the host record and the "observation" is the
-- scan-result record, mirroring a Sonar-style ingest -> enrich -> index -> analyze
-- -> relay pipeline.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------------------
-- sources: one row per connector/provider, carrying the license/ToS class that
-- gates what we may do with its feeds (redistribute vs embed-only vs metadata).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sources (
  id            TEXT PRIMARY KEY,               -- e.g. 'caltrans', 'tfl-jamcams'
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL,                  -- government-open-data | livestream-platform | directory | osint
  license_class TEXT NOT NULL,                  -- redistributable | embed-only | display-only | metadata-only
  attribution   TEXT,                           -- required UI attribution string, if any
  homepage      TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- cameras: the canonical catalog. Geo lives in a GEOGRAPHY column with a GiST
-- index for fast bbox / radius / nearest queries.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cameras (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id       TEXT NOT NULL REFERENCES sources(id),
  external_id     TEXT NOT NULL,                -- native id within the source
  name            TEXT NOT NULL,
  description      TEXT,
  -- provenance / trust
  first_seen      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen       TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- publication gate: a feed only goes live in the catalog if it is public-by-design
  publish_signal  TEXT NOT NULL,                -- platform-api | operator-page | gov-open-data | operator-optin
  visibility      TEXT NOT NULL DEFAULT 'public',  -- public | quarantined | hidden | removed
  -- status
  status          TEXT NOT NULL DEFAULT 'unknown', -- online | offline | degraded | unknown
  last_checked_at TIMESTAMPTZ,
  uptime_ratio_7d REAL,
  -- geo
  geog            GEOGRAPHY(Point, 4326),
  country_code    TEXT,
  region          TEXT,
  city            TEXT,
  -- classification
  type            TEXT,                          -- traffic | weather | tourism | marine | aviation | wildlife | public-space
  vendor          TEXT,
  -- stream / media
  protocol        TEXT,                          -- http-snapshot | hls | rtsp-public | mjpeg | embed
  source_url      TEXT,                          -- the public source (snapshot/stream/embed)
  relay_url       TEXT,                          -- our unified-encoding relay URL, once produced
  thumbnail_url   TEXT,
  has_audio       BOOLEAN NOT NULL DEFAULT false, -- audio is stripped at relay time regardless
  -- required attribution + machine-readable license, denormalized from source for the API
  license_class   TEXT NOT NULL,
  attribution     TEXT,
  tags            TEXT[] NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_id, external_id)
);

CREATE INDEX IF NOT EXISTS cameras_geog_gix   ON cameras USING GIST (geog);
CREATE INDEX IF NOT EXISTS cameras_type_idx   ON cameras (type);
CREATE INDEX IF NOT EXISTS cameras_status_idx ON cameras (status);
CREATE INDEX IF NOT EXISTS cameras_admin_idx  ON cameras (country_code, region, city);
CREATE INDEX IF NOT EXISTS cameras_name_trgm  ON cameras USING GIN (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS cameras_vis_idx    ON cameras (visibility);

-- ---------------------------------------------------------------------------
-- observations: AI-relay / analysis findings, time-partitioned in production.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS observations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  camera_id     UUID NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
  event_type    TEXT NOT NULL,                  -- ai-caption | detection | status-change | anomaly
  observed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  caption       TEXT,
  answer        TEXT,                            -- answer to a natural-language question, if asked
  alert_level   TEXT,                            -- none | info | warning | critical
  objects       JSONB NOT NULL DEFAULT '[]',     -- [{label, count}]
  scene         JSONB NOT NULL DEFAULT '{}',     -- {weather, lighting, ...}
  model_id      TEXT,
  geog          GEOGRAPHY(Point, 4326),          -- denormalized for fast geo-event queries
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS observations_cam_idx  ON observations (camera_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS observations_geog_gix ON observations USING GIST (geog);

-- ---------------------------------------------------------------------------
-- exposure_findings: the DEFENSIVE OSINT module. Metadata-only records for
-- exposed cameras discovered on AUTHORIZED scopes, feeding responsible disclosure.
-- We never store third-party video/imagery here — only exposure metadata + hashes.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exposure_findings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope           TEXT NOT NULL,                 -- the authorized scope this was found under
  engine          TEXT NOT NULL,                 -- shodan | censys | zoomeye | manual
  ip              INET,
  port            INTEGER,
  product         TEXT,                          -- Hikvision | Dahua | Axis | ...
  transport       TEXT,                          -- rtsp | http | ...
  country_code    TEXT,
  asn             TEXT,
  geog            GEOGRAPHY(Point, 4326),
  screenshot_hash TEXT,                          -- hash only, never the image
  cve_matches     TEXT[] NOT NULL DEFAULT '{}',
  exposure_score  REAL,
  -- responsible disclosure state machine
  disclosure_state TEXT NOT NULL DEFAULT 'discovered', -- discovered | reported | acknowledged | remediated | disclosed
  owner_contact    TEXT,
  first_seen      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (engine, ip, port)
);

CREATE INDEX IF NOT EXISTS exposure_geog_gix   ON exposure_findings USING GIST (geog);
CREATE INDEX IF NOT EXISTS exposure_state_idx  ON exposure_findings (disclosure_state);

-- ---------------------------------------------------------------------------
-- audit_log: every ingest decision, redaction, takedown, and OSINT query, for
-- the good-faith / compliance trail the legal framework requires.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
  id         BIGSERIAL PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor      TEXT,
  action     TEXT NOT NULL,                      -- ingest.accept | ingest.reject | osint.query | takedown | relay.analyze
  subject    TEXT,
  detail     JSONB NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS audit_at_idx ON audit_log (at DESC);
