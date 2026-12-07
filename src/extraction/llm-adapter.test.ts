import { describe, expect, it } from "vitest";
import { FakeLlmAdapter } from "./llm-adapter.fake.js";
import { LlmExtractionApiError, LlmExtractionParseError, parseExtractionResult } from "./llm-adapter.js";

describe("parseExtractionResult", () => {
  it("parses a well-formed envelope", () => {
    const result = parseExtractionResult({
      items: [
        {
          kind: "risk",
          summary_text: "Vendor may slip",
          evidence_segment_ids: ["seg-1"],
          confidence: 0.7,
          severity: "high",
        },
      ],
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      kind: "risk",
      summaryText: "Vendor may slip",
      evidenceSegmentIds: ["seg-1"],
      confidence: 0.7,
      severity: "high",
      isClientFacing: null,
    });
  });

  it("allows an empty evidence array to parse (filtering is ExtractionService's job, not the parser's)", () => {
    const result = parseExtractionResult({
      items: [{ kind: "decision", summary_text: "x", evidence_segment_ids: [] }],
    });
    expect(result.items[0]?.evidenceSegmentIds).toEqual([]);
  });

  it("throws LlmExtractionParseError when the top-level envelope has no items array", () => {
    expect(() => parseExtractionResult({ not_items: [] })).toThrow(LlmExtractionParseError);
  });

  it("throws LlmExtractionParseError on an invalid kind", () => {
    expect(() =>
      parseExtractionResult({ items: [{ kind: "nonsense", summary_text: "x", evidence_segment_ids: ["a"] }] }),
    ).toThrow(LlmExtractionParseError);
  });

  it("throws LlmExtractionParseError when evidence_segment_ids is missing or wrong-typed", () => {
    expect(() =>
      parseExtractionResult({ items: [{ kind: "decision", summary_text: "x" }] }),
    ).toThrow(LlmExtractionParseError);
    expect(() =>
      parseExtractionResult({ items: [{ kind: "decision", summary_text: "x", evidence_segment_ids: "a" }] }),
    ).toThrow(LlmExtractionParseError);
  });
});

describe("FakeLlmAdapter", () => {
  it("returns an empty result when nothing is programmed", async () => {
    const adapter = new FakeLlmAdapter();
    await expect(adapter.extract([])).resolves.toEqual({ items: [] });
  });

  it("throws a programmed error (e.g. simulating an API/timeout failure)", async () => {
    const adapter = new FakeLlmAdapter();
    adapter.programError(new LlmExtractionApiError("simulated timeout"));
    await expect(adapter.extract([])).rejects.toThrow(LlmExtractionApiError);
  });

  it("validates a programmed raw response the same way a real adapter's parsed JSON would be", async () => {
    const adapter = new FakeLlmAdapter();
    adapter.programRawResponse({ garbage: true });
    await expect(adapter.extract([])).rejects.toThrow(LlmExtractionParseError);
  });
});
