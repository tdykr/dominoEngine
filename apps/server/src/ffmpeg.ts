import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { ExportSettings } from "../../../packages/shared-types/src/project";

const execute = promisify(execFile);
const executable = (name: string) => process.platform === "win32" ? name + ".exe" : name;

export function mediaTool(name: "ffmpeg" | "ffprobe") {
  const provided = process.env[name.toUpperCase() + "_PATH"];
  if (provided) return resolve(provided);
  const bundled = resolve(".tools", "ffmpeg", "bin", executable(name));
  return existsSync(bundled) ? bundled : executable(name);
}

export async function mediaVersion(name: "ffmpeg" | "ffprobe", signal?: AbortSignal) {
  try {
    const result = await execute(mediaTool(name), ["-version"], { timeout: 7000, windowsHide: true, signal });
    return result.stdout.split(/\r?\n/)[0];
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(name + " is unavailable. Run setup.ps1 or provide " + name.toUpperCase() + "_PATH.");
  }
}

const encoders = { nvenc: "h264_nvenc", qsv: "h264_qsv", amf: "h264_amf" } as const;

export async function chooseEncoder(settings: ExportSettings, signal: AbortSignal, log: (message: string) => void) {
  await mediaVersion("ffmpeg", signal);
  if (settings.encoder !== "cpu") {
    const { stdout } = await execute(mediaTool("ffmpeg"), ["-hide_banner", "-encoders"], { windowsHide: true, signal, timeout: 8000 });
    const candidates = settings.encoder === "auto" ? Object.values(encoders) : [encoders[settings.encoder as keyof typeof encoders]];
    for (const encoder of candidates) {
      if (!stdout.includes(encoder)) continue;
      try {
        await execute(mediaTool("ffmpeg"), ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
          "color=size=256x256:rate=30:duration=0.15", "-vf", "format=yuv420p", "-c:v", encoder, "-f", "null", "-"],
          { timeout: 10000, windowsHide: true, signal });
        return encoder;
      } catch (error) {
        if (signal.aborted) throw error;
        log(encoder + " is unavailable on this machine.");
      }
    }
    log("Using software H.264 encoding.");
  }
  return "libx264";
}

export function codecArgs(encoder: string, settings: ExportSettings) {
  const args = ["-c:v", encoder];
  if (encoder === "libx264") args.push("-preset", settings.preset, "-crf", String(settings.crf));
  if (encoder === "h264_nvenc") args.push("-preset", "p4", "-rc", "vbr", "-cq", String(settings.crf));
  if (encoder === "h264_qsv") args.push("-global_quality", String(settings.crf));
  if (encoder === "h264_amf") args.push("-rc", "cqp", "-qp_i", String(settings.crf), "-qp_p", String(settings.crf));
  return [...args, "-pix_fmt", "yuv420p"];
}

export function runFFmpeg(args: string[], signal: AbortSignal, log: (message: string) => void) {
  const child = spawn(mediaTool("ffmpeg"), ["-hide_banner", "-loglevel", "warning", "-y", ...args], {
    windowsHide: true, signal, stdio: ["pipe", "pipe", "pipe"],
  });
  let lastError = "";
  child.stdout.resume();
  child.stderr.on("data", (data: Buffer) => {
    lastError = data.toString("utf8").trim().slice(-1500);
    if (lastError) log(lastError);
  });
  child.stdin.on("error", () => undefined);
  const done = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve() : reject(new Error(lastError || "FFmpeg exited with status " + code)));
  });
  void done.catch(() => undefined);
  return {
    done,
    frame: (bytes: Buffer) => new Promise<void>((resolve, reject) => child.stdin.write(bytes, error => error ? reject(error) : resolve())),
    finish: () => child.stdin.end(),
    cancel: () => { if (child.exitCode === null) child.kill(); },
  };
}
