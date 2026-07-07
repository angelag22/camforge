# CLAUDE.md -- CamForge

> Operating guide for AI agents working in this repo. Read before touching code.
> Style rule: never use em dashes in any output; use `--` instead.

## 1. Project Identity

**Name:** CamForge -- a global public-camera intelligence platform.
**Role:** Aggregate public-by-design camera feeds worldwide, relay them live through our own media server, analyze frames with an AI relay, and run defensive OSINT exposure monitoring on authorized assets.

**Detected stack (exact):**
- Node.js 22.x, TypeScript 5.9, `"type": "module"` (ESM everywhere)
- Next.js ^15.5.4 (App Router, React 19.1) -- serves both the API (route handlers) and the UI
- PostgreSQL 16 + PostGIS 3.4-ffmpeg (Docker) -- geospatial catalog
- postgres.js ^3.4.7 (`src/lib/db.ts`) -- raw SQL, parameterized tagged templates, single shared pool
- MediaMTX `latest-ffmpeg` (Docker) -- media relay/transcode (RTSP/HLS/WebRTC)
- ffmpeg 7.1.1 (host binary) -- single-frame grab for the AI relay; MediaMTX runs its own ffmpeg for restream
- @anthropic-ai/sdk ^0.70 -- Claude vision AI relay (tool-based structured output; this SDK predates `messages.parse`)
- maplibre-gl ^5.9 (map), hls.js ^1.6 (playback), zod ^4 (validation), fast-xml-parser ^5.2 (DATEX)
- tsx ^4.20 -- runs the `scripts/*.ts` (migrate, ingest, relay-sync)

**Architecture (pipeline: ingest -> enrich -> index -> analyze -> relay):**
```
connectors/*  --ingest gate (policy.ts)-->  cameras (PostGIS)  -->  /api/cameras/search  -->  MapLibre UI + /multiview
   (public sources)                              |                                                    |
osint/scan (authorized scope) --> exposure_findings          AI relay (Claude vision) --> observations   LiveVideo (HLS/WebRTC)
                                                             MediaMTX relay (ffmpeg, audio stripped)
```

**Services & ports (all bound to 127.0.0.1 only):**
- App: `localhost:3939` (Next dev/prod)
- PostGIS: `127.0.0.1:5443` (Docker container `camforge-db`)
- MediaMTX: RTSP `18554`, HLS `18888`, WebRTC/WHEP `18889`, control API `19997` (container `camforge-mediamtx`, profile `media`)

**External dependencies:** Windy Webcams API, YouTube Data API, TfL Unified API, Caltrans CWWP2 (keyless), WSDOT, US 511 endpoints, Norway Vegvesen DATEX, Shodan, OpenStreetMap Nominatim (geocode), CartoDB (map tiles), Anthropic API.

**Critical files -- never touch without a written plan:**
- `src/lib/policy.ts` -- the guardrail layer (the legal bright line: public-by-design gate, OSINT scope gate, audio kill-switch). Changing it changes what is legal.
- `db/migrations/*.sql` -- schema. Additive only; never edit an applied migration, add a new one.
- `docker-compose.yml` + `mediamtx.yml` -- relay infra and its security posture (MediaMTX API is unauthenticated; only localhost binding protects it).
- `src/lib/db.ts` -- the shared connection pool.

## 2. Workflow Orchestration
- Enter **plan mode** for ANY non-trivial task (3+ steps, schema changes, new connectors, media-pipeline or guardrail edits). Write the plan before code.
- If something goes sideways, **STOP and re-plan immediately** -- do not keep pushing a failing approach.
- Write detailed specs upfront before touching code.
- Use **subagents for research, exploration, and parallel analysis -- one task per subagent** (e.g. one reviewer per audit dimension). This repo was audited with a fan-out/adversarial-verify workflow; reuse that pattern.
- After any correction from the user, append the pattern to `tasks/lessons.md`.

## 3. Verification Before Done
- Never mark a task complete without proving it works. Minimum bar: `npm run typecheck` clean, plus exercise the actual path.
- Ask: "Would a senior engineer approve this?"
- Prove it: `curl` the affected endpoint, check the dev-server log, query the DB, or (for media) fetch the relay HLS and confirm playback + `0` audio tracks.
- When a change alters behavior, diff before/after (e.g. camera counts via `/api/stats`, search totals for a known bbox).

## 4. Autonomous Bug Fixing
- Given a bug report or a console/network log: fix it. Point at the logs/errors, find the root cause, resolve it, verify. Zero context-switching for the user.
- Console noise is not always a bug (e.g. browser-extension errors, MapLibre tile `AbortError` from re-renders) -- triage first, fix what is real.

## 5. Task Management
1. **Plan first:** write the plan to `tasks/todo.md` as checkable items.
2. **Verify plan:** check in before implementing anything non-trivial.
3. **Track progress:** tick items as you complete them.
4. **Explain changes:** give a high-level summary at each step.
5. **Document results:** add a Review section to `tasks/todo.md` when done.
6. **Capture lessons:** update `tasks/lessons.md` after any correction.

## 6. Project-Specific Rules

**Naming conventions:**
- Files: kebab-case (`ai-relay.ts`, `relay-stream/[id]/route.ts`).
- TS: camelCase functions/vars, PascalCase types/components.
- DB columns: snake_case. IDs are UUID (`cameras.id`, `exposure_findings.id`).
- Connectors: one file per source exporting a `Connector` (`{ source, discover() }`), registered in `src/connectors/registry.ts`.
- Path alias `@/*` -> `src/*` (works in Next and in tsx scripts).

**Architectural patterns:**
- **Connector plugin registry** -- add a source in `src/connectors/`, register it; it must be public-by-design or the ingest gate rejects it.
- **Ingest gate** (`policy.ts`) -- every camera passes `ingestGate()`; OSINT passes `osintScopeGate()`. Guardrails are enforced in code, not docs.
- **Route handlers = the API** (Next 15: `params` is a Promise, `await` it). Consistent JSON error shape `{ error, ... }` with proper status codes.
- **Raw SQL via postgres.js tagged templates** -- always parameterized (safe from injection). PostGIS `GEOGRAPHY` + GiST for geo queries.
- **AI relay = tool-based structured output** (this SDK version lacks `messages.parse`). Redaction-before-storage is mandatory by design.
- **Media relay** -- MediaMTX on-demand paths (pre-registered via `relay:sync`), copy-mode remux + `-an` audio strip; `<LiveVideo>` plays HLS (reliable) with WebRTC/WHEP as an opt-in low-latency tier.

**Known-fragile / visible tech debt (from the audit -- see `tasks/todo.md`):**
- `scripts/ingest.ts`: one out-of-range/swapped coordinate throws on the `::geography` cast and aborts the whole connector batch (needs per-row try/catch + range validation).
- `scripts/ingest.ts`: `status` is hardcoded `'online'` and `last_checked_at=now()` every ingest -- liveness is fake; `uptime_ratio_7d` never populated; no offline-reconciliation sweep.
- `src/connectors/five11.ts`: numeric JSON ids rejected by `firstStr` -> external_id collision -> cameras overwrite. Coerce with `String()`.
- `src/connectors/caltrans.ts`: `external_id` embeds rounded lat/lon -> a coordinate nudge spawns a duplicate row. Key on `d{district}:{index}` only.
- `src/connectors/windy.ts`: Windy preview URLs expire (~10 min) -> stored `source_url`/`thumbnail_url` go dead between ingests.
- `[id]` routes: raw path segment cast to UUID with no validation -> a bad id 500s instead of 404. Validate/guard.
- `src/app/api/osint/findings/route.ts`: `limit` has no NaN/lower-bound guard.
- `src/app/api/cameras/search/route.ts`: `region`/`city` use `ILIKE` with the raw value -> user `%`/`_` wildcards bypass the filter. Use `lower()=lower()`.
- `MediaMTX` control API is unauthenticated -- only the 127.0.0.1 port binding protects it. Production needs real API auth + a non-permissive `authInternalUsers`.

**Dev / build / data commands:**
```bash
npm run db:up                 # start PostGIS (+ MediaMTX with --profile media)
docker compose --profile media up -d   # start the media relay server
npm run db:migrate            # apply db/migrations/*.sql in order
npm run ingest [connectorId]  # pull cameras through the ingest gate
npm run relay:sync            # pre-register every stream cam as an on-demand relay path (after ingest / MediaMTX restart)
npm run dev                   # http://localhost:3939
npm run typecheck             # tsc --noEmit -- the minimum gate before "done"
npm run build                 # production build
```

**Critical env vars (see `.env.example`):**
- `DATABASE_URL` (required) -- PostGIS DSN.
- `ANTHROPIC_API_KEY` + `CAMFORGE_AI_MODEL` -- AI relay (defaults to `claude-opus-4-8`). See the Ollama-first rule below.
- `OSINT_AUTHORIZED_SCOPES` -- REQUIRED before any OSINT scan runs (net:/asn:/org:). `SHODAN_API_KEY` for the engine.
- Source keys: `WINDY_WEBCAMS_API_KEY`, `YOUTUBE_API_KEY`, `TFL_APP_KEY`, `WSDOT_ACCESS_CODE`, `FIVE11` (JSON), `VEGVESEN_DATEX_USER`/`PASS`.
- Tuning: `CALTRANS_DISTRICTS`, `WINDY_MAX`, `WINDY_PER_REGION`, `MEDIAMTX_API_URL`/`MEDIAMTX_HLS_URL`/`MEDIAMTX_WEBRTC_URL`.
- `.env` is gitignored and holds real secrets. Never commit it, never echo secret values.

## 7. Core Principles (global)
- **Simplicity first:** make every change as simple as possible; minimal code impact.
- **No laziness:** find root causes; no temporary patches; senior-developer standards.
- **Minimal impact:** touch only what is necessary; do not introduce regressions.
- **Never use em dashes** in any output. Use `--`.
- **Ollama-first for local LLM calls:** an RTX 4070 is available. Any local inference (including a self-hosted VLM lane for the AI relay, per the design's no-egress tier) should prefer Ollama before reaching for a cloud model. The current AI relay uses Claude vision; a local Ollama VLM backend behind the same interface is the preferred default for local/offline analysis.
