import { describe, expect, it } from "vitest";
import {
  isLowConfidence,
  isPastLobbyTimeout,
  isPastUnassignedGraceWindow,
  shouldRetryBotJoin,
} from "./scheduling.js";

describe("isPastUnassignedGraceWindow", () => {
  const scheduledStart = new Date("2026-01-01T10:00:00Z");

  it("is false before the grace window elapses", () => {
    const now = new Date("2026-01-01T10:09:00Z");
    expect(
      isPastUnassignedGraceWindow({ assignmentStatus: "unassigned", scheduledStart }, now, 10),
    ).toBe(false);
  });

  it("is true once the grace window elapses", () => {
    const now = new Date("2026-01-01T10:10:00Z");
    expect(
      isPastUnassignedGraceWindow({ assignmentStatus: "unassigned", scheduledStart }, now, 10),
    ).toBe(true);
  });

  it("is false once assigned, regardless of time", () => {
    const now = new Date("2026-01-01T11:00:00Z");
    expect(
      isPastUnassignedGraceWindow({ assignmentStatus: "assigned", scheduledStart }, now, 10),
    ).toBe(false);
  });
});

describe("isPastLobbyTimeout", () => {
  const scheduledStart = new Date("2026-01-01T10:00:00Z");

  it("is false when not in the lobby", () => {
    const now = new Date("2026-01-01T10:30:00Z");
    expect(isPastLobbyTimeout({ botStatus: "recording", scheduledStart }, now, 5)).toBe(false);
  });

  it("is true once the lobby timeout elapses", () => {
    const now = new Date("2026-01-01T10:05:01Z");
    expect(isPastLobbyTimeout({ botStatus: "in_lobby", scheduledStart }, now, 5)).toBe(true);
  });
});

describe("shouldRetryBotJoin", () => {
  it("allows exactly one retry by default", () => {
    expect(shouldRetryBotJoin(1)).toBe(true);
    expect(shouldRetryBotJoin(2)).toBe(false);
  });
});

describe("isLowConfidence", () => {
  it("flags a meeting captured well below the threshold", () => {
    expect(isLowConfidence(10_000, 100_000, 80)).toBe(true);
  });

  it("does not flag a meeting captured above the threshold", () => {
    expect(isLowConfidence(95_000, 100_000, 80)).toBe(false);
  });

  it("never flags a zero-duration meeting", () => {
    expect(isLowConfidence(0, 0, 80)).toBe(false);
  });
});
