import { config } from "../config.js";
import {
  MeetingBotJoinError,
  type BotJoinInput,
  type MeetingBotAdapter,
  type TranscriptSegmentInput,
} from "./meeting-bot-adapter.js";

interface VexaBotResponse {
  id?: string;
  error?: string;
}

interface VexaTranscriptResponse {
  segments?: Array<{
    speaker?: string | null;
    start_ms: number;
    end_ms: number;
    text: string;
  }>;
}

/**
 * Real, fetch-based MeetingBotAdapter against Vexa's bot API
 * (docs.vexa.ai). Requires `VEXA_API_URL`/`VEXA_API_KEY`; untestable here
 * without a live Vexa deployment — covered by FakeMeetingBotAdapter in
 * tests instead.
 */
export class VexaMeetingBotAdapter implements MeetingBotAdapter {
  private readonly vendorBotIds = new Map<string, string>();

  async join(input: BotJoinInput): Promise<void> {
    const { apiUrl, apiKey } = config.vexa;
    if (!apiUrl || !apiKey) {
      throw new MeetingBotJoinError("VEXA_API_URL/VEXA_API_KEY are not configured");
    }

    let response: Response;
    try {
      response = await fetch(`${apiUrl}/bots`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": apiKey },
        body: JSON.stringify({
          meeting_url: input.joinUrl,
          bot_name: input.botName,
        }),
      });
    } catch (err) {
      throw new MeetingBotJoinError(`Vexa API unreachable: ${(err as Error).message}`);
    }

    const body = (await response.json().catch(() => ({}))) as VexaBotResponse;
    if (!response.ok || !body.id) {
      throw new MeetingBotJoinError(body.error ?? `Vexa API error: ${response.status}`);
    }

    this.vendorBotIds.set(input.meetingId, body.id);
  }

  async leave(meetingId: string): Promise<void> {
    const vendorBotId = this.vendorBotIds.get(meetingId);
    if (!vendorBotId) return;

    const { apiUrl, apiKey } = config.vexa;
    if (!apiUrl || !apiKey) return;

    await fetch(`${apiUrl}/bots/${vendorBotId}`, {
      method: "DELETE",
      headers: { "x-api-key": apiKey },
    }).catch(() => undefined);
    this.vendorBotIds.delete(meetingId);
  }

  async fetchSegments(meetingId: string): Promise<TranscriptSegmentInput[]> {
    const vendorBotId = this.vendorBotIds.get(meetingId);
    const { apiUrl, apiKey } = config.vexa;
    if (!vendorBotId || !apiUrl || !apiKey) return [];

    const response = await fetch(`${apiUrl}/bots/${vendorBotId}/transcript`, {
      headers: { "x-api-key": apiKey },
    });
    if (!response.ok) return [];

    const body = (await response.json()) as VexaTranscriptResponse;
    return (body.segments ?? []).map((segment) => ({
      speakerLabel: segment.speaker ?? null,
      startOffsetMs: segment.start_ms,
      endOffsetMs: segment.end_ms,
      text: segment.text,
    }));
  }
}
