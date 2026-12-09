import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { mediaTool } from "../../apps/server/src/ffmpeg";
import { layoutProject } from "../../packages/core/src/placement";
import { createTrack, newProject } from "../../packages/core/src/projects";
import { decodeProject } from "../../packages/core/src/serialization";
import type { JobState } from "../../apps/server/src/render";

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
  // Use the wheel event's integer coordinates for the world-point assertion.
  await canvas.evaluate(element => {
    element.addEventListener("wheel", event => {
      if (!(event instanceof WheelEvent)) return;
      const rect = element.getBoundingClientRect();
      element.setAttribute("data-wheel-point", JSON.stringify([
        (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height,
      ]));
    }, { once: true });
  });
  await page.mouse.move(box.x + box.width * u, box.y + box.height * v);
  await page.mouse.wheel(0, -240);
  await expect.poll(async () => (await readView())[2]).toBeLessThan(width);
  const [nextX, nextZ, nextWidth, nextHeight] = await readView();
  const [wheelX, wheelZ] = JSON.parse((await canvas.getAttribute("data-wheel-point")) ?? "[]") as number[];
  expect(nextX + nextWidth * wheelX).toBeCloseTo(x + width * wheelX, 4);
  expect(nextZ + nextHeight * wheelZ).toBeCloseTo(z + height * wheelZ, 4);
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

test("turns an uploaded image into an editable and playable domino mosaic", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Import Image", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Image to Dominoes" });
  const file = dialog.getByLabel("Image file");
  const create = dialog.getByRole("button", { name: "Create Domino Project" });
  await expect(create).toBeDisabled();
  await file.setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not a PNG") });
  await expect(dialog.getByRole("alert")).toHaveText("This image could not be opened.");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 16;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ff5500";
    context.fillRect(0, 0, 12, 8);
    context.fillStyle = "#0055ff";
    context.fillRect(12, 0, 12, 8);
    return canvas.toDataURL().split(",")[1];
  });
  await file.setInputFiles({ name: "Colored picture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(dialog.getByText("32 × 16 grid · 192 dominoes", { exact: true })).toBeVisible();
  await dialog.getByLabel("Longest side").selectOption("16");
  await expect(dialog.getByText("16 × 8 grid · 48 dominoes", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("img", { name: "Domino mosaic preview" })).toBeVisible();
  await create.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Project name")).toHaveValue("Colored picture");
  const pieces = page.getByTestId("track-editor").locator("[data-piece-id]");
  await expect(pieces).toHaveCount(48);
  await expect(pieces.first()).toHaveAttribute("fill", "#ff5500");
  await pieces.first().click();
  await page.getByLabel("Domino color", { exact: true }).fill("#22bb66");
  await expect(pieces.first()).toHaveAttribute("fill", "#22bb66");
  await page.getByRole("button", { name: "Camera", exact: true }).click();
  await expect(page.getByLabel("Camera mode")).toHaveValue("top");
  await page.getByTestId("play-simulation").click();
  await expect(page.getByTestId("fallen-count")).toHaveText("48");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Project saved locally.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(pieces).toHaveCount(48);
  await expect(pieces.first()).toHaveAttribute("fill", "#22bb66");
});

test("recolors selected tracks, individual pieces, and the entire project", async ({ page }) => {
  const project = newProject("Bulk color test");
  project.look.quality = "low";
  const first = createTrack([{ x: 0, z: 0 }, { x: 0, z: 0.275 }], "First lane",
    { mode: "count", count: 12, style: { color: "#881122", roughness: 0.45 } });
  const second = createTrack([{ x: 0.2, z: 0 }, { x: 0.2, z: 0.275 }], "Second lane", { mode: "count", count: 12 });
  const manual = createTrack([{ x: 0.4, z: 0 }, { x: 0.4, z: 0.28 }], "Hand placed", {
    mode: "manual",
    manual: [
      { id: "red-piece", position: { x: 0.4, z: 0 }, elevation: 0, rotation: 0, style: { color: "#ff0000" } },
      { id: "blue-piece", position: { x: 0.4, z: 0.28 }, elevation: 0, rotation: 0, style: { color: "#0000ff" } },
    ],
  });
  project.tracks = [first, second, manual];
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "bulk.domino.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(project)) });
  await expect(page.getByLabel("Project name")).toHaveValue(project.name);

  const readProject = async () => {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export project JSON" }).click();
    const stream = await (await download).createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk);
    return decodeProject(Buffer.concat(chunks).toString("utf8"));
  };
  const color = page.getByLabel("Bulk domino color");
  await page.getByRole("button", { name: second.name, exact: true }).click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Step forward" }).click();
  await expect(page.getByTestId("simulation-time")).not.toHaveText("0.00 s");
  const time = await page.getByTestId("simulation-time").textContent();
  await color.fill("#33aa55");
  await page.getByRole("button", { name: "Apply to selected tracks" }).click();
  const changed = (await readProject()).tracks;
  expect(changed.slice(0, 2).map(track => track.palette.colors[0])).toEqual(["#33aa55", "#33aa55"]);
  expect(changed[0].style).toEqual({ roughness: 0.45 });
  expect(changed[2].manual.map(piece => piece.style.color)).toEqual(["#ff0000", "#0000ff"]);
  await expect(page.getByTestId("simulation-time")).toHaveText(time ?? "");

  await page.locator('[data-piece-id="red-piece"]').click();
  await color.fill("#22bbcc");
  await page.getByRole("button", { name: "Apply to selected pieces" }).click();
  await expect(page.locator('[data-piece-id="red-piece"]')).toHaveAttribute("fill", "#22bbcc");
  await expect(page.locator('[data-piece-id="blue-piece"]')).toHaveAttribute("fill", "#0000ff");

  await page.getByTestId("track-editor").click({ position: { x: 12, y: 12 } });
  await expect(page.getByRole("button", { name: "Apply to selected tracks" })).toBeDisabled();
  await color.fill("#cc44aa");
  await page.getByRole("button", { name: "Apply to all" }).click();
  await expect(page.locator('[data-piece-id="blue-piece"]')).toHaveAttribute("fill", "#cc44aa");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator('[data-piece-id="blue-piece"]')).toHaveAttribute("fill", "#0000ff");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Project saved locally.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Project name")).toHaveValue(project.name);
  const { dominoes } = layoutProject(await readProject());
  expect(dominoes).toHaveLength(26);
  expect(new Set(dominoes.map(domino => domino.color))).toEqual(new Set(["#cc44aa"]));
});

test("renders an audible vertical H.264 and AAC MP4 through the UI", async ({ page, request }, testInfo) => {
  const project = newProject("Known-good MP4 test");
  project.tracks = [createTrack([{ x: -0.2, z: -0.28 }, { x: 0.18, z: 0.15 }], "Physics fixture", { mode: "count", count: 24 })];
  project.export = { ...project.export, fps: 30, mode: "manual", duration: 1.5, hold: 0.1, preset: "ultrafast" };
  project.look.quality = "low";
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "test.domino.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(project)) });
  await expect(page.getByLabel("Project name")).toHaveValue(project.name);
  await page.getByRole("button", { name: "Export Video" }).click();
  await page.getByRole("button", { name: "Render MP4" }).click();
  await expect(page.getByTestId("export-status")).toContainText("Export complete", { timeout: 200000 });
  const player = page.locator("video");
  await player.evaluate(async element => {
    const video = element as HTMLVideoElement;
    video.muted = true;
    await video.play();
  });
  await expect.poll(() => player.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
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

test("preserves a production shot independently of editor orbit and scene styling", async ({ page }, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open production camera preview" }).click();
  const picture = page.getByTestId("production-picture");
  await expect(picture.locator("canvas")).toBeVisible();
  const portrait = await picture.boundingBox();
  if (!portrait) throw new Error("The production frame did not lay out.");
  expect(portrait.width / portrait.height).toBeCloseTo(9 / 16, 2);
  const beforeOrbit = await picture.screenshot();
  await page.getByRole("button", { name: "Editor view", exact: true }).click();
  await page.getByLabel("3D view angle").selectOption("side");
  await page.getByRole("button", { name: "Open production camera preview" }).click();
  let afterOrbit: Buffer | undefined;
  try {
    // The preview mounts a new WebGL canvas when reopened.
    await expect.poll(async () => {
      afterOrbit = await picture.screenshot();
      return afterOrbit.equals(beforeOrbit);
    }).toBe(true);
  } catch (error) {
    await testInfo.attach("before editor orbit", { body: beforeOrbit, contentType: "image/png" });
    if (afterOrbit) await testInfo.attach("after editor orbit", { body: afterOrbit, contentType: "image/png" });
    throw error;
  }
  await page.getByLabel("Safe-area guides").selectOption("tiktok");
  await expect(page.getByTestId("production-safe-area")).toBeVisible();
  for (const [aspect, ratio] of [["16:9", 16 / 9], ["1:1", 1], ["4:5", 4 / 5]] as const) {
    await page.getByLabel("Preview aspect").selectOption(aspect);
    const frame = await picture.boundingBox();
    expect(frame && frame.width / frame.height).toBeCloseTo(ratio, 2);
  }
  await page.getByRole("button", { name: "Step forward" }).click();
  const time = await page.getByTestId("simulation-time").textContent();
  expect(time).not.toBe("0.00 s");
  await page.getByRole("button", { name: "Environment", exact: true }).click();
  await page.getByLabel("Environment preset").selectOption("wood");
  await expect(page.getByTestId("simulation-time")).toHaveText(time ?? "");
  await page.getByRole("button", { name: "Camera", exact: true }).click();
  await page.getByLabel("Camera mode").selectOption("ground-follow");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Project saved locally.", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Camera", exact: true }).click();
  await expect(page.getByLabel("Camera mode")).toHaveValue("ground-follow");
  await page.getByRole("button", { name: "Environment", exact: true }).click();
  await expect(page.getByLabel("Environment preset")).toHaveValue("wood");
});

test("matches the offline renderer in a portrait production preview", async ({ page }, testInfo) => {
  const project = newProject("Portrait framing test");
  project.tracks = [createTrack([{ x: 0, z: 0 }, { x: 0, z: 0.575 }], "Line", { mode: "count", count: 24 })];
  project.camera.mode = "top";
  project.look.environment = "wood";
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "portrait.domino.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(project)) });
  await expect(page.getByLabel("Project name")).toHaveValue(project.name);
  await page.getByRole("button", { name: "Open production camera preview" }).click();
  await page.addStyleTag({ content: `[data-testid="production-picture"] {
    position: fixed; top: 0; left: 0; width: 270px; height: 480px;
    border-radius: 0; outline: 0; z-index: 10;
  }` });
  const canvas = page.getByTestId("production-picture").locator("canvas");
  await expect(canvas).toHaveAttribute("width", "270");
  await expect(canvas).toHaveAttribute("height", "480");

  const offline = await page.context().newPage();
  try {
    await offline.setViewportSize({ width: 270, height: 480 });
    await offline.goto("/?render=1");
    await offline.waitForFunction(() => !!window.dominoBoot);
    await offline.evaluate(config => window.dominoBoot?.(config), project);
    const preview = await canvas.screenshot();
    const exported = await offline.locator("canvas").screenshot();
    const comparison = await page.evaluate(async ([previewUrl, exportUrl]) => {
      const readPixels = async (url: string) => {
        const image = await createImageBitmap(await (await fetch(url)).blob());
        const scratch = new OffscreenCanvas(image.width, image.height);
        const context = scratch.getContext("2d")!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, scratch.width, scratch.height);
      };
      const [live, offline] = await Promise.all([readPixels(previewUrl), readPixels(exportUrl)]);
      if (live.width !== offline.width || live.height !== offline.height) return { dimensions: false, meanDifference: Infinity };
      let sum = 0;
      for (let i = 0; i < live.data.length; i += 4) {
        for (let channel = 0; channel < 3; channel++) sum += Math.abs(live.data[i + channel] - offline.data[i + channel]);
      }
      return { dimensions: true, meanDifference: sum / (live.width * live.height * 3) };
    }, [preview, exported].map(png => "data:image/png;base64," + png.toString("base64")));
    if (!comparison.dimensions || comparison.meanDifference >= 0.5) {
      await testInfo.attach("production preview", { body: preview, contentType: "image/png" });
      await testInfo.attach("offline frame", { body: exported, contentType: "image/png" });
    }
    expect(comparison.dimensions).toBe(true);
    expect(comparison.meanDifference).toBeLessThan(0.5);
  } finally { await offline.close(); }
});

test("previews a directed shot timeline with production-only guides and effects", async ({ page }) => {
  const project = newProject("Directed camera test");
  project.tracks = [createTrack([{ x: 0, z: 0 }, { x: 0, z: 0.575 }], "Line", { mode: "count", count: 24 })];
  project.export = { ...project.export, mode: "manual", duration: 1.8, hold: 0.2, resolution: 720 };
  project.director.enabled = true;
  project.director.slowFinal = true;
  project.camera.guides = "reels";
  project.camera.depthOfField = 0.25;
  project.look.studio = { ambientOcclusion: true, bloom: 0.14 };
  project.content.hook = "Directed dominoes";
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({ name: "director.domino.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(project)) });
  await expect(page.getByLabel("Project name")).toHaveValue(project.name);
  await page.getByRole("button", { name: "Open production camera preview" }).click();
  await expect(page.getByTestId("production-safe-area")).toBeVisible();
  const timeline = page.getByLabel("Camera timeline");
  await expect(timeline.getByRole("button", { name: /First trigger/ })).toBeVisible();
  await timeline.getByRole("button", { name: /Chain follow/ }).click();
  await expect(page.getByTestId("simulation-time")).not.toHaveText("0.00 s");
  await timeline.getByRole("button", { name: /Establishing shot/ }).click();
  await expect(page.getByTestId("simulation-time")).toHaveText("0.00 s");
  expect(errors).toEqual([]);

  const offline = await page.context().newPage();
  try {
    await offline.setViewportSize({ width: 720, height: 1280 });
    await offline.goto("/?render=1");
    await offline.waitForFunction(() => !!window.dominoBoot);
    const jpeg = await offline.evaluate(async config => {
      await window.dominoBoot?.(config);
      await window.dominoRender?.prepare();
      window.dominoRender?.frame(0.6);
      return document.querySelector("canvas")?.toDataURL("image/jpeg").length;
    }, project);
    expect(jpeg).toBeGreaterThan(15_000);
    await expect(offline.getByTestId("production-safe-area")).toHaveCount(0);
  } finally { await offline.close(); }
});

test("queues two renders and cancels a waiting job without interrupting the active clip", async ({ request }) => {
  const project = newProject("Batch render test");
  project.tracks = [createTrack([{ x: 0, z: 0 }, { x: 0, z: 0.275 }], "Line", { mode: "count", count: 12 })];
  project.look.quality = "low";
  project.export = { ...project.export, resolution: 720, fps: 24, mode: "manual", duration: 0.35, hold: 0, preset: "ultrafast" };
  const response = await request.post("/api/exports/batch", { data: [project, { ...project, name: "Waiting clip" }] });
  expect(response.status()).toBe(202);
  const [active, waiting] = await response.json() as JobState[];
  expect(waiting.stage).toBe("queued");
  const cancel = await request.delete("/api/exports/" + waiting.id);
  expect(cancel.ok()).toBe(true);
  await expect.poll(async () => {
    const status = await request.get("/api/exports/" + waiting.id);
    return (await status.json() as JobState).stage;
  }).toBe("cancelled");
  await expect.poll(async () => {
    const status = await request.get("/api/exports/" + active.id);
    return (await status.json() as JobState).stage;
  }, { timeout: 70000 }).toBe("complete");
});
