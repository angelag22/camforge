-- Direct-playable video URL (MP4 loop or HLS that plays without our relay),
-- e.g. TfL JamCam 5-second MP4 clips. Distinct from stream_url (which needs the
-- MediaMTX relay/transcode).
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS video_url TEXT;
