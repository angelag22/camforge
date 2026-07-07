import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { type FrameImage } from "@/lib/ai-relay";
import { analyzeFrameAuto } from "@/lib/relay-ai";
import { grabFrame, looksLikeStream } from "@/lib/media";
import { isUuid } from "@/lib/validate";
import { fetchImageSafely, sniffImageType } from "@/lib/safe-fetch";
import { optionalEnv } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Local VLM cold start (loading the model into VRAM) can take a while on the
// first request; give the relay room before Next aborts it.
export const maxDuration = 120;

// The snapshot URL is feed-supplied and untrusted -> go through the shared SSRF/
// size guard, then trust the magic bytes (not the Content-Type) for the media
// type. JPEG/PNG only, since that is the frame contract downstream.
async function fetchSnapshot(url: string): Promise<FrameImage> {
  const img = await fetchImageSafely(url, { maxBytes: 10 * 1024 * 1024 });
  if (!img) throw new Error("snapshot rejected (unsafe URL, non-image, empty, or too large)");
  const mediaType = sniffImageType(img.body);
  if (!mediaType) throw new Error("unsupported image format (need JPEG or PNG)");
  return { mediaType, data: img.body.toString("base64") };
}

// POST /api/relay/:id  { question?: string }
// Runs the AI relay over the camera's current public frame and stores an
// observation. Snapshots are fetched server-side; HLS/RTSP streams are
// frame-grabbed via ffmpeg (audio stripped). Embed-only feeds are out of scope.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "camera not found" }, { status: 404 });
  let question: string | undefined;
  try {
    const body = (await req.json()) as { question?: string };
    question = body?.question?.trim() || undefined;
  } catch {
    // no body
  }

  const rows = await sql`
    select id, name, protocol, source_url, thumbnail_url
    from cameras where id = ${id} and visibility = 'public' limit 1
  `;
  if (!rows.length) {
    return NextResponse.json({ error: "camera not found" }, { status: 404 });
  }
  const cam = rows[0];

  let image: FrameImage;
  let mode: string;
  try {
    if (cam.protocol === "embed") {
      return NextResponse.json(
        {
          error:
            "embed-only feed — frame-grab needs a downloader (yt-dlp); analysis is disabled",
          protocol: cam.protocol,
        },
        { status: 400 },
      );
    } else if (cam.protocol === "http-snapshot" && (cam.thumbnail_url || cam.source_url)) {
      image = await fetchSnapshot((cam.thumbnail_url ?? cam.source_url) as string);
      mode = "snapshot";
    } else if (cam.source_url && looksLikeStream(cam.source_url, cam.protocol)) {
      const grabbed = await grabFrame(cam.source_url);
      image = { mediaType: grabbed.mediaType, data: grabbed.base64 };
      mode = "frame-grab";
    } else {
      return NextResponse.json(
        { error: "no analyzable frame source", protocol: cam.protocol },
        { status: 400 },
      );
    }
  } catch (err) {
    return NextResponse.json(
      { error: "could not obtain a frame", detail: (err as Error).message },
      { status: 502 },
    );
  }

  try {
    const { analysis, model } = await analyzeFrameAuto({ image, question });

    const [obs] = await sql`
      insert into observations
        (camera_id, event_type, caption, answer, alert_level, objects, scene, model_id, geog)
      values
        (${id}, 'ai-caption', ${analysis.caption}, ${analysis.answer ?? null},
         ${analysis.alert_level}, ${sql.json(analysis.objects)}, ${sql.json(analysis.scene)},
         ${model}, (select geog from cameras where id = ${id}))
      returning id, observed_at
    `;
    await sql`
      insert into audit_log (action, subject, detail)
      values ('relay.analyze', ${id}, ${sql.json({ model, mode, alert_level: analysis.alert_level })})
    `;
    return NextResponse.json({ observation_id: obs.id, observed_at: obs.observed_at, model, mode, analysis });
  } catch (err) {
    return NextResponse.json(
      {
        error: "AI relay failed",
        detail: (err as Error).message,
        hint: `Local backend (default): start Ollama and \`ollama pull ${optionalEnv("OLLAMA_VISION_MODEL", "qwen2.5vl:3b")}\`. Cloud backend: set ANTHROPIC_API_KEY and CAMFORGE_AI_BACKEND=claude.`,
      },
      { status: 502 },
    );
  }
}
