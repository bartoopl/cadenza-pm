import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { config } from "./config.js";
import { pool, type PoolLike, type Queryable } from "./db.js";
import { GoogleCalendarAdapter } from "./meetings/calendar-adapter.google.js";
import type { CalendarAdapter } from "./meetings/calendar-adapter.js";
import { ConsentService } from "./meetings/consent.service.js";
import type { MeetingBotAdapter } from "./meetings/meeting-bot-adapter.js";
import { VexaMeetingBotAdapter } from "./meetings/meeting-bot-adapter.vexa.js";
import {
  DiscardNotAllowedError,
  MeetingNotFoundError,
  MeetingService,
  PlaybookRequiredError,
} from "./meetings/meeting.service.js";
import { AlwaysHasPlaybookLookup, type PlaybookLookup } from "./meetings/playbook-lookup.js";
import {
  EmptyTranscriptFileError,
  ProjectAssignmentRequiredError,
  TranscriptUploadService,
  UnsupportedTranscriptFormatError,
} from "./meetings/transcript-upload.service.js";

export interface AppDependencies {
  db?: PoolLike & Queryable;
  calendarAdapter?: CalendarAdapter;
  botAdapter?: MeetingBotAdapter;
  playbookLookup?: PlaybookLookup;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class InvalidRequestError extends Error {}

function requireUuid(value: string, fieldName: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new InvalidRequestError(`${fieldName} must be a UUID`);
  }
  return value;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new SyntaxError("Invalid JSON body");
  }
}

export function createApp(deps: AppDependencies = {}) {
  const db = deps.db ?? pool;
  const calendarAdapter = deps.calendarAdapter ?? new GoogleCalendarAdapter();
  const botAdapter = deps.botAdapter ?? new VexaMeetingBotAdapter();
  // Project/Playbook persistence doesn't exist yet in this repo (see
  // src/meetings/playbook-lookup.ts) — defaults to "every project has a
  // Playbook" until that spec ships a real lookup.
  const playbookLookup = deps.playbookLookup ?? new AlwaysHasPlaybookLookup();

  const meetingService = new MeetingService(db, calendarAdapter, botAdapter, playbookLookup);
  const consentService = new ConsentService(db, botAdapter);
  const transcriptUploadService = new TranscriptUploadService(db, playbookLookup);

  return createServer((req, res) => {
    void handleRequest(req, res, { meetingService, consentService, transcriptUploadService });
  });
}

interface Services {
  meetingService: MeetingService;
  consentService: ConsentService;
  transcriptUploadService: TranscriptUploadService;
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  { meetingService, consentService, transcriptUploadService }: Services,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const method = req.method ?? "GET";

  try {
    if (method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, { status: "ok" });
      return;
    }

    if (method === "POST" && url.pathname === "/calendar/connect") {
      const body = await readJsonBody(req);
      const oauthCode = String(body["oauthCode"] ?? "");
      const result = await meetingService.connectCalendar(oauthCode);
      sendJson(res, 200, result);
      return;
    }

    const assignMatch = /^\/meetings\/([^/]+)\/assign$/.exec(url.pathname);
    if (method === "POST" && assignMatch) {
      const body = await readJsonBody(req);
      const meetingId = requireUuid(assignMatch[1] as string, "meeting id");
      const projectId = requireUuid(String(body["projectId"] ?? ""), "projectId");
      const meeting = await meetingService.assignMeeting(meetingId, projectId);
      sendJson(res, 200, meeting);
      return;
    }

    const ignoreMatch = /^\/meetings\/([^/]+)\/ignore$/.exec(url.pathname);
    if (method === "POST" && ignoreMatch) {
      const meetingId = requireUuid(ignoreMatch[1] as string, "meeting id");
      const meeting = await meetingService.ignoreMeeting(meetingId);
      sendJson(res, 200, meeting);
      return;
    }

    const discardMatch = /^\/meetings\/([^/]+)\/discard$/.exec(url.pathname);
    if (method === "POST" && discardMatch) {
      const body = await readJsonBody(req);
      const meetingId = requireUuid(discardMatch[1] as string, "meeting id");
      const reportedBy = requireUuid(String(body["reportedBy"] ?? ""), "reportedBy");
      const note = typeof body["note"] === "string" ? (body["note"] as string) : undefined;
      const meeting = await consentService.discardMeeting(meetingId, { reportedBy, note }, new Date());
      sendJson(res, 200, meeting);
      return;
    }

    const uploadMatch = /^\/meetings\/([^/]+)\/transcript$/.exec(url.pathname);
    if (method === "POST" && uploadMatch) {
      const body = await readJsonBody(req);
      const meetingId = requireUuid(uploadMatch[1] as string, "meeting id");
      const contentBase64 = body["contentBase64"];
      if (typeof contentBase64 !== "string" || contentBase64.length === 0) {
        throw new InvalidRequestError("contentBase64 is required");
      }
      const rawProjectId = body["projectId"];
      const projectId =
        typeof rawProjectId === "string" ? requireUuid(rawProjectId, "projectId") : undefined;
      const content = Buffer.from(contentBase64, "base64");
      const result = await transcriptUploadService.uploadTranscript(meetingId, { content, projectId });
      sendJson(res, 200, { transcript: result.transcript, outcome: result.outcome });
      return;
    }

    res.writeHead(404);
    res.end();
  } catch (err) {
    if (err instanceof SyntaxError || err instanceof InvalidRequestError) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    if (err instanceof MeetingNotFoundError) {
      sendJson(res, 404, { error: err.message });
      return;
    }
    if (err instanceof PlaybookRequiredError) {
      sendJson(res, 422, { error: err.message });
      return;
    }
    if (err instanceof DiscardNotAllowedError) {
      sendJson(res, 409, { error: err.message });
      return;
    }
    if (err instanceof ProjectAssignmentRequiredError) {
      sendJson(res, 422, { error: err.message });
      return;
    }
    if (err instanceof EmptyTranscriptFileError || err instanceof UnsupportedTranscriptFormatError) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    sendJson(res, 500, { error: "Internal server error" });
  }
}

/* c8 ignore start */
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(config.port, () => {
    console.log(`Cadenza listening on port ${config.port}`);
  });
}
/* c8 ignore stop */
