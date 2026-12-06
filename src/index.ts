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
import { FakePlaybookLookup, type PlaybookLookup } from "./meetings/playbook-lookup.js";

export interface AppDependencies {
  db?: PoolLike & Queryable;
  calendarAdapter?: CalendarAdapter;
  botAdapter?: MeetingBotAdapter;
  playbookLookup?: PlaybookLookup;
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
  const playbookLookup = deps.playbookLookup ?? new FakePlaybookLookup();

  const meetingService = new MeetingService(db, calendarAdapter, botAdapter, playbookLookup);
  const consentService = new ConsentService(db, botAdapter);

  return createServer((req, res) => {
    void handleRequest(req, res, { meetingService, consentService });
  });
}

interface Services {
  meetingService: MeetingService;
  consentService: ConsentService;
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  { meetingService, consentService }: Services,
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
      const projectId = String(body["projectId"] ?? "");
      const meeting = await meetingService.assignMeeting(assignMatch[1] as string, projectId);
      sendJson(res, 200, meeting);
      return;
    }

    const ignoreMatch = /^\/meetings\/([^/]+)\/ignore$/.exec(url.pathname);
    if (method === "POST" && ignoreMatch) {
      const meeting = await meetingService.ignoreMeeting(ignoreMatch[1] as string);
      sendJson(res, 200, meeting);
      return;
    }

    const discardMatch = /^\/meetings\/([^/]+)\/discard$/.exec(url.pathname);
    if (method === "POST" && discardMatch) {
      const body = await readJsonBody(req);
      const reportedBy = String(body["reportedBy"] ?? "");
      const note = typeof body["note"] === "string" ? (body["note"] as string) : undefined;
      const meeting = await consentService.discardMeeting(
        discardMatch[1] as string,
        { reportedBy, note },
        new Date(),
      );
      sendJson(res, 200, meeting);
      return;
    }

    res.writeHead(404);
    res.end();
  } catch (err) {
    if (err instanceof SyntaxError) {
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
