import {
  parseExtractionResult,
  type ExtractionResult,
  type LlmAdapter,
  type LlmExtractedItemCandidate,
  type LlmSegmentInput,
} from "./llm-adapter.js";

type QueuedResponse =
  | { kind: "result"; result: ExtractionResult }
  | { kind: "raw"; raw: unknown }
  | { kind: "error"; error: Error };

/**
 * Programmable in-memory LlmAdapter for tests, same fake+real pattern as
 * `FakeCalendarAdapter`. Three ways to program a response:
 *
 * - `programResponse(items)` — a well-typed, trusted result (happy path).
 * - `programRawResponse(raw)` — an arbitrary parsed-JSON-shaped value, run
 *   through the same `parseExtractionResult` validator `AnthropicLlmAdapter`
 *   uses, so a test can simulate a malformed real-world response without
 *   duplicating what "malformed" means.
 * - `programError(error)` — simulates an API/network failure
 *   (`LlmExtractionApiError`) or a pre-validated parse failure.
 *
 * With nothing programmed, `extract` returns `{ items: [] }` — matching a
 * transcript with no extractable content (completed run, zero items), the
 * same default-empty convention `FakeCalendarAdapter` uses.
 */
export class FakeLlmAdapter implements LlmAdapter {
  readonly providerName = "fake";
  readonly modelName = "fake-v1";

  private readonly queue: QueuedResponse[] = [];

  programResponse(items: LlmExtractedItemCandidate[]): void {
    this.queue.push({ kind: "result", result: { items } });
  }

  programRawResponse(raw: unknown): void {
    this.queue.push({ kind: "raw", raw });
  }

  programError(error: Error): void {
    this.queue.push({ kind: "error", error });
  }

  async extract(segments: LlmSegmentInput[]): Promise<ExtractionResult> {
    void segments; // the fake ignores the request shape entirely; responses are pre-programmed
    const next = this.queue.shift();
    if (!next) return { items: [] };
    if (next.kind === "error") throw next.error;
    if (next.kind === "raw") return parseExtractionResult(next.raw);
    return next.result;
  }
}
