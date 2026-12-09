import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { mediaTool } from "../../apps/server/src/ffmpeg";
import { createTrack, newProject } from "../../packages/core/src/projects";

test("changes the Rainbow Spiral layers and restores them from a saved project", async ({ page }) => {
  await page.goto("/");
  const layers = page.getByRole("spinbutton", { name: "Spiral layers" });
  const anchors = page.getByTestId("track-anchor");
  await expect(layers).toHaveValue("3");
  await expect(anchors).toHaveCount(127);
  await layers.fill("5");
  await layers.press("Enter");
  await expect(layers).toHaveValue("5");
  await expect(anchors).toHaveCount(211);
  await expect(page.getByTestId("simulation-total")).toHaveText("500");
  await expect(page.getByText("2.50 cm", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(layers).toHaveValue("3");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(layers).toHaveValue("5");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Project saved locally.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(layers).toHaveValue("5");
  await expect(anchors).toHaveCount(211);
});

test("zooms the map around the pointer and supports buttons and keyboard", async ({ page }) => {
  await page.goto("/");
  const canvas = page.getByTestId("track-editor");
  const controls = page.getByRole("group", { name: "Map zoom" });
  await expect(page.getByTestId("generated-count")).toHaveText("500");
  await controls.getByTitle("Fit tracks (0)").click();

  const readView = async () => {
    const values = (await canvas.getAttribute("viewBox"))?.split(" ").map(Number);
    if (!values || values.length !== 4) throw new Error("Map view is unavailable.");
    return values;
  };
  const [x, z, width, height] = await readView();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Map bounds are unavailable.");
  const u = 0.71, v = 0.36;
  await page.mouse.move(box.x + box.width * u, box.y + box.height * v);
  await page.mouse.wheel(0, -240);
  await expect.poll(async () => (await readView())[2]).toBeLessThan(width);
  const [nextX, nextZ, nextWidth, nextHeight] = await readView();
  expect(nextX + nextWidth * u).toBeCloseTo(x + width * u, 2);
  expect(nextZ + nextHeight * v).toBeCloseTo(z + height * v, 2);
  const cancelled = await canvas.evaluate(element => !element.dispatchEvent(new WheelEvent("wheel", {
    ctrlKey: true, deltaY: -35, cancelable: true, bubbles: true,
  })));
  expect(cancelled).toBe(true);
  await expect.poll(async () => (await readView())[2]).toBeLessThan(nextWidth);

  await controls.getByTitle("Fit tracks (0)").click();
  await expect.poll(async () => (await readView())[2]).toBeCloseTo(width, 4);
  await controls.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(async () => (await readView())[2]).toBeCloseTo(width / 1.25, 4);
  await controls.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(async () => (await readView())[2]).toBeCloseTo(width, 4);
  await canvas.press("Equal");
  await expect.poll(async () => (await readView())[2]).toBeCloseTo(width / 1.25, 4);
  await canvas.press("Minus");
  await expect.poll(async () => (await readView())[2]).toBeCloseTo(width, 4);
  await canvas.press("Equal");
  await canvas.press("Digit0");
  await expect.poll(async () => (await readView())[2]).toBeCloseTo(width, 4);
  await expect(page.getByTestId("generated-count")).toHaveText("500");
});

test("draws, edits, simulates, and restores an exact-count track", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Project name")).toHaveValue("Rainbow Spiral");
  await expect(page.getByTestId("generated-count")).toHaveText("500");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByLabel("Project name")).toHaveValue("Untitled Project");
  await page.getByTestId("draw-freehand").click();
  const canvas = await page.getByTestId("track-editor").boundingBox();
  if (!canvas) throw new Error("Track drawing surface is unavailable.");
  const x = canvas.x + canvas.width * 0.09;
  const z = canvas.y + canvas.height * 0.37;
  await page.mouse.move(x, z);
  await page.mouse.down();
  for (let i = 1; i <= 32; i++) {
    await page.mouse.move(x + canvas.width * 0.8 * i / 32, z + Math.sin(i / 32 * Math.PI) * canvas.height * 0.14);
  }
  await page.mouse.up();
  await page.getByLabel("Mode", { exact: true }).selectOption("count");
  const count = page.getByTestId("domino-count");
  await count.fill("100");
  await count.press("Enter");
  await expect(page.getByTestId("generated-count")).toHaveText("100");
  await page.getByTestId("draw-select").click();
  const anchor = await page.getByTestId("track-anchor").first().boundingBox();
  if (!anchor) throw new Error("Track anchor is unavailable.");
  await page.mouse.move(anchor.x + anchor.width / 2, anchor.y + anchor.height / 2);
  await page.mouse.down();
  await page.mouse.move(anchor.x + anchor.width / 2 + 24, anchor.y + anchor.height / 2 + 18, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId("generated-count")).toHaveText("100");
  await page.getByLabel("Pattern").selectOption("gradient");
  await page.getByTestId("play-simulation").click();
  await expect(page.getByTestId("simulation-time")).not.toHaveText("0.00 s");
  await page.getByRole("button", { name: "Pause simulation" }).click();
  const paused = await page.getByTestId("simulation-time").textContent();
  await page.waitForTimeout(280);
  await expect(page.getByTestId("simulation-time")).toHaveText(paused ?? "");
  await page.getByRole("button", { name: "Play simulation" }).click();
  await expect(page.getByTestId("simulation-time")).not.toHaveText(paused ?? "");
  await page.getByRole("button", { name: "Reset simulation" }).click();
  await expect(page.getByTestId("simulation-time")).toHaveText("0.00 s");
  await expect(page.getByTestId("fallen-count")).toHaveText("0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Project saved locally.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("generated-count")).toHaveText("100");
  await expect(page.getByLabel("Pattern")).toHaveValue("gradient");
  await count.fill("500");
  await count.press("Enter");
  await expect(page.getByTestId("generated-count")).toHaveText("500");
  await expect(page.getByTestId("simulation-total")).toHaveText("500");
});

test("renders an audible vertical H.264 and AAC MP4 through the UI", async ({ page, request }, testInfo) => {
  const project = newProject("Known-good MP4 test");
  project.tracks = [createTrack([{ x: -0.2, z: -0.28 }, { x: 0.18, z: 0.15 }], "Physics fixture", { mode: "count", count: 24 })];
  project.export = { ...project.export, mode: "manual", duration: 1.5, hold: 0.1, preset: "ultrafast" };
  project.look.quality = "low";
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "test.domino.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(project)) });
  await expect(page.getByLabel("Project name")).toHaveValue(project.name);
  await page.getByRole("button", { name: "Export Video" }).click();
  await page.getByRole("button", { name: "Render MP4" }).click();
  await expect(page.getByTestId("export-status")).toContainText("Export complete", { timeout: 200000 });
  const download = page.getByRole("link", { name: "Download MP4" });
  const href = await download.getAttribute("href");
  const result = await request.get(href ?? "");
  expect(result.ok()).toBe(true);
  expect(result.headers()["content-type"]).toBe("video/mp4");
  const file = testInfo.outputPath("acceptance.mp4");
  const downloadEvent = page.waitForEvent("download");
  await download.click();
  await (await downloadEvent).saveAs(file);
  const execute = promisify(execFile);
  const { stdout } = await execute(mediaTool("ffprobe"), ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]);
  const details = JSON.parse(stdout) as {
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; avg_frame_rate: string; pix_fmt?: string }[];
    format: { duration: string };
  };
  expect(details.streams.find(stream => stream.codec_type === "video")).toMatchObject({
    codec_name: "h264", width: 1080, height: 1920, avg_frame_rate: "30/1", pix_fmt: "yuv420p",
  });
  expect(details.streams.find(stream => stream.codec_type === "audio")?.codec_name).toBe("aac");
  expect(Number(details.format.duration)).toBeCloseTo(1.6, 1);
  const { stderr } = await execute(mediaTool("ffmpeg"), ["-hide_banner", "-i", file, "-vn", "-af", "volumedetect", "-f", "null", "-"]);
  expect(Number(stderr.match(/max_volume: (-?[\d.]+)/)?.[1])).toBeGreaterThan(-50);
});
