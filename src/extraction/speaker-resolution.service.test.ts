import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { PoolLike, Queryable } from "../db.js";
import { FakeCalendarAdapter } from "../meetings/calendar-adapter.fake.js";
import { createExtractionTestPool } from "../meetings/test-support/pg-mem-pool.js";
import { SpeakerResolutionService } from "./speaker-resolution.service.js";

async function seedWorkspace(pool: Queryable): Promise<string> {
  const id = randomUUID();
  await pool.query("INSERT INTO workspace (id, name, singleton) VALUES ($1, 'Test Workspace', true)", [id]);
  return id;
}

describe("SpeakerResolutionService", () => {
  let pool: PoolLike & Queryable;
  let calendarAdapter: FakeCalendarAdapter;
  let service: SpeakerResolutionService;

  beforeEach(() => {
    pool = createExtractionTestPool();
    calendarAdapter = new FakeCalendarAdapter();
    service = new SpeakerResolutionService(pool, calendarAdapter);
  });

  it("resolves a known attendee's speech to their Member without creating a duplicate Provisional Contact", async () => {
    const workspaceId = await seedWorkspace(pool);
    const memberId = randomUUID();
    await pool.query(
      `INSERT INTO member (id, workspace_id, name, email, role) VALUES ($1, $2, 'Alice', 'alice@example.com', 'developer')`,
      [memberId, workspaceId],
    );
    calendarAdapter.seedAttendees("evt-1", [{ name: "Alice", email: "alice@example.com" }]);

    const mapping1 = await service.resolve(workspaceId, "Alice", "evt-1");
    const mapping2 = await service.resolve(workspaceId, "Alice", "evt-1");

    expect(mapping1.resolvesToType).toBe("member");
    expect(mapping1.resolvesToId).toBe(memberId);
    expect(mapping1.signatureConfidence).toBe("email_matched");
    // Reused, not re-derived into a second row.
    expect(mapping2.id).toBe(mapping1.id);

    const contacts = await pool.query("SELECT * FROM client_contact");
    expect(contacts.rows).toHaveLength(0);
  });

  it("creates exactly one Provisional Contact on first occurrence of an unmatched speaker, and never reuses a name_only mapping", async () => {
    const workspaceId = await seedWorkspace(pool);
    // No attendees seeded for this event: speaker_label can never match.

    const mapping1 = await service.resolve(workspaceId, "Walk-in Guest", "evt-2");
    const afterFirst = await pool.query("SELECT * FROM client_contact WHERE provisional = true");
    expect(afterFirst.rows).toHaveLength(1);
    expect(mapping1.signatureConfidence).toBe("name_only");
    expect(mapping1.resolvesToType).toBe("provisional_contact");

    const mapping2 = await service.resolve(workspaceId, "Walk-in Guest", "evt-2");
    const afterSecond = await pool.query("SELECT * FROM client_contact WHERE provisional = true");

    expect(mapping2.id).not.toBe(mapping1.id);
    expect(mapping2.resolvesToId).not.toBe(mapping1.resolvesToId);
    expect(afterSecond.rows).toHaveLength(2);
  });

  it("treats a Calendar API failure as no match (edge case 11), never throwing", async () => {
    const workspaceId = await seedWorkspace(pool);
    calendarAdapter.breakAttendeesFor("evt-3");

    const mapping = await service.resolve(workspaceId, "Someone", "evt-3");

    expect(mapping.signatureConfidence).toBe("name_only");
    expect(mapping.resolvesToType).toBe("provisional_contact");
  });

  it("resolves a matched attendee's new email to a fresh provisional ClientContact, not a Member", async () => {
    const workspaceId = await seedWorkspace(pool);
    calendarAdapter.seedAttendees("evt-4", [{ name: "Client Carol", email: "carol@client.example" }]);

    const mapping = await service.resolve(workspaceId, "Client Carol", "evt-4");

    expect(mapping.resolvesToType).toBe("provisional_contact");
    const { rows } = await pool.query("SELECT * FROM client_contact WHERE id = $1", [mapping.resolvesToId]);
    expect(rows[0]?.["email"]).toBe("carol@client.example");
    expect(rows[0]?.["provisional"]).toBe(true);
  });
});
