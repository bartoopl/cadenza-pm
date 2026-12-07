import { randomUUID } from "node:crypto";
import type { Queryable } from "../db.js";
import type { Attendee, CalendarAdapter } from "../meetings/calendar-adapter.js";
import { mapSpeakerMappingRow, type ResolvesToType, type SpeakerMapping } from "./types.js";

/**
 * The "Unknown" Client every auto-created Provisional Contact is filed
 * under until Project/Client linkage exists — see the migration's own
 * comment on the `client` table for why. Lazily created once per Workspace.
 */
const UNKNOWN_CLIENT_NAME = "Unknown";

function normalizeSpeakerSignature(label: string): string {
  // Data Model (SpeakerMapping.speaker_signature): lowercase, trim, collapse
  // internal whitespace, strip diacritics — no nickname/alias resolution.
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Implementation step 3: resolves a Segment's raw `speaker_label` to a
 * Member or Client Contact via the Meeting's calendar attendee list —
 * never a voiceprint. See the spec's Architecture section and the
 * SpeakerMapping Data Model for the exact normalization/reuse rules.
 *
 * Scope decision (not pinned down precisely by the spec text, documented in
 * the PR description): a first-time resolution — whether matched to a
 * brand-new calendar-verified email or to no attendee at all — always
 * creates a fresh, `provisional = true` ClientContact
 * (`resolves_to_type = 'provisional_contact'`, "the first-encounter case"
 * per the Data Model). `resolves_to_type = 'client_contact'` is reserved
 * for reusing an identity this resolved before (an existing Member or an
 * existing ClientContact row, provisional or not).
 */
export class SpeakerResolutionService {
  constructor(
    private readonly db: Queryable,
    private readonly calendarAdapter: CalendarAdapter,
  ) {}

  async resolve(
    workspaceId: string,
    speakerLabel: string | null,
    calendarEventId: string,
  ): Promise<SpeakerMapping> {
    const originalLabel = speakerLabel ?? "Unknown speaker";
    const signature = normalizeSpeakerSignature(originalLabel);
    const attendees = await this.fetchAttendeesSafely(calendarEventId);
    const matchedAttendee = attendees.find(
      (attendee) => normalizeSpeakerSignature(attendee.name) === signature,
    );

    if (matchedAttendee) {
      const existing = await this.findReusableEmailMatchedMapping(workspaceId, signature);
      if (existing) return existing;

      const resolution = await this.resolveAttendeeIdentity(workspaceId, matchedAttendee);
      return this.insertMapping(workspaceId, signature, "email_matched", resolution.type, resolution.id);
    }

    // name_only: never reused, even for a repeated signature — "a human
    // re-confirms it every time, bounding the collision risk of two people
    // sharing a display name" (Data Model). Always a fresh mapping + a
    // fresh Provisional Contact.
    const contactId = await this.createProvisionalContact(workspaceId, originalLabel, null);
    return this.insertMapping(workspaceId, signature, "name_only", "provisional_contact", contactId);
  }

  /**
   * Edge case 11: any `getAttendees` failure (unreachable Calendar API,
   * revoked credential, vendor error) degrades to "no match" here — it
   * must never propagate and fail the whole ExtractionRun over a Calendar
   * hiccup.
   */
  private async fetchAttendeesSafely(calendarEventId: string): Promise<Attendee[]> {
    try {
      return await this.calendarAdapter.getAttendees(calendarEventId);
    } catch {
      return [];
    }
  }

  private async findReusableEmailMatchedMapping(
    workspaceId: string,
    signature: string,
  ): Promise<SpeakerMapping | null> {
    const { rows } = await this.db.query(
      `SELECT * FROM speaker_mapping
       WHERE workspace_id = $1 AND speaker_signature = $2 AND signature_confidence = 'email_matched'
       ORDER BY created_at DESC LIMIT 1`,
      [workspaceId, signature],
    );
    const row = rows[0];
    return row ? mapSpeakerMappingRow(row as never) : null;
  }

  private async resolveAttendeeIdentity(
    workspaceId: string,
    attendee: Attendee,
  ): Promise<{ type: ResolvesToType; id: string }> {
    const memberRows = await this.db.query<{ id: string }>(
      "SELECT id FROM member WHERE workspace_id = $1 AND email = $2",
      [workspaceId, attendee.email],
    );
    const member = memberRows.rows[0];
    if (member) return { type: "member", id: member.id };

    const contactRows = await this.db.query<{ id: string }>(
      `SELECT cc.id FROM client_contact cc
       JOIN client c ON c.id = cc.client_id
       WHERE c.workspace_id = $1 AND cc.email = $2`,
      [workspaceId, attendee.email],
    );
    const contact = contactRows.rows[0];
    if (contact) return { type: "client_contact", id: contact.id };

    const contactId = await this.createProvisionalContact(workspaceId, attendee.name, attendee.email);
    return { type: "provisional_contact", id: contactId };
  }

  private async createProvisionalContact(
    workspaceId: string,
    name: string,
    email: string | null,
  ): Promise<string> {
    const clientId = await this.getOrCreateUnknownClient(workspaceId);
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO client_contact (id, client_id, name, email, provisional) VALUES ($1, $2, $3, $4, true)`,
      [id, clientId, name, email],
    );
    return id;
  }

  private async getOrCreateUnknownClient(workspaceId: string): Promise<string> {
    const { rows } = await this.db.query<{ id: string }>(
      "SELECT id FROM client WHERE workspace_id = $1 AND name = $2",
      [workspaceId, UNKNOWN_CLIENT_NAME],
    );
    const existing = rows[0];
    if (existing) return existing.id;

    const id = randomUUID();
    await this.db.query("INSERT INTO client (id, workspace_id, name) VALUES ($1, $2, $3)", [
      id,
      workspaceId,
      UNKNOWN_CLIENT_NAME,
    ]);
    return id;
  }

  private async insertMapping(
    workspaceId: string,
    signature: string,
    confidence: "email_matched" | "name_only",
    resolvesToType: ResolvesToType,
    resolvesToId: string,
  ): Promise<SpeakerMapping> {
    const id = randomUUID();
    const inserted = await this.db.query(
      `INSERT INTO speaker_mapping (id, workspace_id, speaker_signature, signature_confidence, resolves_to_type, resolves_to_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [id, workspaceId, signature, confidence, resolvesToType, resolvesToId],
    );
    return mapSpeakerMappingRow(inserted.rows[0] as never);
  }
}
