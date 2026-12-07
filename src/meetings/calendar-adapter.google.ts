import { config } from "../config.js";
import {
  CalendarReconnectRequiredError,
  type CalendarAdapter,
  type CalendarConnectionResult,
  type CalendarEvent,
} from "./calendar-adapter.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  error?: string;
}

interface GoogleCalendarEventsResponse {
  items?: Array<{
    id: string;
    status?: string;
    start?: { dateTime?: string };
    end?: { dateTime?: string };
    hangoutLink?: string;
    conferenceData?: { entryPoints?: Array<{ entryPointType: string; uri: string }> };
  }>;
}

/**
 * Real, fetch-based CalendarAdapter against Google Calendar. Requires
 * `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET` to be configured;
 * untestable here without live credentials — covered by FakeCalendarAdapter
 * in tests instead.
 */
export class GoogleCalendarAdapter implements CalendarAdapter {
  async connect(oauthCode: string): Promise<CalendarConnectionResult> {
    const clientId = config.googleOAuth.clientId;
    const clientSecret = config.googleOAuth.clientSecret;
    if (!clientId || !clientSecret) {
      throw new Error(
        "GOOGLE_OAUTH_CLIENT_ID/GOOGLE_OAUTH_CLIENT_SECRET are not configured",
      );
    }

    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: oauthCode,
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
      }),
    });
    const body = (await response.json()) as GoogleTokenResponse;

    if (!response.ok || !body.refresh_token) {
      return { status: "needs_reconnect", externalAccountRef: null };
    }

    return { status: "connected", externalAccountRef: body.refresh_token };
  }

  async listUpcoming(externalAccountRef: string): Promise<CalendarEvent[]> {
    const params = new URLSearchParams({
      singleEvents: "true",
      timeMin: new Date().toISOString(),
    });
    const response = await fetch(`${EVENTS_URL}?${params.toString()}`, {
      headers: { authorization: `Bearer ${externalAccountRef}` },
    });

    if (response.status === 401 || response.status === 403) {
      throw new CalendarReconnectRequiredError();
    }
    if (!response.ok) {
      throw new Error(`Google Calendar API error: ${response.status}`);
    }

    const body = (await response.json()) as GoogleCalendarEventsResponse;
    return (body.items ?? [])
      .filter((item) => item.status !== "cancelled" && item.start?.dateTime && item.end?.dateTime)
      .map((item) => ({
        calendarEventId: item.id,
        joinUrl: extractMeetLink(item),
        platform: "google_meet" as const,
        scheduledStart: new Date(item.start?.dateTime as string),
        scheduledEnd: new Date(item.end?.dateTime as string),
      }));
  }
}

function extractMeetLink(item: NonNullable<GoogleCalendarEventsResponse["items"]>[number]): string | null {
  if (item.hangoutLink) return item.hangoutLink;
  const videoEntry = item.conferenceData?.entryPoints?.find(
    (entry) => entry.entryPointType === "video",
  );
  return videoEntry?.uri ?? null;
}
