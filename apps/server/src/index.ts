import { spawn } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { layoutProject } from "../../../packages/core/src/placement";
import { projectSchema } from "../../../packages/shared-types/src/project";
import { cancelExport, getExport, output, queueExports, startExport, videoPath, videos } from "./render";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const dist = resolve(root, "dist");
const basePort = Number(process.env.DOMINO_PORT ?? "5173");
if (!Number.isInteger(basePort) || basePort < 1024 || basePort > 65535) throw new Error("DOMINO_PORT must be between 1024 and 65535.");
const origin = "http://127.0.0.1:" + basePort;
const origins = new Set([origin, "http://localhost:" + basePort]);
const hosts = new Set([...origins].map(value => new URL(value).host));
const dev = process.argv.includes("--dev");
const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".wasm": "application/wasm",
};

function json(response: ServerResponse, status: number, content: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(content));
}

async function body(request: IncomingMessage) {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new Error("Expected JSON.");
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const data = Buffer.from(chunk);
    bytes += data.length;
    if (bytes > 8 * 1024 * 1024) throw new Error("Project exceeds the 8 MiB export request limit.");
    chunks.push(data);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

async function stream(response: ServerResponse, request: IncomingMessage, path: string, type: string, download = false) {
  const info = await stat(path);
  if (!info.isFile()) return json(response, 404, { error: "File not found." });
  const range = request.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0;
  let end = info.size - 1;
  const headers: Record<string, string | number> = { "Content-Type": type, "Accept-Ranges": "bytes" };
  if (download) headers["Content-Disposition"] = "attachment; filename=domino-studio.mp4";
  if (range) {
    start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
    if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= info.size) {
      response.writeHead(416, { "Content-Range": "bytes */" + info.size });
      response.end();
      return;
    }
    headers["Content-Range"] = "bytes " + start + "-" + end + "/" + info.size;
  }
  response.writeHead(range ? 206 : 200, { ...headers, "Content-Length": Math.max(0, end - start + 1) });
  if (request.method === "HEAD" || info.size === 0) return response.end();
  const file = createReadStream(path, { start, end });
  file.on("error", error => response.destroy(error));
  response.on("close", () => file.destroy());
  file.pipe(response);
}

function exportProject(input: unknown) {
  const parsed = projectSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(issue.path.join(".") + " — " + issue.message);
  }
  const project = parsed.data;
  const layout = layoutProject(project, false);
  if (!layout.dominoes.length || layout.invalid.length) throw new Error(layout.invalid[0] ?? "Add dominoes before exporting.");
  if (project.simulation.trigger === "manual") throw new Error("Select a first-domino, all-tracks, or delayed trigger for offline export.");
  return project;
}

async function api(request: IncomingMessage, response: ServerResponse, url: URL) {
  const method = request.method;
  const path = url.pathname;
  if (path === "/api/health" && method === "GET") return json(response, 200, { ready: true });
  if (path === "/api/videos" && method === "GET") return json(response, 200, await videos());
  if (path === "/api/output/open" && method === "POST") {
    await mkdir(output, { recursive: true });
    if (process.platform !== "win32") return json(response, 400, { error: "Output folder: " + output });
    const explorer = spawn("explorer.exe", [output], { detached: true, stdio: "ignore", windowsHide: false });
    explorer.on("error", () => undefined);
    explorer.unref();
    return json(response, 200, { path: output });
  }
  if (path === "/api/exports" && method === "POST") {
    try {
      const project = exportProject(await body(request));
      const job = startExport(project, origin);
      return job ? json(response, 202, job) : json(response, 409, { error: "An export is already running." });
    }
    catch (error) { return json(response, 400, { error: error instanceof Error ? error.message : "Invalid JSON." }); }
  }
  if (path === "/api/exports/batch" && method === "POST") {
    try {
      const input = await body(request);
      if (!Array.isArray(input) || input.length < 1 || input.length > 6) throw new Error("Choose one to six project files.");
      const projects = input.map((entry, index) => {
        try { return exportProject(entry); }
        catch (error) { throw new Error("Project " + (index + 1) + " — " + (error instanceof Error ? error.message : String(error))); }
      });
      const batch = queueExports(projects, origin);
      return batch ? json(response, 202, batch) : json(response, 409, { error: "The export queue is full." });
    } catch (error) {
      return json(response, 400, { error: error instanceof Error ? error.message : "Invalid batch." });
    }
  }
  const jobId = path.match(/^\/api\/exports\/([a-f0-9-]{36})$/i)?.[1];
  if (jobId) {
    if (method === "GET") {
      const job = getExport(jobId);
      return job ? json(response, 200, job) : json(response, 404, { error: "Export not found." });
    }
    if (method === "DELETE") return json(response, cancelExport(jobId) ? 200 : 409, { cancelled: getExport(jobId)?.stage === "cancelled", requested: true });
  }
  const videoId = path.match(/^\/api\/videos\/([a-f0-9-]{36})$/i)?.[1];
  if (videoId && (method === "GET" || method === "HEAD")) {
    const file = videoPath(videoId);
    if (existsSync(file)) return stream(response, request, file, "video/mp4", url.searchParams.get("download") === "1");
  }
  json(response, 404, { error: "Route not found." });
}

const server = createServer();
const vite = dev ? await (await import("vite")).createServer({ server: { middlewareMode: true, hmr: { server } }, appType: "spa" }) : null;
if (!vite && !existsSync(resolve(dist, "index.html"))) throw new Error("Build the web app before starting. Run npm run build, then npm start.");

server.on("request", async (request, response) => {
  try {
    if (!request.headers.host || !hosts.has(request.headers.host)) return json(response, 403, { error: "Use the local server URL." });
    const caller = request.headers.origin;
    const sameSite = request.headers["sec-fetch-site"];
    if ((caller && !origins.has(caller)) || sameSite === "cross-site") return json(response, 403, { error: "Cross-site access is disabled." });
    const url = new URL(request.url ?? "/", origin);
    if (url.pathname.startsWith("/api/")) return await api(request, response, url);
    if (vite) return vite.middlewares(request, response);
    if (request.method !== "GET" && request.method !== "HEAD") return json(response, 405, { error: "Method not allowed." });
    const path = url.pathname === "/" ? resolve(dist, "index.html") : resolve(dist, "." + decodeURIComponent(url.pathname));
    if (!path.startsWith(dist + sep) || !existsSync(path)) return json(response, 404, { error: "File not found." });
    await stream(response, request, path, mime[extname(path)] ?? "application/octet-stream");
  } catch (error) {
    if (response.headersSent) response.destroy();
    else json(response, 500, { error: error instanceof Error ? error.message : "Unexpected server error." });
  }
});

server.listen(basePort, "127.0.0.1", () => console.log("Domino Studio at " + origin));
