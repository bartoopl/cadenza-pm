import {
  CalendarReconnectRequiredError,
  type Attendee,
  type CalendarAdapter,
  type CalendarConnectionResult,
  type CalendarEvent,
} from "./calendar-adapter.js";

/**
 * In-memory CalendarAdapter for tests and local development without live
 * Google credentials. `oauthCode === "invalid"` simulates a denied/expired
 * OAuth exchange so the "needs reconnect" path is exercisable.
 */
export class FakeCalendarAdapter implements CalendarAdapter {
  private readonly accounts = new Map<string, CalendarEvent[]>();
  private revoked = new Set<string>();
  private readonly attendeesByEvent = new Map<string, Attendee[]>();
  private readonly brokenAttendeeEvents = new Set<string>();

  seedEvents(externalAccountRef: string, events: CalendarEvent[]): void {
    this.accounts.set(externalAccountRef, events);
  }

  revoke(externalAccountRef: string): void {
    this.revoked.add(externalAccountRef);
  }

  async connect(oauthCode: string): Promise<CalendarConnectionResult> {
    if (oauthCode === "invalid") {
      return { status: "needs_reconnect", externalAccountRef: null };
    }
    const externalAccountRef = `fake-account-${oauthCode}`;
    if (!this.accounts.has(externalAccountRef)) {
      this.accounts.set(externalAccountRef, []);
    }
    return { status: "connected", externalAccountRef };
  }

  async listUpcoming(externalAccountRef: string): Promise<CalendarEvent[]> {
    if (this.revoked.has(externalAccountRef)) {
      throw new CalendarReconnectRequiredError();
    }
    return this.accounts.get(externalAccountRef) ?? [];
  }

  seedAttendees(calendarEventId: string, attendees: Attendee[]): void {
    this.attendeesByEvent.set(calendarEventId, attendees);
  }

  /** Simulates the Calendar API being unreachable/erroring for this event (spec Edge Case 11). */
  breakAttendeesFor(calendarEventId: string): void {
    this.brokenAttendeeEvents.add(calendarEventId);
  }

  async getAttendees(calendarEventId: string): Promise<Attendee[]> {
    if (this.brokenAttendeeEvents.has(calendarEventId)) {
      throw new Error("Simulated Calendar API failure");
    }
    return this.attendeesByEvent.get(calendarEventId) ?? [];
  }
}
