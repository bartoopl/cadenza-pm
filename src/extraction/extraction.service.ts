import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { withTransaction, type PoolLike, type Queryable } from "../db.js";
import type { CalendarAdapter } from "../meetings/calendar-adapter.js";
import { MeetingNotFoundError } from "../meetings/meeting.service.js";
import { mapMeetingRow, mapSegmentRow, mapTranscriptRow, type Meeting, type Segment } from "../meetings/types.js";
import type { LlmAdapter, LlmExtractedItemCandidate, LlmSegmentInput } from "./llm-adapter.js";
import { SpeakerResolutionService } from "./speaker-resolution.service.js";
import { mapExtractionRunRow, type ExtractionRun, type SpeakerMapping } from "./types.js";

/**
 * Scope-bridging gap (flagged in the PR description, same spirit as this
 * repo's other "table/row doesn't exist yet" notes): no Workspace row is
 * ever seeded yet — Seed & Demo Data owns creating the first one. Treated
 * exactly like an LLM API failure: feeds the same one-retry-then-`failed`
 * path, never an unhandled crash.
 */
export class WorkspaceNotConfiguredError extends Error {
  constructor() {
    super("No Workspace row exists yet (Seed & Demo Data owns seeding it)");
    this.name = "WorkspaceNotConfiguredError";
  }
}

export class MeetingProjectRequiredError extends Error {
  constructor(meetingId: string) {
    super(`Meeting ${meetingId} has no assigned Project; extraction needs one to denormalize onto ExtractedItem`);
    this.name = "MeetingProjectRequiredError";
  }
}

export class TranscriptNotReadyError extends Error {
  constructor(meetingId: string) {
    super(`No ready Transcript found for meeting: ${meetingId}`);
    this.name = "TranscriptNotReadyError";
  }
}

/** One automatic retry on LLM/API failure or an unparseable response (edge cases 1 & 12). */
const MAX_ATTEMPTS = 2;

interface AttemptResult {
  workspaceId: string;
  segments: Segment[];
  candidates: LlmExtractedItemCandidate[];
}

function isUsableCandidate(candidate: LlmExtractedItemCandidate, validSegmentIds: ReadonlySet<string>): boolean {
  if (candidate.evidenceSegmentIds.length === 0) return false;
  return candidate.evidenceSegmentIds.every((id) => validSegmentIds.has(id));
}

/**
 * Implementation steps 1-5 (Phase 1a — extraction pipeline only; the
 * Approval Queue API/UI and Phase 2 Auto Mode are separate, not-yet-built
 * work). Orchestrates: create the ExtractionRun, call `LlmAdapter.extract`
 * with Evidence enforcement (X4), resolve each item's speaker, persist
 * `ExtractedItem` (+ kind extensions), and emit `ExtractionRunCompleted`.
 *
 * No app-wide event bus exists yet in this codebase (same as the "no job
 * scheduler exists" note in `src/meetings/scheduling.ts`) — this extends
 * Node's own `EventEmitter` as the lightest stand-in; a future in-app
 * notification consumer (or F7's `meeting_summary` auto-draft) subscribes
 * via `.on("ExtractionRunCompleted", ...)`, same as a test does.
 */
export class ExtractionService extends EventEmitter {
  private readonly speakerResolution: SpeakerResolutionService;

  constructor(
    private readonly db: PoolLike & Queryable,
    private readonly llmAdapter: LlmAdapter,
    calendarAdapter: CalendarAdapter,
  ) {
    super();
    this.speakerResolution = new SpeakerResolutionService(this.db, calendarAdapter);
  }

  /** Implementation step 1: the extraction trigger — call once a Transcript reaches `ready`. */
  async startExtractionRun(meetingId: string, now: Date): Promise<ExtractionRun> {
    const meeting = await this.getMeeting(meetingId);

    const id = randomUUID();
    const inserted = await this.db.query(
      `INSERT INTO extraction_run (id, meeting_id, llm_provider, llm_model, status, started_at)
       VALUES ($1, $2, $3, $4, 'running', $5) RETURNING *`,
      [id, meetingId, this.llmAdapter.providerName, this.llmAdapter.modelName, now],
    );
    const run = mapExtractionRunRow(inserted.rows[0] as never);

    try {
      const { workspaceId, segments, candidates } = await this.attemptWithRetry(meeting);
      await this.persistItems(run.id, meeting, workspaceId, segments, candidates);
      const completedRun = await this.markCompleted(run.id, now);
      this.emit("ExtractionRunCompleted", completedRun);
      return completedRun;
    } catch {
      // Edge cases 1 & 12 (LLM API error/timeout, or a malformed response)
      // and the Workspace-missing scope-bridge above all feed this same
      // path — never crash unhandled, never leave the run stuck "running".
      return this.markFailed(run.id, now);
    }
  }

  private async getMeeting(meetingId: string): Promise<Meeting> {
    const { rows } = await this.db.query("SELECT * FROM meeting WHERE id = $1", [meetingId]);
    const row = rows[0];
    if (!row) throw new MeetingNotFoundError(meetingId);
    return mapMeetingRow(row as never);
  }

  private async attemptWithRetry(meeting: Meeting): Promise<AttemptResult> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return await this.attemptOnce(meeting);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  private async attemptOnce(meeting: Meeting): Promise<AttemptResult> {
    const workspace = await this.getSingletonWorkspace();
    if (!workspace) throw new WorkspaceNotConfiguredError();
    if (!meeting.projectId) throw new MeetingProjectRequiredError(meeting.id);

    const transcriptRows = await this.db.query("SELECT * FROM transcript WHERE meeting_id = $1 AND status = 'ready'", [
      meeting.id,
    ]);
    const transcriptRow = transcriptRows.rows[0];
    if (!transcriptRow) throw new TranscriptNotReadyError(meeting.id);
    const transcript = mapTranscriptRow(transcriptRow as never);

    const segmentRows = await this.db.query(
      "SELECT * FROM segment WHERE transcript_id = $1 ORDER BY start_offset_ms ASC",
      [transcript.id],
    );
    const segments = segmentRows.rows.map((row) => mapSegmentRow(row as never));

    // Edge case 10: a Transcript with zero Segments is "legitimately zero
    // items," not a failure — skip the LLM call entirely rather than
    // spending a provider call on an input with nothing to extract from.
    if (segments.length === 0) {
      return { workspaceId: workspace.id, segments, candidates: [] };
    }

    const llmSegments: LlmSegmentInput[] = segments.map((segment) => ({
      id: segment.id,
      speakerLabel: segment.speakerLabel,
      startOffsetMs: segment.startOffsetMs,
      endOffsetMs: segment.endOffsetMs,
      text: segment.text,
    }));

    const result = await this.llmAdapter.extract(llmSegments);
    return { workspaceId: workspace.id, segments, candidates: result.items };
  }

  private async getSingletonWorkspace(): Promise<{ id: string } | null> {
    const { rows } = await this.db.query<{ id: string }>("SELECT id FROM workspace WHERE singleton = true LIMIT 1");
    return rows[0] ?? null;
  }

  /** Implementation step 2 (X4) + steps 3-4 (speaker resolution + persistence). */
  private async persistItems(
    runId: string,
    meeting: Meeting,
    workspaceId: string,
    segments: Segment[],
    candidates: LlmExtractedItemCandidate[],
  ): Promise<void> {
    const validSegmentIds = new Set(segments.map((segment) => segment.id));
    const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
    const usable = candidates.filter((candidate) => isUsableCandidate(candidate, validSegmentIds));
    if (usable.length === 0) return;

    // Speaker resolution happens outside the DB transaction below: it makes
    // its own network call (CalendarAdapter.getAttendees) and small writes
    // of its own (client_contact/speaker_mapping) — a slow/unreachable
    // vendor call must never hold the item-persistence transaction open,
    // same rule ConsentService's bot-adapter release follows.
    const resolutions: Array<SpeakerMapping | null> = [];
    for (const candidate of usable) {
      if (candidate.kind === "action_item" || candidate.kind === "client_question") {
        const primarySegment = segmentById.get(candidate.evidenceSegmentIds[0] as string);
        resolutions.push(
          await this.speakerResolution.resolve(workspaceId, primarySegment?.speakerLabel ?? null, meeting.calendarEventId),
        );
      } else {
        resolutions.push(null);
      }
    }

    await withTransaction(this.db, async (client) => {
      for (const [index, candidate] of usable.entries()) {
        await this.persistOneItem(client, runId, meeting.projectId as string, candidate, resolutions[index] ?? null);
      }
    });
  }

  private async persistOneItem(
    client: Queryable,
    runId: string,
    projectId: string,
    candidate: LlmExtractedItemCandidate,
    mapping: SpeakerMapping | null,
  ): Promise<void> {
    const itemId = randomUUID();
    await client.query(
      `INSERT INTO extracted_item (id, extraction_run_id, project_id, kind, summary_text, llm_original_summary_text, confidence, status, approval_mode)
       VALUES ($1, $2, $3, $4, $5, $5, $6, 'pending_approval', 'manual')`,
      [itemId, runId, projectId, candidate.kind, candidate.summaryText, candidate.confidence],
    );

    for (const segmentId of candidate.evidenceSegmentIds) {
      await client.query(
        "INSERT INTO extracted_item_evidence (extracted_item_id, segment_id) VALUES ($1, $2)",
        [itemId, segmentId],
      );
    }

    if (candidate.kind === "action_item") {
      const ownerMemberId = mapping?.resolvesToType === "member" ? mapping.resolvesToId : null;
      await client.query(
        `INSERT INTO action_item (extracted_item_id, owner_member_id, owner_resolution_status, is_client_facing)
         VALUES ($1, $2, $3, $4)`,
        [
          itemId,
          ownerMemberId,
          ownerMemberId ? "resolved" : "unowned",
          // "defaults to true whenever ambiguous (conservative — never
          // silently internal)" (Data Model). `??` leaves an explicit
          // `false` from the LLM untouched; only null/undefined defaults.
          candidate.isClientFacing ?? true,
        ],
      );
    } else if (candidate.kind === "client_question") {
      const clientContactId = mapping && mapping.resolvesToType !== "member" ? mapping.resolvesToId : null;
      await client.query(
        `INSERT INTO client_question (extracted_item_id, client_contact_id, answer_status, sla_hours)
         VALUES ($1, $2, 'unanswered', 48)`,
        [itemId, clientContactId],
      );
    } else if (candidate.kind === "risk") {
      await client.query("INSERT INTO risk (extracted_item_id, severity) VALUES ($1, $2)", [
        itemId,
        candidate.severity ?? "medium",
      ]);
    }
    // kind === "decision": no extension row — nothing required beyond the base fields.
  }

  private async markCompleted(runId: string, now: Date): Promise<ExtractionRun> {
    const { rows } = await this.db.query(
      "UPDATE extraction_run SET status = 'completed', completed_at = $2 WHERE id = $1 RETURNING *",
      [runId, now],
    );
    return mapExtractionRunRow(rows[0] as never);
  }

  private async markFailed(runId: string, now: Date): Promise<ExtractionRun> {
    const { rows } = await this.db.query(
      "UPDATE extraction_run SET status = 'failed', completed_at = $2 WHERE id = $1 RETURNING *",
      [runId, now],
    );
    return mapExtractionRunRow(rows[0] as never);
  }
}
