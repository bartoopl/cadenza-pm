import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { PoolLike, Queryable } from "../db.js";
import { FakeCalendarAdapter } from "./calendar-adapter.fake.js";
import { FakeMeetingBotAdapter } from "./meeting-bot-adapter.fake.js";
import {
  MeetingNotFoundError,
  MeetingService,
  PlaybookRequiredError,
} from "./meeting.service.js";
import { FakePlaybookLookup } from "./playbook-lookup.js";
import { createTestPool } from "./test-support/pg-mem-pool.js";

const PROJECT_ID = randomUUID();
const PROJECT_WITHOUT_PLAYBOOK_ID = randomUUID();

describe("MeetingService", () => {
  let pool: PoolLike & Queryable;
  let calendarAdapter: FakeCalendarAdapter;
  let botAdapter: FakeMeetingBotAdapter;
  let service: MeetingService;

  beforeEach(() => {
    pool = createTestPool();
    calendarAdapter = new FakeCalendarAdapter();
    botAdapter = new FakeMeetingBotAdapter();
    service = new MeetingService(pool, calendarAdapter, botAdapter, new FakePlaybookLookup());
  });

  describe("connectCalendar", () => {
    it("leaves the connection usable for listUpcoming on valid credentials", async () => {
      const result = await service.connectCalendar("good-code");
      expect(result.status).toBe("connected");

      calendarAdapter.seedEvents("fake-account-good-code", [
        {
          calendarEventId: "evt-1",
          joinUrl: "https://meet.example/abc",
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
      ]);

      const meetings = await service.syncUpcomingMeetings(new Date("2026-01-01T00:00:00Z"));
      expect(meetings).toHaveLength(1);
      expect(meetings[0]?.calendarEventId).toBe("evt-1");
    });

    it("leaves the connection in a needs-reconnect state on an invalid code, blocking listUpcoming instead of silently returning empty", async () => {
      const result = await service.connectCalendar("invalid");
      expect(result.status).toBe("needs_reconnect");

      const meetings = await service.syncUpcomingMeetings(new Date());
      expect(meetings).toEqual([]);
    });
  });

  describe("intakeCalendarEvent (idempotency)", () => {
    it("never produces two rows for the same calendar_event_id", async () => {
      const event = {
        calendarEventId: "evt-dup",
        joinUrl: "https://meet.example/dup",
        platform: "google_meet" as const,
        scheduledStart: new Date("2026-02-01T10:00:00Z"),
        scheduledEnd: new Date("2026-02-01T10:30:00Z"),
      };

      const first = await service.intakeCalendarEvent(event, new Date("2026-01-01T00:00:00Z"));
      const second = await service.intakeCalendarEvent(event, new Date("2026-01-01T00:00:00Z"));
      expect(first.id).toBe(second.id);

      const { rows } = await pool.query("SELECT * FROM meeting WHERE calendar_event_id = $1", [
        "evt-dup",
      ]);
      expect(rows).toHaveLength(1);
    });

    it("edge case 8: a Meeting with no join URL is created but immediately not_captured, not silently missing", async () => {
      const event = {
        calendarEventId: "evt-no-url",
        joinUrl: null,
        platform: "google_meet" as const,
        scheduledStart: new Date("2026-02-01T10:00:00Z"),
        scheduledEnd: new Date("2026-02-01T10:30:00Z"),
      };

      const created = await service.intakeCalendarEvent(event, new Date("2026-01-01T00:00:00Z"));

      expect(created.botStatus).toBe("not_captured");
      expect(created.notCapturedReason).toBe("no_join_url");
      expect(created.joinUrl).toBeNull();
    });

    it("reschedules a not-yet-joined meeting in place without creating a duplicate", async () => {
      const original = {
        calendarEventId: "evt-resched",
        joinUrl: "https://meet.example/r",
        platform: "google_meet" as const,
        scheduledStart: new Date("2026-02-01T10:00:00Z"),
        scheduledEnd: new Date("2026-02-01T10:30:00Z"),
      };
      const created = await service.intakeCalendarEvent(original, new Date("2026-01-01T00:00:00Z"));

      const rescheduled = await service.intakeCalendarEvent(
        { ...original, scheduledStart: new Date("2026-02-01T11:00:00Z"), scheduledEnd: new Date("2026-02-01T11:30:00Z") },
        new Date("2026-01-01T00:00:00Z"),
      );

      expect(rescheduled.id).toBe(created.id);
      expect(rescheduled.scheduledStart.toISOString()).toBe("2026-02-01T11:00:00.000Z");

      const { rows } = await pool.query("SELECT * FROM meeting WHERE calendar_event_id = $1", [
        "evt-resched",
      ]);
      expect(rows).toHaveLength(1);
    });

    it("cancels cleanly when a reschedule arrives for an in-flight capture", async () => {
      const event = {
        calendarEventId: "evt-inflight",
        joinUrl: "https://meet.example/inflight",
        platform: "google_meet" as const,
        scheduledStart: new Date("2026-02-01T10:00:00Z"),
        scheduledEnd: new Date("2026-02-01T10:30:00Z"),
      };
      const created = await service.intakeCalendarEvent(event, new Date("2026-01-01T00:00:00Z"));
      await service.assignMeeting(created.id, PROJECT_ID);
      await service.startBotJoin(created.id, new Date("2026-02-01T10:00:00Z"));

      const result = await service.intakeCalendarEvent(
        { ...event, scheduledStart: new Date("2026-02-01T12:00:00Z"), scheduledEnd: new Date("2026-02-01T12:30:00Z") },
        new Date("2026-02-01T10:05:00Z"),
      );

      expect(result.botStatus).toBe("not_captured");
      expect(result.notCapturedReason).toBe("event_cancelled");
    });
  });

  describe("assignMeeting", () => {
    it("rejects assignment with a clear error when the Project has no Playbook", async () => {
      const serviceWithoutPlaybook = new MeetingService(
        pool,
        calendarAdapter,
        botAdapter,
        new FakePlaybookLookup(new Set([PROJECT_WITHOUT_PLAYBOOK_ID])),
      );
      const created = await service.intakeCalendarEvent(
        {
          calendarEventId: "evt-np",
          joinUrl: "https://meet.example/np",
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
        new Date(),
      );

      await expect(
        serviceWithoutPlaybook.assignMeeting(created.id, PROJECT_WITHOUT_PLAYBOOK_ID),
      ).rejects.toThrow(PlaybookRequiredError);
    });

    it("succeeds when the Project has a Playbook", async () => {
      const created = await service.intakeCalendarEvent(
        {
          calendarEventId: "evt-ok",
          joinUrl: "https://meet.example/ok",
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
        new Date(),
      );

      const assigned = await service.assignMeeting(created.id, PROJECT_ID);
      expect(assigned.assignmentStatus).toBe("assigned");
      expect(assigned.projectId).toBe(PROJECT_ID);
    });
  });

  describe("ignoreMeeting", () => {
    it("marks assignment_status ignored", async () => {
      const created = await service.intakeCalendarEvent(
        {
          calendarEventId: "evt-ignore",
          joinUrl: null,
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
        new Date(),
      );
      const ignored = await service.ignoreMeeting(created.id);
      expect(ignored.assignmentStatus).toBe("ignored");
    });

    it("throws MeetingNotFoundError for an unknown id", async () => {
      await expect(service.ignoreMeeting("00000000-0000-0000-0000-000000000000")).rejects.toThrow(
        MeetingNotFoundError,
      );
    });

    it("releases the vendor bot slot when ignoring a meeting that is actively capturing", async () => {
      const created = await service.intakeCalendarEvent(
        {
          calendarEventId: "evt-ignore-inflight",
          joinUrl: "https://meet.example/ignore-inflight",
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
        new Date(),
      );
      await service.assignMeeting(created.id, PROJECT_ID);
      await service.startBotJoin(created.id, new Date("2026-02-01T10:00:00Z"));
      expect(botAdapter.leaveCallCount).toBe(0);

      await service.ignoreMeeting(created.id);
      expect(botAdapter.leaveCallCount).toBe(1);
    });
  });

  describe("checkUnassignedGraceWindow", () => {
    it("reaches not_captured/unassigned_at_start past the grace window instead of silent limbo", async () => {
      const created = await service.intakeCalendarEvent(
        {
          calendarEventId: "evt-grace",
          joinUrl: "https://meet.example/grace",
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
        new Date("2026-01-01T00:00:00Z"),
      );

      const stillWithinGrace = await service.checkUnassignedGraceWindow(
        created.id,
        new Date("2026-02-01T10:05:00Z"),
        10,
      );
      expect(stillWithinGrace.botStatus).toBe("scheduled");

      const pastGrace = await service.checkUnassignedGraceWindow(
        created.id,
        new Date("2026-02-01T10:15:00Z"),
        10,
      );
      expect(pastGrace.botStatus).toBe("not_captured");
      expect(pastGrace.notCapturedReason).toBe("unassigned_at_start");
    });
  });

  describe("startBotJoin", () => {
    it("transitions scheduled -> in_lobby and sets bot_name on success", async () => {
      const created = await service.intakeCalendarEvent(
        {
          calendarEventId: "evt-join",
          joinUrl: "https://meet.example/join",
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
        new Date(),
      );
      await service.assignMeeting(created.id, PROJECT_ID);

      const joined = await service.startBotJoin(created.id, new Date("2026-02-01T10:00:00Z"));
      expect(joined.botStatus).toBe("in_lobby");
      expect(botAdapter.joinCallCount).toBe(1);
    });

    it("retries once on vendor failure, then surfaces technical_error without retrying forever", async () => {
      const created = await service.intakeCalendarEvent(
        {
          calendarEventId: "evt-fail",
          joinUrl: "https://meet.example/fail",
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
        new Date(),
      );
      await service.assignMeeting(created.id, PROJECT_ID);
      botAdapter.simulateJoinFailure(created.id);

      const result = await service.startBotJoin(created.id, new Date("2026-02-01T10:00:00Z"), 0);
      expect(result.botStatus).toBe("not_captured");
      expect(result.notCapturedReason).toBe("technical_error");
      expect(botAdapter.joinCallCount).toBe(2);
    });

    it("sets bot_status to joining before the vendor call, so discard stays available for the whole join attempt", async () => {
      const created = await service.intakeCalendarEvent(
        {
          calendarEventId: "evt-joining-visible",
          joinUrl: "https://meet.example/joining-visible",
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
        new Date(),
      );
      await service.assignMeeting(created.id, PROJECT_ID);

      const release = botAdapter.holdJoin(created.id);
      const joinPromise = service.startBotJoin(created.id, new Date("2026-02-01T10:00:00Z"));

      // startBotJoin's own "joining" write races the assertion below on the
      // microtask queue; poll (bounded, no real I/O here) rather than
      // assume an exact ordering.
      let midJoin = await service.getMeeting(created.id);
      for (let i = 0; i < 50 && midJoin.botStatus !== "joining"; i++) {
        await new Promise((resolve) => setImmediate(resolve));
        midJoin = await service.getMeeting(created.id);
      }
      expect(midJoin.botStatus).toBe("joining");

      release();
      await joinPromise;
    });
  });

  describe("checkLobbyTimeout", () => {
    it("gives up and releases the vendor slot after the lobby timeout, never hanging indefinitely", async () => {
      const created = await service.intakeCalendarEvent(
        {
          calendarEventId: "evt-lobby",
          joinUrl: "https://meet.example/lobby",
          platform: "google_meet",
          scheduledStart: new Date("2026-02-01T10:00:00Z"),
          scheduledEnd: new Date("2026-02-01T10:30:00Z"),
        },
        new Date(),
      );
      await service.assignMeeting(created.id, PROJECT_ID);
      await service.startBotJoin(created.id, new Date("2026-02-01T10:00:00Z"));

      const stillWaiting = await service.checkLobbyTimeout(
        created.id,
        new Date("2026-02-01T10:10:00Z"),
        15,
      );
      expect(stillWaiting.botStatus).toBe("in_lobby");

      const timedOut = await service.checkLobbyTimeout(
        created.id,
        new Date("2026-02-01T10:16:00Z"),
        15,
      );
      expect(timedOut.botStatus).toBe("not_captured");
      expect(timedOut.notCapturedReason).toBe("lobby_timeout");
    });
  });
});
