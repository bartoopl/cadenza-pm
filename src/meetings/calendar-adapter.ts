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

/** An invitee on a calendar event, as returned by `getAttendees`. */
export interface Attendee {
  name: string;
  email: string;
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

  /**
   * Added by Extraction & Approval Queue (F2, C2 extension) —
   * .ai/specs/2026-12-06-cadenza-extraction-approval-queue.md. Fetches a
   * single calendar event's invite list so `SpeakerResolutionService` can
   * match a transcript's raw `speaker_label` against a known identity.
   * Throws on a real vendor failure/unreachability — never a silent empty
   * list; `SpeakerResolutionService` is the caller that deliberately
   * degrades any such failure to "no match" (spec Edge Case 11), not this
   * adapter. An Outlook adapter added later (App Spec §0 C2 roadmap) must
   * return the same `{name, email}` shape.
   */
  getAttendees(calendarEventId: string): Promise<Attendee[]>;
}
