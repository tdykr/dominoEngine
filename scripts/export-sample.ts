import { copyFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { JobState } from "../apps/server/src/render";
import { sampleProject } from "../packages/core/src/projects";

const origin = "http://127.0.0.1:" + Number(process.env.DOMINO_PORT ?? 5173);
const project = sampleProject("giant");
project.export = { ...project.export, mode: "manual", duration: 2.4, hold: 0.85, preset: "veryfast" };
const response = await fetch(origin + "/api/exports", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(project),
});
let job = await response.json() as JobState;
if (!response.ok) throw new Error(job.error ?? "Could not start the export.");
const started = Date.now();
let previous = "";
while (job.stage !== "complete") {
  const message = job.stage + " " + Math.floor(job.percent / 10) * 10 + "%";
  if (message !== previous) console.log(message + " (" + job.frames + "/" + job.total + ")");
  previous = message;
  if (job.stage === "failed" || job.stage === "cancelled") throw new Error(job.error ?? job.stage);
  if (Date.now() - started > 600000) throw new Error("Sample job exceeded ten minutes.");
  await new Promise(resolve => setTimeout(resolve, 850));
  const result = await fetch(origin + "/api/exports/" + job.id);
  if (!result.ok) throw new Error("Could not read the export job.");
  job = await result.json() as JobState;
}
const path = resolve("output", "giant-domino-challenge.cinematic.mp4");
await copyFile(resolve("output", job.id + ".mp4"), path);
console.log("Rendered " + job.total + " frames in " + ((Date.now() - started) / 1000).toFixed(1) + " seconds.");
console.log(path);
