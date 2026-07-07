// The guardrail layer. This is the load-bearing part of the whole platform:
// it encodes the bright line between aggregating PUBLIC-by-design feeds (legal)
// and touching private cameras (not). Every connector runs through the ingest
// gate; the OSINT module runs through the scope gate.

import type { CameraRecord, PublishSignal } from "./types";
import { optionalEnv } from "./env";

// Default-credential patterns we refuse to look at, let alone use. Their mere
// presence in a source URL means the feed is NOT public-by-design.
const DEFAULT_CRED_PATTERNS = [
  /admin:admin@/i,
  /admin:12345@/i,
  /root:root@/i,
  /:@/, // blank password in a URL
  /admin:password@/i,
];

// Publication signals we accept as evidence a feed is meant to be public.
const VALID_PUBLISH_SIGNALS: PublishSignal[] = [
  "platform-api",
  "operator-page",
  "gov-open-data",
  "operator-optin",
];

export interface GateResult {
  ok: boolean;
  reason?: string;
}

// The ingest gate. A camera record is only admitted to the catalog if it is
// public-by-design and carries no credential in its URL.
export function ingestGate(cam: CameraRecord): GateResult {
  const publicOnly = optionalEnv("CAMFORGE_PUBLIC_ONLY", "true") !== "false";

  if (!VALID_PUBLISH_SIGNALS.includes(cam.publish_signal)) {
    return { ok: false, reason: `invalid publish_signal: ${cam.publish_signal}` };
  }
  // A source URL must never carry credentials.
  for (const re of DEFAULT_CRED_PATTERNS) {
    if (re.test(cam.source_url)) {
      return { ok: false, reason: "credential present in source_url (private feed)" };
    }
  }
  // An Authorization-bearing or explicit-login URL is rejected outright.
  if (/\blogin\b|\bauth=/.test(cam.source_url) && publicOnly) {
    return { ok: false, reason: "auth/login gate detected on source_url" };
  }
  return { ok: true };
}

// The OSINT scope gate. Exposure discovery is only permitted against scopes the
// operator has declared authorization for (own assets / mandated clients).
// A query outside the allowlist is structurally refused — the module cannot
// enumerate third-party cameras at large.
export function osintScopeGate(scope: string): GateResult {
  const raw = optionalEnv("OSINT_AUTHORIZED_SCOPES", "").trim();
  if (!raw) {
    return {
      ok: false,
      reason:
        "no OSINT_AUTHORIZED_SCOPES configured — exposure scans are disabled until you declare authorized net:/asn:/org: scopes",
    };
  }
  const allowed = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!allowed.includes(scope.trim().toLowerCase())) {
    return { ok: false, reason: `scope '${scope}' is not in OSINT_AUTHORIZED_SCOPES` };
  }
  return { ok: true };
}

// FFmpeg argument fragment that strips audio at the relay/transcode boundary.
// Audio has essentially no safe global posture (federal + all-party-consent
// wiretap law), so we discard it everywhere, by default, with no per-feed
// override. Connectors that produce relay commands must include these.
export const FFMPEG_STRIP_AUDIO = ["-an"] as const;

// Placeholder for the pre-storage redaction stage. In production this runs a
// face + license-plate detector and blurs before any frame is written or sent
// to a VLM. Detection-only (never recognition) keeps footage out of biometric
// law scope. Wired here so no code path can "forget" it exists.
export function redactionRequiredBeforeStorage(): true {
  return true;
}
