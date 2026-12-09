import { describe, expect, it } from "vitest";
import { allocateBudget, layoutProject, overlappingDominoes } from "../../packages/core/src/placement";
import { paletteColor } from "../../packages/core/src/palettes";
import { createTrack, newProject, sampleProject } from "../../packages/core/src/projects";
import { decodeProject, encodeProject } from "../../packages/core/src/serialization";
import { exportSchema, videoSize } from "../../packages/shared-types/src/project";

const east = [{ x: 0, z: 0 }, { x: 1, z: 0 }];
const north = [{ x: 0, z: 0.2 }, { x: 0, z: 2.2 }];

describe("placement", () => {
  it("generates exactly the fixed count after editing or reversing a path", () => {
    const project = newProject();
    const track = createTrack(east, "Exact", { mode: "count", count: 500 });
    project.tracks = [track];
    const before = layoutProject(project);
    expect(before.dominoes).toHaveLength(500);
    expect(before.tracks.get(track.id)?.spacing).toBeCloseTo(1 / 499);
    expect(before.dominoes[0].yaw).toBeCloseTo(Math.PI / 2);
    track.anchors = [...north].reverse();
    const after = layoutProject(project);
    expect(after.dominoes).toHaveLength(500);
    expect(Math.abs(after.dominoes[0].yaw)).toBeCloseTo(Math.PI);
    expect(after.dominoes.at(-1)?.z).toBeCloseTo(0.2);
  });

  it("includes the initial piece and respects fixed spacing and endpoint offsets", () => {
    const project = newProject();
    const track = createTrack(east, "Spaced", { spacing: 0.025, startOffset: 0.05, endOffset: 0.05 });
    project.tracks = [track];
    const { dominoes } = layoutProject(project);
    expect(dominoes).toHaveLength(37);
    expect(dominoes[0].x).toBeCloseTo(0.05);
    expect(dominoes[1].x - dominoes[0].x).toBeCloseTo(0.025);
    expect(dominoes.at(-1)?.x).toBeCloseTo(0.95);
  });

  it("detects rotated rectangle overlap without treating a clear bounding-box corner as a collision", () => {
    const project = newProject();
    project.tracks = [createTrack(east, "Manual", { mode: "manual", manual: [
      { id: "a", elevation: 0, position: { x: 0, z: 0 }, rotation: Math.PI / 4, style: {} },
      { id: "b", elevation: 0, position: { x: 0.001, z: 0.001 }, rotation: 0, style: {} },
      { id: "c", elevation: 0, position: { x: 0.15, z: 0.16 }, rotation: Math.PI / 2, style: {} },
    ] })];
    expect(overlappingDominoes(layoutProject(project).dominoes)).toEqual(new Set(["a", "b"]));
  });

  it("allocates the exact budget across automatic tracks after manual pieces", () => {
    const project = newProject();
    const short = createTrack(east, "Short");
    const long = createTrack(north, "Long");
    const manual = createTrack(north, "Manual", { mode: "manual", manual: [
      { id: "piece", position: { x: 0.2, z: 0.2 }, elevation: 0, rotation: 0, style: {} },
    ] });
    project.tracks = [short, long, manual];
    project.budget = { total: 500, by: "length" };
    const layout = layoutProject(project);
    expect(layout.dominoes).toHaveLength(500);
    expect(layout.tracks.get(long.id)?.count).toBeGreaterThan(layout.tracks.get(short.id)?.count ?? 0);
    expect(allocateBudget(3, [{ id: short.id, weight: 1 }, { id: long.id, weight: 1 }]).size).toBe(0);
  });

  it("preserves manual transforms and visual overrides through serialization", () => {
    const project = newProject();
    project.tracks = [createTrack(east, "Manual", { mode: "manual", manual: [
      { id: "known", elevation: 0.02, position: { x: 0.42, z: -0.3 }, rotation: 1.2, style: { color: "#a17aff", height: 0.08 } },
    ] })];
    const loaded = decodeProject(encodeProject(project));
    expect(loaded).toEqual(project);
    expect(layoutProject(loaded).dominoes[0]).toMatchObject({ id: "known", yaw: 1.2, elevation: 0.02, color: "#a17aff", style: { height: 0.08 } });
  });

  it("generates the same seeded color sequence and sample counts", () => {
    const palette = { pattern: "seeded", colors: ["#e95467", "#14ffaa", "#23aaff", "#f055fa"] } as const;
    const values = Array.from({ length: 100 }, (_, i) => paletteColor({ ...palette, colors: [...palette.colors] }, i, 100, 431));
    expect(values).toEqual(Array.from({ length: 100 }, (_, i) => paletteColor({ ...palette, colors: [...palette.colors] }, i, 100, 431)));
    expect(new Set(values).size).toBeGreaterThan(1);
    expect(layoutProject(sampleProject("spiral")).dominoes).toHaveLength(500);
    expect([...layoutProject(sampleProject("race")).tracks.values()].map(track => track.count)).toEqual([250, 250]);
  });
});

describe("export validation", () => {
  it("resolves even dimensions and rejects inverted trimming and unsupported frame rates", () => {
    const settings = newProject().export;
    expect(videoSize(settings)).toEqual({ width: 1080, height: 1920 });
    expect(videoSize({ ...settings, aspect: "16:9", resolution: 2160 })).toEqual({ width: 3840, height: 2160 });
    expect(exportSchema.safeParse({ ...settings, trimStart: 2, trimEnd: 1 }).success).toBe(false);
    expect(exportSchema.safeParse({ ...settings, fps: 29 }).success).toBe(false);
    expect(exportSchema.safeParse({ ...settings, mode: "manual", duration: 0.6, trimStart: 0.9 }).success).toBe(false);
  });
});
