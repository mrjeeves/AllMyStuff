// A minimal real HTTP service for the Apps example. No libraries or network dependencies.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function studioClock(port = 5489) {
  const html = readFileSync(new URL("./index.html", import.meta.url));
  return createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "X-AMS-App": "studio.clock",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      "Cache-Control": "no-store",
    });
    response.end(html);
  }).listen(port, "127.0.0.1");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  studioClock().once("listening", () => console.log("Studio clock at http://127.0.0.1:5489/"));
}
