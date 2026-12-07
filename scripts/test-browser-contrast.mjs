import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
const files = new Set(["/terms.html", "/styles.css", "/app/styles.css", "/app/app.html", "/app/auth.html", "/app/account.html"]);
const { promise: result, resolve, reject } = Promise.withResolvers();
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === "/result" && request.method === "POST") {
      let message = "";
      for await (const chunk of request) message += chunk;
      response.end();
      resolve(JSON.parse(message));
      return;
    }
    if (path !== "/" && !files.has(path)) { response.writeHead(404).end(); return; }
    const file = path === "/" ? "tests/browser/site-contrast.html" : path.slice(1);
    let content = await readFile(new URL(file, root), "utf8");
    // Render production markup and CSS without starting an account or contacting the backend.
    if (path !== "/" && path.endsWith(".html")) content = content.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
    response.setHeader("Content-Type", path.endsWith(".css") ? "text/css" : "text/html");
    response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; img-src 'none'");
    response.end(content);
  } catch (error) { response.writeHead(500).end(); reject(error); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const profile = await mkdtemp(join(tmpdir(), "mealdaddy-contrast-"));
const args = ["--headless", "--disable-gpu", "--no-first-run", "--disable-background-networking", "--disable-dev-shm-usage",
  "--user-data-dir=" + profile, "http://127.0.0.1:" + server.address().port];
if (process.env.CHROME_NO_SANDBOX === "1") args.unshift("--no-sandbox");
const chrome = spawn(process.env.CHROME_BIN || "google-chrome", args, { stdio: "ignore" });
chrome.once("error", reject);
chrome.once("exit", (code, signal) => reject(Error("Browser exited before reporting results: " + (signal || code))));
const timeout = setTimeout(() => reject(Error("Timed out waiting for contrast checks")), 30000);
try {
  const { checks, failures } = await result;
  assert.ok(checks > 0);
  assert.deepEqual(failures, []);
  console.log(checks + " browser contrast regression checks passed.");
} finally {
  clearTimeout(timeout);
  chrome.kill();
  server.closeAllConnections();
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
