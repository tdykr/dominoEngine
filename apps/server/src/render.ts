import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Browser } from "playwright";
import type { ImpactEvent } from "../../../packages/physics/src/simulation";
import { videoSize, type Project } from "../../../packages/shared-types/src/project";
import { chooseEncoder, codecArgs, runFFmpeg } from "./ffmpeg";
import { writeCollisionWave } from "./wave";

export const output = resolve("output");
export type Stage = "preparing" | "simulating" | "rendering" | "mixing" | "encoding" | "complete" | "cancelled" | "failed";
export type VideoFile = { id: string; projectId: string; projectName: string; created: string; duration: number; width: number; height: number; fps: number; bytes: number };
export type JobState = {
  id: string; projectName: string; stage: Stage; frames: number; total: number; percent: number;
  elapsed: number; eta: number | null; logs: string[]; file?: VideoFile; error?: string;
};

type Job = { state: JobState; abort: AbortController; started: number; renderStart: number };
type CaptureDriver = { probe: (limit: number) => Promise<number>; frame: (time: number) => void; impacts: () => ImpactEvent[] };
const jobs = new Map<string, Job>();
const settled = new Set<Stage>(["complete", "failed", "cancelled"]);
export const videoPath = (id: string) => join(output, id + ".mp4");

function log(job: Job, message: string) {
  job.state.logs.push(message);
  if (job.state.logs.length > 80) job.state.logs.shift();
}

function stage(job: Job, next: Stage, percent: number, description: string) {
  job.state.elapsed = (performance.now() - job.started) / 1000;
  job.state.stage = next;
  job.state.percent = percent;
  log(job, description);
}

async function browserInstance() {
  const custom = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  const installed = [
    chromium.executablePath(),
    process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
    process.env["PROGRAMFILES(X86)"] && join(process.env["PROGRAMFILES(X86)"], "Microsoft", "Edge", "Application", "msedge.exe"),
  ];
  const executablePath = custom ? resolve(custom) : installed.find((candidate): candidate is string => !!candidate && existsSync(candidate));
  return chromium.launch({
    headless: true, executablePath,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-dev-shm-usage"],
  });
}

async function render(job: Job, project: Project, origin: string) {
  const signal = job.abort.signal;
  let tmp = "";
  let browser: Browser | undefined;
  let encoder: ReturnType<typeof runFFmpeg> | undefined;
  const stop = () => {
    encoder?.cancel();
    void browser?.close().catch(() => undefined);
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    await mkdir(output, { recursive: true });
    tmp = await mkdtemp(join(output, ".render-"));
    const codec = await chooseEncoder(project.export, signal, message => log(job, message));
    signal.throwIfAborted();
    log(job, "Encoder: " + codec);
    const { width, height } = videoSize(project.export);
    const { fps, duration, mode, trimStart, trimEnd, hold } = project.export;
    browser = await browserInstance();
    signal.throwIfAborted();
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.on("pageerror", error => log(job, "Render page: " + error.message));
    page.setDefaultTimeout(30000);
    await page.goto(origin + "/?render=1", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof (window as Window & { dominoBoot?: unknown }).dominoBoot === "function");
    await Promise.race([
      page.evaluate(async config => {
        await (window as Window & { dominoBoot: (data: unknown) => Promise<void> }).dominoBoot(config);
      }, project),
      page.waitForEvent("pageerror", { timeout: 30000 }).then(error => { throw error; }),
    ]);
    stage(job, "simulating", 5, "Preparing fixed-timestep simulation.");
    const end = mode === "auto" ? await page.evaluate(limit =>
      (window as Window & { dominoRender: CaptureDriver }).dominoRender.probe(limit), duration) : duration;
    signal.throwIfAborted();
    const finish = Math.min(trimEnd ?? end, end);
    if (finish <= trimStart) throw new Error("The trim starts after the simulated sequence ends.");
    const frameCount = Math.ceil((finish - trimStart + hold) * fps - 1e-8);
    const outputDuration = frameCount / fps;
    job.state.total = frameCount;
    const visual = join(tmp, "picture.mp4");
    const wave = join(tmp, "impact.wav");
    const movie = join(tmp, "complete.mp4");
    job.renderStart = performance.now();
    stage(job, "rendering", 8, "Rendering " + frameCount + " frames at " + width + " × " + height + ".");
    encoder = runFFmpeg([
      "-f", "image2pipe", "-framerate", String(fps), "-vcodec", "mjpeg", "-i", "pipe:0",
      "-an", "-vf", "scale=in_range=pc:out_range=tv,format=yuv420p", "-color_range", "tv",
      ...codecArgs(codec, project.export), visual,
    ], signal, message => log(job, message));
    for (let index = 0; index < frameCount; index++) {
      signal.throwIfAborted();
      const time = Math.min(finish, trimStart + index / fps);
      const jpeg = await page.evaluate(({ time, width, height }) => {
        (window as Window & { dominoRender: CaptureDriver }).dominoRender.frame(time);
        const canvas = document.querySelector("canvas");
        if (!canvas || canvas.width !== width || canvas.height !== height) throw new Error("Unexpected render canvas size.");
        return canvas.toDataURL("image/jpeg", 0.94);
      }, { time, width, height });
      const prefix = "data:image/jpeg;base64,";
      if (!jpeg.startsWith(prefix)) throw new Error("Chromium did not return a JPEG frame.");
      await encoder.frame(Buffer.from(jpeg.slice(prefix.length), "base64"));
      job.state.frames = index + 1;
      job.state.percent = 8 + Math.floor((index + 1) / frameCount * 82);
    }
    const impacts = await page.evaluate(end => {
      const driver = (window as Window & { dominoRender: CaptureDriver }).dominoRender;
      driver.frame(end);
      return driver.impacts();
    }, finish);
    await browser.close();
    browser = undefined;
    encoder.finish();
    await encoder.done;
    stage(job, "mixing", 93, "Mixing " + impacts.length + " recorded physics impacts.");
    await writeCollisionWave(wave, impacts, project.audio, trimStart, finish, outputDuration);
    signal.throwIfAborted();
    stage(job, "encoding", 97, "Muxing H.264 and AAC into MP4.");
    encoder = runFFmpeg(["-i", visual, "-i", wave, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", movie], signal, message => log(job, message));
    encoder.finish();
    await encoder.done;
    signal.throwIfAborted();
    const bytes = (await stat(movie)).size;
    const created = new Date().toISOString();
    const file = { id: job.state.id, projectId: project.id, projectName: project.name, duration: outputDuration, created, width, height, fps, bytes };
    await writeFile(join(tmp, "meta.json"), JSON.stringify(file));
    await rename(join(tmp, "meta.json"), join(output, file.id + ".json"));
    await rename(movie, videoPath(file.id));
    job.state.file = file;
    stage(job, "complete", 100, "Export saved to the local output folder.");
  } catch (error) {
    if (signal.aborted) stage(job, "cancelled", job.state.percent, "Export cancelled.");
    else {
      job.state.error = error instanceof Error ? error.message : String(error);
      stage(job, "failed", job.state.percent, job.state.error);
    }
  } finally {
    stop();
    signal.removeEventListener("abort", stop);
    await browser?.close().catch(() => undefined);
    await encoder?.done.catch(() => undefined);
    if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function startExport(project: Project, origin: string) {
  if ([...jobs.values()].some(job => !settled.has(job.state.stage))) return undefined;
  if (jobs.size >= 30) {
    const first = jobs.keys().next().value;
    if (first) jobs.delete(first);
  }
  const id = crypto.randomUUID();
  const state: JobState = { id, projectName: project.name, stage: "preparing", frames: 0, total: 0, percent: 0, elapsed: 0, eta: null, logs: ["Project configuration validated."] };
  const job = { state, abort: new AbortController(), started: performance.now(), renderStart: 0 };
  jobs.set(id, job);
  void render(job, project, origin);
  return state;
}

export function getExport(id: string) {
  const job = jobs.get(id);
  if (!job) return undefined;
  const now = performance.now();
  if (!settled.has(job.state.stage)) job.state.elapsed = (now - job.started) / 1000;
  job.state.eta = job.state.stage === "rendering" && job.state.frames > 0
    ? (now - job.renderStart) / 1000 * (job.state.total - job.state.frames) / job.state.frames
    : null;
  return job.state;
}

export function cancelExport(id: string) {
  const job = jobs.get(id);
  if (!job || settled.has(job.state.stage)) return false;
  job.abort.abort();
  return true;
}

export async function videos() {
  await mkdir(output, { recursive: true });
  const files = (await readdir(output)).filter(name => /^[0-9a-f-]{36}\.json$/.test(name));
  const result: VideoFile[] = [];
  await Promise.all(files.map(async name => {
    try {
      const file = JSON.parse(await readFile(join(output, name), "utf8")) as VideoFile;
      if (file.id === name.slice(0, -5) && existsSync(videoPath(file.id))) result.push(file);
    } catch { /* Invalid index files do not affect other exports. */ }
  }));
  return result.sort((a, b) => b.created.localeCompare(a.created));
}
