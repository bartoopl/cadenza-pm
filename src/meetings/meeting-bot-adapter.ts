// Sanctioned extension point (App Spec §0 C2). Swapping Vexa for Attendee
// later must not touch MeetingService/TranscriptService/ConsentService —
// vendor bot ids and other vendor-specific fields never cross this
// interface; an implementation keeps them in its own internal state, keyed
// by `meetingId`.

export interface BotJoinInput {
  meetingId: string;
  joinUrl: string;
  /** Self-identifying display name, e.g. "Cadenza (recording)" — the one consent-adjacent signal Vexa's docs confirm. */
  botName: string;
}

export class MeetingBotJoinError extends Error {
  constructor(message = "Meeting bot failed to join") {
    super(message);
    this.name = "MeetingBotJoinError";
  }
}

export interface TranscriptSegmentInput {
  speakerLabel: string | null;
  startOffsetMs: number;
  endOffsetMs: number;
  text: string;
}

export interface MeetingBotAdapter {
  /** Joins the meeting. Throws `MeetingBotJoinError` on vendor API failure/unreachability. */
  join(input: BotJoinInput): Promise<void>;

  /** Releases the bot's slot. Safe to call even if `join` never succeeded. */
  leave(meetingId: string): Promise<void>;

  /** Fetches transcript segments captured so far for a joined meeting. */
  fetchSegments(meetingId: string): Promise<TranscriptSegmentInput[]>;
}
