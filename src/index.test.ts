import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./index.js";
import { FakeCalendarAdapter } from "./meetings/calendar-adapter.fake.js";
import { FakeMeetingBotAdapter } from "./meetings/meeting-bot-adapter.fake.js";
import { FakePlaybookLookup } from "./meetings/playbook-lookup.js";
import { createTestPool } from "./meetings/test-support/pg-mem-pool.js";

const PROJECT_WITH_PLAYBOOK_ID = randomUUID();
const PROJECT_WITHOUT_PLAYBOOK_ID = randomUUID();

describe("health check", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createApp({ db: createTestPool() });
    await new Promise<void>((resolve) => {
      server.listen(0, () => resolve());
    });
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    baseUrl = `http://localhost:${port}`;
  });

  afterAll(() => {
    server.close();
  });

  it("responds 200 on /health", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("responds 404 on unknown routes", async () => {
    const res = await fetch(`${baseUrl}/nope`);
    expect(res.status).toBe(404);
  });
});

describe("Meeting Capture & Consent API", () => {
  let server: Server;
  let baseUrl: string;
  let db: ReturnType<typeof createTestPool>;

  beforeEach(async () => {
    db = createTestPool();
    server = createApp({
      db,
      calendarAdapter: new FakeCalendarAdapter(),
      botAdapter: new FakeMeetingBotAdapter(),
      playbookLookup: new FakePlaybookLookup(new Set([PROJECT_WITHOUT_PLAYBOOK_ID])),
    });
    await new Promise<void>((resolve) => {
      server.listen(0, () => resolve());
    });
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    baseUrl = `http://localhost:${port}`;
  });

  afterAll(() => {
    server.close();
  });

  async function seedMeeting(botStatus = "recording", assignmentStatus = "assigned"): Promise<string> {
    const id = randomUUID();
    const projectId = assignmentStatus === "assigned" ? randomUUID() : null;
    await db.query(
      `INSERT INTO meeting (id, calendar_event_id, scheduled_start, scheduled_end, bot_status, assignment_status, project_id)
       VALUES ($1, $2, now(), now(), $3, $4, $5)`,
      [id, `evt-${id}`, botStatus, assignmentStatus, projectId],
    );
    return id;
  }

  it("ConnectCalendar: POST /calendar/connect returns connected on a valid code", async () => {
    const res = await fetch(`${baseUrl}/calendar/connect`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ oauthCode: "good-code" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "connected" });
  });

  it("AssignMeeting: POST /meetings/:id/assign succeeds with a Playbook", async () => {
    const meetingId = await seedMeeting("scheduled", "unassigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/assign`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId: PROJECT_WITH_PLAYBOOK_ID }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { assignmentStatus: string };
    expect(body.assignmentStatus).toBe("assigned");
  });

  it("AssignMeeting: rejects with 422 when the Project has no Playbook", async () => {
    const meetingId = await seedMeeting("scheduled", "unassigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/assign`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId: PROJECT_WITHOUT_PLAYBOOK_ID }),
    });
    expect(res.status).toBe(422);
  });

  it("AssignMeeting: responds 404 for an unknown Meeting", async () => {
    const res = await fetch(`${baseUrl}/meetings/${randomUUID()}/assign`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId: PROJECT_WITH_PLAYBOOK_ID }),
    });
    expect(res.status).toBe(404);
  });

  it("AssignMeeting: responds 400 for a malformed meeting id instead of a generic 500", async () => {
    const res = await fetch(`${baseUrl}/meetings/not-a-uuid/assign`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId: PROJECT_WITH_PLAYBOOK_ID }),
    });
    expect(res.status).toBe(400);
  });

  it("AssignMeeting: responds 400 for a malformed projectId instead of a generic 500", async () => {
    const meetingId = await seedMeeting("scheduled", "unassigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/assign`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId: "not-a-uuid" }),
    });
    expect(res.status).toBe(400);
  });

  it("DiscardMeeting: responds 400 for a missing reportedBy instead of a generic 500", async () => {
    const meetingId = await seedMeeting("recording", "assigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/discard`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("IgnoreMeeting: POST /meetings/:id/ignore sets assignment_status ignored", async () => {
    const meetingId = await seedMeeting("scheduled", "unassigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/ignore`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { assignmentStatus: string };
    expect(body.assignmentStatus).toBe("ignored");
  });

  it("DiscardMeeting: POST /meetings/:id/discard runs the cascade while bot_status is recording", async () => {
    const meetingId = await seedMeeting("recording", "assigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/discard`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reportedBy: randomUUID(), note: "objected" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { consentOutcome: string };
    expect(body.consentOutcome).toBe("refused_discarded");
  });

  it("DiscardMeeting: responds 409 once bot_status is completed", async () => {
    const meetingId = await seedMeeting("completed", "assigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/discard`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reportedBy: randomUUID() }),
    });
    expect(res.status).toBe(409);
  });

  it("UploadTranscript: POST /meetings/:id/transcript creates a Transcript for an assigned Meeting", async () => {
    const meetingId = await seedMeeting("scheduled", "assigned");
    const content = Buffer.from("Alice: Hello everyone", "utf8").toString("base64");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/transcript`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contentBase64: content }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { outcome: string; transcript: { qualityFlag: string } };
    expect(body.outcome).toBe("created");
    expect(body.transcript.qualityFlag).toBe("none");
  });

  it("UploadTranscript: a second upload for the same Meeting responds with outcome 'replaced'", async () => {
    const meetingId = await seedMeeting("scheduled", "assigned");
    const upload = (content: string) =>
      fetch(`${baseUrl}/meetings/${meetingId}/transcript`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contentBase64: Buffer.from(content, "utf8").toString("base64") }),
      });

    const first = await upload("First upload");
    expect(((await first.json()) as { outcome: string }).outcome).toBe("created");

    const second = await upload("Second upload");
    expect(second.status).toBe(200);
    const body = (await second.json()) as { outcome: string };
    expect(body.outcome).toBe("replaced");
  });

  it("UploadTranscript: responds 422 for an unassigned Meeting with no projectId", async () => {
    const meetingId = await seedMeeting("scheduled", "unassigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/transcript`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contentBase64: Buffer.from("Hello", "utf8").toString("base64") }),
    });
    expect(res.status).toBe(422);
  });

  it("UploadTranscript: responds 422 for an unassigned Meeting whose Project has no Playbook", async () => {
    const meetingId = await seedMeeting("scheduled", "unassigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/transcript`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contentBase64: Buffer.from("Hello", "utf8").toString("base64"),
        projectId: PROJECT_WITHOUT_PLAYBOOK_ID,
      }),
    });
    expect(res.status).toBe(422);
  });

  it("UploadTranscript: commits assignment and Transcript together for an unassigned Meeting with a valid Project", async () => {
    const meetingId = await seedMeeting("scheduled", "unassigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/transcript`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contentBase64: Buffer.from("Hello", "utf8").toString("base64"),
        projectId: PROJECT_WITH_PLAYBOOK_ID,
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { outcome: string };
    expect(body.outcome).toBe("created");
  });

  it("UploadTranscript: responds 400 for an empty file", async () => {
    const meetingId = await seedMeeting("scheduled", "assigned");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/transcript`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contentBase64: "" }),
    });
    expect(res.status).toBe(400);
  });

  it("UploadTranscript: responds 400 for a binary file", async () => {
    const meetingId = await seedMeeting("scheduled", "assigned");
    const binary = Buffer.from([0x00, 0xff, 0xfe, 0x00, 0x89, 0x50, 0x4e, 0x47]).toString("base64");
    const res = await fetch(`${baseUrl}/meetings/${meetingId}/transcript`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contentBase64: binary }),
    });
    expect(res.status).toBe(400);
  });

  it("UploadTranscript: responds 404 for an unknown Meeting", async () => {
    const res = await fetch(`${baseUrl}/meetings/${randomUUID()}/transcript`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contentBase64: Buffer.from("Hello", "utf8").toString("base64") }),
    });
    expect(res.status).toBe(404);
  });
});
