// Backend dispatcher for the AI relay. Project rule is Ollama-first: prefer the
// local VLM on the RTX 4070, and fall back to the Claude backend only when Ollama
// is unreachable or errors AND a cloud key is configured.
//
// CAMFORGE_AI_BACKEND: auto (default) | ollama | claude
//   auto   -> local Ollama if up, else Claude (only if ANTHROPIC_API_KEY is set)
//   ollama -> local only (error if Ollama is down)
//   claude -> cloud only (skips the local check)

import { analyzeFrame as analyzeClaude, type FrameAnalysis, type FrameImage } from "./ai-relay";
import { analyzeFrameOllama, ollamaReachable, ollamaBaseUrl } from "./ollama-relay";
import { optionalEnv } from "./env";

const BACKENDS = ["auto", "ollama", "claude"] as const;
// In auto mode WITH a cloud fallback available, cap the local attempt so a hung
// Ollama does not consume the whole request budget before Claude even starts.
const AUTO_LOCAL_TIMEOUT_MS = 60000;

export async function analyzeFrameAuto(args: {
  image: FrameImage;
  question?: string;
}): Promise<{ analysis: FrameAnalysis; model: string }> {
  const raw = optionalEnv("CAMFORGE_AI_BACKEND", "auto").toLowerCase();
  const backend = (BACKENDS as readonly string[]).includes(raw) ? raw : "auto";
  if (backend !== raw) {
    console.warn(
      `[relay-ai] unknown CAMFORGE_AI_BACKEND="${raw}", falling back to "auto". Valid: ${BACKENDS.join(", ")}.`,
    );
  }

  if (backend === "ollama") return analyzeFrameOllama(args);
  if (backend === "claude") return analyzeClaude(args);

  // auto: Ollama-first, Claude fallback -- but only if a cloud key actually exists.
  const hasCloud = !!optionalEnv("ANTHROPIC_API_KEY");
  if (await ollamaReachable()) {
    try {
      return await analyzeFrameOllama(args, hasCloud ? { timeoutMs: AUTO_LOCAL_TIMEOUT_MS } : {});
    } catch (e) {
      // Local failed. Surface the real Ollama error when there is no cloud fallback,
      // rather than a misleading Anthropic-credentials error from analyzeClaude.
      if (!hasCloud) throw e;
    }
  } else if (!hasCloud) {
    throw new Error(
      `Local AI backend unavailable: Ollama not reachable at ${ollamaBaseUrl()} and no ANTHROPIC_API_KEY set. ` +
        `Start Ollama (and \`ollama pull ${optionalEnv("OLLAMA_VISION_MODEL", "qwen2.5vl:3b")}\`), ` +
        `or set CAMFORGE_AI_BACKEND=claude with a key.`,
    );
  }
  return analyzeClaude(args);
}
