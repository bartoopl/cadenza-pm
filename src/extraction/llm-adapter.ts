// Sanctioned extension point (App Spec §0 C6). Provider-agnostic
// (Anthropic/OpenAI/local) — swapping providers must not touch
// ExtractionService; nothing provider-specific may cross this interface.
// See .ai/specs/2026-12-06-cadenza-extraction-approval-queue.md (API
// Contracts: "LlmAdapter.extract(segments) -> ExtractionResult").

import type { ExtractedItemKind } from "./types.js";

export interface LlmSegmentInput {
  id: string;
  speakerLabel: string | null;
  startOffsetMs: number;
  endOffsetMs: number;
  text: string;
}

export interface LlmExtractedItemCandidate {
  kind: ExtractedItemKind;
  summaryText: string;
  /** Min 1 is NOT enforced here — ExtractionService discards empty-evidence candidates (X4). */
  evidenceSegmentIds: string[];
  confidence: number | null;
  /** `kind = action_item` only; always null for other kinds. */
  isClientFacing: boolean | null;
  /** `kind = risk` only; always null for other kinds. */
  severity: "low" | "medium" | "high" | null;
}

export interface ExtractionResult {
  items: LlmExtractedItemCandidate[];
}

/**
 * The LLM call succeeded but its response didn't parse against the
 * `ExtractionResult` contract (malformed JSON, wrong types, missing
 * required keys) — edge case 12. Distinct from `LlmExtractionApiError` so
 * `ExtractionService` can tell "the provider errored" apart from "the
 * provider answered, but not usefully," though both feed the same
 * one-retry-then-failed path.
 */
export class LlmExtractionParseError extends Error {
  constructor(message = "LLM response failed to parse against the ExtractionResult contract") {
    super(message);
    this.name = "LlmExtractionParseError";
  }
}

/** The LLM API call itself failed (network error, timeout, non-2xx response) — edge case 1. */
export class LlmExtractionApiError extends Error {
  constructor(message = "LLM API call failed") {
    super(message);
    this.name = "LlmExtractionApiError";
  }
}

export interface LlmAdapter {
  readonly providerName: string;
  readonly modelName: string;

  /**
   * Throws `LlmExtractionApiError` on a network/API failure or timeout, or
   * `LlmExtractionParseError` on a response that doesn't parse against the
   * contract. Never returns a malformed shape and never silently treats a
   * parse failure as "zero items" (edge case 12).
   */
  extract(segments: LlmSegmentInput[]): Promise<ExtractionResult>;
}

const VALID_KINDS: ReadonlySet<string> = new Set([
  "decision",
  "action_item",
  "client_question",
  "risk",
]);
const VALID_SEVERITIES: ReadonlySet<string> = new Set(["low", "medium", "high"]);

/**
 * Validates a raw parsed-JSON value against the `ExtractionResult` wire
 * contract (API Contracts section — snake_case keys, as an LLM provider
 * actually returns them). Shared by `AnthropicLlmAdapter` (validates the
 * real provider's response) and `FakeLlmAdapter` (lets tests simulate an
 * arbitrary malformed response through the same code path a real adapter
 * would use) so "malformed" means the same thing in both.
 */
export function parseExtractionResult(raw: unknown): ExtractionResult {
  if (typeof raw !== "object" || raw === null) throw new LlmExtractionParseError();
  const envelope = raw as Record<string, unknown>;
  if (!Array.isArray(envelope["items"])) throw new LlmExtractionParseError();

  return { items: envelope["items"].map((rawItem) => parseItem(rawItem)) };
}

function parseItem(rawItem: unknown): LlmExtractedItemCandidate {
  if (typeof rawItem !== "object" || rawItem === null) throw new LlmExtractionParseError();
  const item = rawItem as Record<string, unknown>;

  const kind = item["kind"];
  if (typeof kind !== "string" || !VALID_KINDS.has(kind)) throw new LlmExtractionParseError();

  const summaryText = item["summary_text"];
  if (typeof summaryText !== "string" || summaryText.length === 0) {
    throw new LlmExtractionParseError();
  }

  const evidenceSegmentIds = item["evidence_segment_ids"];
  if (!Array.isArray(evidenceSegmentIds) || !evidenceSegmentIds.every((id) => typeof id === "string")) {
    throw new LlmExtractionParseError();
  }

  const confidence = parseNullableConfidence(item["confidence"]);
  const isClientFacing = parseNullableBoolean(item["is_client_facing"]);
  const severity = parseNullableSeverity(item["severity"]);

  return {
    kind: kind as ExtractedItemKind,
    summaryText,
    evidenceSegmentIds: evidenceSegmentIds as string[],
    confidence,
    isClientFacing,
    severity,
  };
}

/**
 * `confidence: number | null, // 0-1, optional` (API Contracts). Range-
 * checked here, not just type-checked — `extracted_item.confidence` has a
 * DB CHECK enforcing the same 0-1 bound, so an out-of-range value should
 * fail as a parse error (same contract-violation bucket as a wrong type),
 * not surface later as an unrelated-looking CHECK violation deep inside
 * ExtractionService's persistence transaction.
 */
function parseNullableConfidence(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || value < 0 || value > 1) throw new LlmExtractionParseError();
  return value;
}

function parseNullableBoolean(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "boolean") throw new LlmExtractionParseError();
  return value;
}

function parseNullableSeverity(value: unknown): "low" | "medium" | "high" | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !VALID_SEVERITIES.has(value)) throw new LlmExtractionParseError();
  return value as "low" | "medium" | "high";
}
