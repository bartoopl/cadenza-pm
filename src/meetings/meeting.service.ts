import { randomUUID } from "node:crypto";
import type { Queryable } from "../db.js";
import type { CalendarAdapter, CalendarEvent } from "./calendar-adapter.js";
import { MeetingBotJoinError, type MeetingBotAdapter } from "./meeting-bot-adapter.js";
import type { PlaybookLookup } from "./playbook-lookup.js";
import { isPastLobbyTimeout, isPastUnassignedGraceWindow, shouldRetryBotJoin } from "./scheduling.js";
import { mapMeetingRow, type Meeting } from "./types.js";

export class MeetingNotFoundError extends Error {
  constructor(meetingId: string) {
    super(`Meeting not found: ${meetingId}`);
    this.name = "MeetingNotFoundError";
  }
}

export class PlaybookRequiredError extends Error {
  constructor(projectId: string) {
    super(`Project ${projectId} has no configured Playbook`);
    this.name = "PlaybookRequiredError";
  }
}

export class DiscardNotAllowedError extends Error {
  constructor(botStatus: string) {
    super(`Meeting cannot be discarded while bot_status is "${botStatus}"`);
    this.name = "DiscardNotAllowedError";
  }
}

const DEFAULT_BOT_NAME = "Cadenza (recording)";

export class MeetingService {
  constructor(
    private readonly db: Queryable,
    private readonly calendarAdapter: CalendarAdapter,
    private readonly botAdapter: MeetingBotAdapter,
    private readonly playbookLookup: PlaybookLookup,
  ) {}

  async connectCalendar(oauthCode: string): Promise<{ status: "connected" | "needs_reconnect" }> {
    const result = await this.calendarAdapter.connect(oauthCode);
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO calendar_connection (id, singleton, status, external_account_ref)
       VALUES ($1, true, $2, $3)
       ON CONFLICT (singleton)
       DO UPDATE SET status = $2, external_account_ref = $3, updated_at = now()`,
      [id, result.status, result.externalAccountRef],
    );
    return { status: result.status };
  }

  async getConnectedAccountRef(): Promise<string | null> {
    const { rows } = await this.db.query<{ status: string; external_account_ref: string | null }>(
      "SELECT status, external_account_ref FROM calendar_connection WHERE singleton = true",
    );
    const row = rows[0];
    if (!row || row.status !== "connected") return null;
    return row.external_account_ref;
  }

  /** Implementation step 2: poll the adapter and idempotently intake every event. */
  async syncUpcomingMeetings(now: Date): Promise<Meeting[]> {
    const externalAccountRef = await this.getConnectedAccountRef();
    if (!externalAccountRef) return [];
    const events = await this.calendarAdapter.listUpcoming(externalAccountRef);
    const meetings: Meeting[] = [];
    for (const event of events) {
      meetings.push(await this.intakeCalendarEvent(event, now));
    }
    return meetings;
  }

  /** Implementation steps 2, 5, 9: idempotent on `calendar_event_id`; reschedules in place or cancels an in-flight capture. */
  async intakeCalendarEvent(event: CalendarEvent, now: Date): Promise<Meeting> {
    const { rows } = await this.db.query<{ id: string }>(
      "SELECT id FROM meeting WHERE calendar_event_id = $1",
      [event.calendarEventId],
    );
    const existing = rows[0];

    if (!existing) {
      const id = randomUUID();
      // Edge case 8: no Meet join URL (phone dial-in, unsupported platform)
      // — the Meeting row is still created so the meeting is never silently
      // invisible, but it is immediately not_captured, directing the owner
      // to Manual Transcript Upload. The spec names no reason_code for this
      // specific case among the Data Model's six; `policy_rejected` is the
      // closest existing fit (a join rejected before it could start, same
      // family as e.g. a vendor/platform-policy join rejection) — flagged
      // as a spec gap in the PR description rather than guessed silently.
      const hasJoinUrl = event.joinUrl !== null;
      const inserted = await this.db.query(
        `INSERT INTO meeting (id, calendar_event_id, platform, scheduled_start, scheduled_end, join_url, bot_status, not_captured_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          id,
          event.calendarEventId,
          event.platform,
          event.scheduledStart,
          event.scheduledEnd,
          event.joinUrl,
          hasJoinUrl ? "scheduled" : "not_captured",
          hasJoinUrl ? null : "policy_rejected",
        ],
      );
      return mapMeetingRow(inserted.rows[0] as never);
    }

    const current = await this.getMeeting(existing.id);
    const rescheduled =
      current.scheduledStart.getTime() !== event.scheduledStart.getTime() ||
      current.scheduledEnd.getTime() !== event.scheduledEnd.getTime();

    if (!rescheduled) return current;

    if (["joining", "in_lobby", "recording"].includes(current.botStatus)) {
      return this.cancelCalendarEvent(event.calendarEventId, now);
    }

    const updated = await this.db.query(
      `UPDATE meeting SET scheduled_start = $2, scheduled_end = $3, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [current.id, event.scheduledStart, event.scheduledEnd],
    );
    return mapMeetingRow(updated.rows[0] as never);
  }

  /** Implementation step 9 / edge cases 2 & 9: the calendar event was cancelled or rescheduled away from an in-flight capture. */
  async cancelCalendarEvent(calendarEventId: string, now: Date): Promise<Meeting> {
    const { rows } = await this.db.query<{ id: string }>(
      "SELECT id FROM meeting WHERE calendar_event_id = $1",
      [calendarEventId],
    );
    const existing = rows[0];
    if (!existing) throw new MeetingNotFoundError(calendarEventId);

    const current = await this.getMeeting(existing.id);
    if (["joining", "in_lobby", "recording"].includes(current.botStatus)) {
      await this.botAdapter.leave(current.id);
    }

    const updated = await this.db.query(
      `UPDATE meeting SET bot_status = 'not_captured', not_captured_reason = 'event_cancelled', ended_at = $2, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [current.id, now],
    );
    return mapMeetingRow(updated.rows[0] as never);
  }

  async getMeeting(meetingId: string): Promise<Meeting> {
    const { rows } = await this.db.query("SELECT * FROM meeting WHERE id = $1", [meetingId]);
    const row = rows[0];
    if (!row) throw new MeetingNotFoundError(meetingId);
    return mapMeetingRow(row as never);
  }

  /** API Contracts: AssignMeeting — rejected if the Project has no configured Playbook. */
  async assignMeeting(meetingId: string, projectId: string): Promise<Meeting> {
    await this.getMeeting(meetingId);
    const hasPlaybook = await this.playbookLookup.hasPlaybook(projectId);
    if (!hasPlaybook) throw new PlaybookRequiredError(projectId);

    const updated = await this.db.query(
      `UPDATE meeting SET assignment_status = 'assigned', project_id = $2, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [meetingId, projectId],
    );
    return mapMeetingRow(updated.rows[0] as never);
  }

  /** API Contracts: IgnoreMeeting. */
  async ignoreMeeting(meetingId: string): Promise<Meeting> {
    await this.getMeeting(meetingId);
    const updated = await this.db.query(
      `UPDATE meeting SET assignment_status = 'ignored', updated_at = now() WHERE id = $1 RETURNING *`,
      [meetingId],
    );
    return mapMeetingRow(updated.rows[0] as never);
  }

  /** Implementation step 4 / edge case 3: never a silent, permanent "unassigned" state. */
  async checkUnassignedGraceWindow(meetingId: string, now: Date, graceMinutes = 10): Promise<Meeting> {
    const meeting = await this.getMeeting(meetingId);
    if (!isPastUnassignedGraceWindow(meeting, now, graceMinutes)) return meeting;

    const updated = await this.db.query(
      `UPDATE meeting SET bot_status = 'not_captured', not_captured_reason = 'unassigned_at_start', updated_at = now()
       WHERE id = $1 RETURNING *`,
      [meetingId],
    );
    return mapMeetingRow(updated.rows[0] as never);
  }

  /** Implementation steps 6 & 7: join at scheduled_start; retry once on vendor failure, then surface `technical_error`. */
  async startBotJoin(meetingId: string, now: Date): Promise<Meeting> {
    const meeting = await this.getMeeting(meetingId);
    if (meeting.assignmentStatus !== "assigned") return meeting;
    if (meeting.botStatus !== "scheduled") return meeting;
    if (!meeting.joinUrl) {
      return this.markNotCaptured(meetingId, "policy_rejected", now);
    }

    let attempt = 1;
    for (;;) {
      try {
        await this.botAdapter.join({
          meetingId,
          joinUrl: meeting.joinUrl,
          botName: DEFAULT_BOT_NAME,
        });
        const updated = await this.db.query(
          `UPDATE meeting SET bot_status = 'in_lobby', updated_at = now() WHERE id = $1 RETURNING *`,
          [meetingId],
        );
        return mapMeetingRow(updated.rows[0] as never);
      } catch (err) {
        if (!(err instanceof MeetingBotJoinError) || !shouldRetryBotJoin(attempt)) {
          return this.markNotCaptured(meetingId, "technical_error", now);
        }
        attempt += 1;
      }
    }
  }

  /** Implementation step 7 / edge case 2: a bot stuck in the lobby past the timeout gives up and releases its slot. */
  async checkLobbyTimeout(meetingId: string, now: Date, lobbyTimeoutMinutes = 15): Promise<Meeting> {
    const meeting = await this.getMeeting(meetingId);
    if (!isPastLobbyTimeout(meeting, now, lobbyTimeoutMinutes)) return meeting;

    await this.botAdapter.leave(meetingId);
    return this.markNotCaptured(meetingId, "lobby_timeout", now);
  }

  async markRecording(meetingId: string): Promise<Meeting> {
    const updated = await this.db.query(
      `UPDATE meeting SET bot_status = 'recording', updated_at = now() WHERE id = $1 RETURNING *`,
      [meetingId],
    );
    return mapMeetingRow(updated.rows[0] as never);
  }

  async markCompleted(meetingId: string, now: Date): Promise<Meeting> {
    const updated = await this.db.query(
      `UPDATE meeting SET bot_status = 'completed', ended_at = $2, updated_at = now() WHERE id = $1 RETURNING *`,
      [meetingId, now],
    );
    return mapMeetingRow(updated.rows[0] as never);
  }

  private async markNotCaptured(
    meetingId: string,
    reason: "policy_rejected" | "technical_error" | "lobby_timeout",
    now: Date,
  ): Promise<Meeting> {
    const updated = await this.db.query(
      `UPDATE meeting SET bot_status = 'not_captured', not_captured_reason = $2, ended_at = $3, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [meetingId, reason, now],
    );
    return mapMeetingRow(updated.rows[0] as never);
  }
}
