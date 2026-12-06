// No job scheduler exists (AGENTS.md / Implementation Plan). These are
// plain, pure functions: given "now" and a Meeting's current state, they
// decide whether a time-based transition should fire. A future cron/worker
// calls them; this feature does not build that caller.

import type { Meeting } from "./types.js";

/** Edge case 3 / Implementation step 4: an unassigned Meeting past its grace window. */
export function isPastUnassignedGraceWindow(
  meeting: Pick<Meeting, "assignmentStatus" | "scheduledStart">,
  now: Date,
  graceMinutes: number,
): boolean {
  if (meeting.assignmentStatus !== "unassigned") return false;
  const deadline = new Date(meeting.scheduledStart.getTime() + graceMinutes * 60_000);
  return now >= deadline;
}

/** Edge cases 2/3 / Implementation step 7: a bot stuck in the lobby, never admitted. */
export function isPastLobbyTimeout(
  meeting: Pick<Meeting, "botStatus" | "scheduledStart">,
  now: Date,
  lobbyTimeoutMinutes: number,
): boolean {
  if (meeting.botStatus !== "in_lobby") return false;
  const deadline = new Date(meeting.scheduledStart.getTime() + lobbyTimeoutMinutes * 60_000);
  return now >= deadline;
}

/** Implementation step 7: retry once with backoff, then surface the failure — never retry silently forever. */
export function shouldRetryBotJoin(attemptNumber: number, maxAttempts = 2): boolean {
  return attemptNumber < maxAttempts;
}

/** Edge case 6 / Implementation step 9: captured less than `thresholdPercent` of the actual meeting duration. */
export function isLowConfidence(
  capturedDurationMs: number,
  actualDurationMs: number,
  thresholdPercent: number,
): boolean {
  if (actualDurationMs <= 0) return false;
  const coverage = (capturedDurationMs / actualDurationMs) * 100;
  return coverage < thresholdPercent;
}
