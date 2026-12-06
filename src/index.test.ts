import { describe, expect, it, afterAll, beforeAll } from "vitest";
import { createApp } from "./index.js";
import type { Server } from "node:http";

describe("health check", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createApp();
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
