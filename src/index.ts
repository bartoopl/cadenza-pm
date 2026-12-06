import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { config } from "./config.js";

export function createApp() {
  return createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
}

/* c8 ignore start */
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(config.port, () => {
    console.log(`Cadenza listening on port ${config.port}`);
  });
}
/* c8 ignore stop */
