import { config } from "../config.js";
import {
  LlmExtractionApiError,
  LlmExtractionParseError,
  parseExtractionResult,
  type ExtractionResult,
  type LlmAdapter,
  type LlmSegmentInput,
} from "./llm-adapter.js";

const MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const REQUEST_TIMEOUT_MS = 30_000;
// A reasonable current default, not a guarantee C6 is pinned to forever —
// per the spec's own Risks note, prompt-tuning is provider-specific and
// will need re-validation on any model/provider switch regardless.
const DEFAULT_MODEL = "claude-sonnet-4-5";

interface AnthropicMessagesResponse {
  content?: Array<{ type: string; text?: string }>;
}

const SYSTEM_PROMPT = [
  "You extract structured items from a meeting transcript segment list.",
  "Respond with ONLY a single JSON object matching this shape, no prose, no markdown fences:",
  '{ "items": [ { "kind": "decision" | "action_item" | "client_question" | "risk",',
  '"summary_text": string, "evidence_segment_ids": string[] (segment ids this item is drawn from, min 1),',
  '"confidence": number | null, "is_client_facing": boolean | null (action_item only),',
  '"severity": "low" | "medium" | "high" | null (risk only) } ] }',
  "Every item MUST cite at least one real segment id from the input. If nothing extractable is present, return { \"items\": [] }.",
].join(" ");

/**
 * Real LlmAdapter against Anthropic's Messages API. Requires
 * `ANTHROPIC_API_KEY` (and optionally `LLM_PROVIDER`) to be configured;
 * untestable here without live credentials — covered by `FakeLlmAdapter` in
 * tests instead, same pattern as `GoogleCalendarAdapter`.
 */
export class AnthropicLlmAdapter implements LlmAdapter {
  readonly providerName = config.llm.provider ?? "anthropic";
  readonly modelName = DEFAULT_MODEL;

  async extract(segments: LlmSegmentInput[]): Promise<ExtractionResult> {
    const apiKey = config.llm.anthropicApiKey;
    if (!apiKey) {
      throw new LlmExtractionApiError("ANTHROPIC_API_KEY is not configured");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(MESSAGES_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
        },
        // Segment text is passed as JSON-encoded DATA inside the user turn,
        // never string-interpolated into the instruction text itself —
        // CODE_REVIEW.md security priority 2 (untrusted transcript content
        // must never be able to steer the model's own instructions).
        body: JSON.stringify({
          model: this.modelName,
          max_tokens: 4096,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: JSON.stringify({ segments }) }],
        }),
        signal: controller.signal,
      });
    } catch (err) {
      throw new LlmExtractionApiError(err instanceof Error ? err.message : "LLM API request failed");
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      throw new LlmExtractionApiError(`Anthropic API error: ${response.status}`);
    }

    let body: AnthropicMessagesResponse;
    try {
      body = (await response.json()) as AnthropicMessagesResponse;
    } catch {
      throw new LlmExtractionParseError("Anthropic response was not valid JSON");
    }

    const text = body.content?.find((block) => block.type === "text")?.text;
    if (!text) throw new LlmExtractionParseError("Anthropic response had no text content");

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new LlmExtractionParseError("Anthropic response text was not valid JSON");
    }

    return parseExtractionResult(parsedJson);
  }
}
