// Sanctioned extension point (App Spec §0 C1). Swapping Google Calendar for
// Outlook later must not touch MeetingService — nothing vendor-specific may
// cross this interface in either direction.

export interface CalendarConnectionResult {
  status: "connected" | "needs_reconnect";
  externalAccountRef: string | null;
}

export interface CalendarEvent {
  calendarEventId: string;
  joinUrl: string | null;
  platform: "google_meet";
  scheduledStart: Date;
  scheduledEnd: Date;
}

export class CalendarReconnectRequiredError extends Error {
  constructor(message = "Calendar connection needs to be reconnected") {
    super(message);
    this.name = "CalendarReconnectRequiredError";
  }
}

export interface CalendarAdapter {
  /** Exchanges an OAuth authorization code for a usable connection. */
  connect(oauthCode: string): Promise<CalendarConnectionResult>;

  /**
   * Lists upcoming calendar events with a meeting link for the connected
   * account. Throws `CalendarReconnectRequiredError` when the stored
   * credential is invalid/revoked — never a silent empty list.
   */
  listUpcoming(externalAccountRef: string): Promise<CalendarEvent[]>;
}
