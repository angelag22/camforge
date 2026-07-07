// The "IA relai" — the differentiating layer. Given a single public frame
// (base64 JPEG/PNG bytes), Claude vision returns a structured analysis: caption,
// alert level, object counts, scene, and an optional answer to a question.
//
// Implemented with tool-based structured output over plain messages.create so it
// works across SDK versions (no dependency on messages.parse / output_config).
//
// Privacy: in production a face + license-plate redaction pass runs BEFORE the
// frame reaches this module (see policy.redactionRequiredBeforeStorage). We do
// detection, not recognition, and never persist raw third-party imagery.

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { optionalEnv } from "./env";

export const AnalysisSchema = z.object({
  caption: z.string(),
  alert_level: z.enum(["none", "info", "warning", "critical"]),
  objects: z.array(z.object({ label: z.string(), count: z.number().int() })),
  scene: z.object({
    weather: z.string(),
    lighting: z.enum(["day", "night", "dusk", "unknown"]),
  }),
  answer: z.string().nullable(),
});
export type FrameAnalysis = z.infer<typeof AnalysisSchema>;

export interface FrameImage {
  mediaType: "image/jpeg" | "image/png";
  data: string; // base64
}

// JSON schema for the reporting tool (structured-output shaped).
const TOOL_SCHEMA = {
  type: "object" as const,
  additionalProperties: false,
  properties: {
    caption: { type: "string", description: "One sentence describing the scene." },
    alert_level: { type: "string", enum: ["none", "info", "warning", "critical"] },
    objects: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { label: { type: "string" }, count: { type: "integer" } },
        required: ["label", "count"],
      },
    },
    scene: {
      type: "object",
      additionalProperties: false,
      properties: {
        weather: { type: "string" },
        lighting: { type: "string", enum: ["day", "night", "dusk", "unknown"] },
      },
      required: ["weather", "lighting"],
    },
    answer: { type: ["string", "null"] },
  },
  required: ["caption", "alert_level", "objects", "scene", "answer"],
};

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) client = new Anthropic();
  return client;
}

export async function analyzeFrame({
  image,
  question,
}: {
  image: FrameImage;
  question?: string;
}): Promise<{ analysis: FrameAnalysis; model: string }> {
  const model = optionalEnv("CAMFORGE_AI_MODEL", "claude-opus-4-8");

  const system =
    "You are CamForge's frame-analysis relay. You are given a single still frame " +
    "from a PUBLIC camera (traffic, weather, tourism, or public-space webcam). " +
    "Describe the scene factually and count salient object classes. Do NOT attempt " +
    "to identify specific individuals or read license plates for identification — " +
    "this is scene understanding, not surveillance of people. Always call the " +
    "report_scene tool with your analysis.";

  const response = await getClient().messages.create({
    model,
    max_tokens: 1024,
    system,
    tools: [
      {
        name: "report_scene",
        description: "Report the structured analysis of the camera frame.",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        input_schema: TOOL_SCHEMA as any,
      },
    ],
    tool_choice: { type: "tool", name: "report_scene" },
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: image.mediaType, data: image.data },
          },
          {
            type: "text",
            text: question
              ? `Analyze this frame. Operator question: ${question}`
              : "Analyze this frame.",
          },
        ],
      },
    ],
  });

  if (response.stop_reason === "refusal") {
    throw new Error("AI relay declined to analyze this frame.");
  }
  const toolUse = response.content.find((b) => b.type === "tool_use");
  if (!toolUse || toolUse.type !== "tool_use") {
    throw new Error("AI relay returned no structured output.");
  }
  const analysis = AnalysisSchema.parse(toolUse.input);
  return { analysis, model };
}
