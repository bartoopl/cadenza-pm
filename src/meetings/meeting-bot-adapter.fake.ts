import {
  MeetingBotJoinError,
  type BotJoinInput,
  type MeetingBotAdapter,
  type TranscriptSegmentInput,
} from "./meeting-bot-adapter.js";

/** In-memory MeetingBotAdapter for tests and local development without a live Vexa deployment. */
export class FakeMeetingBotAdapter implements MeetingBotAdapter {
  private readonly joined = new Set<string>();
  private readonly failingMeetingIds = new Set<string>();
  private readonly segments = new Map<string, TranscriptSegmentInput[]>();
  private readonly gates = new Map<string, Promise<void>>();
  public joinCallCount = 0;
  public leaveCallCount = 0;

  /** Makes the next `join` call(s) for this meeting throw, simulating a Vexa API/technical error. */
  simulateJoinFailure(meetingId: string): void {
    this.failingMeetingIds.add(meetingId);
  }

  seedSegments(meetingId: string, segments: TranscriptSegmentInput[]): void {
    this.segments.set(meetingId, segments);
  }

  isJoined(meetingId: string): boolean {
    return this.joined.has(meetingId);
  }

  /** Makes `join()` for this meeting block until the returned function is called — for deterministically observing mid-join state in tests. */
  holdJoin(meetingId: string): () => void {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.gates.set(meetingId, gate);
    return release;
  }

  async join(input: BotJoinInput): Promise<void> {
    this.joinCallCount += 1;
    const gate = this.gates.get(input.meetingId);
    if (gate) {
      this.gates.delete(input.meetingId);
      await gate;
    }
    if (this.failingMeetingIds.has(input.meetingId)) {
      throw new MeetingBotJoinError("Simulated Vexa API failure");
    }
    this.joined.add(input.meetingId);
  }

  async leave(meetingId: string): Promise<void> {
    this.leaveCallCount += 1;
    this.joined.delete(meetingId);
  }

  async fetchSegments(meetingId: string): Promise<TranscriptSegmentInput[]> {
    return this.segments.get(meetingId) ?? [];
  }
}
