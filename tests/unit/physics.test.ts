import { beforeAll, expect, it } from "vitest";
import { layoutProject } from "../../packages/core/src/placement";
import { createTrack, newProject } from "../../packages/core/src/projects";
import { DominoSimulation, initializePhysics } from "../../packages/physics/src/simulation";

beforeAll(initializePhysics);
it("topples a known-good chain through collisions and restores identical initial poses on reset", () => {
  const project = newProject();
  project.tracks = [createTrack([{ x: 0, z: 0 }, { x: 0, z: 0.575 }], "Physics fixture", { mode: "count", count: 24 })];
  const { dominoes } = layoutProject(project);
  const first = new DominoSimulation(project, dominoes);
  const initial = first.transforms.slice();
  try {
    first.arm();
    first.advance(3);
    expect(first.stats.fallen).toBe(24);
    expect(first.impacts.length).toBeGreaterThan(8);
    const reset = new DominoSimulation(project, dominoes);
    try {
      expect(reset.transforms).toEqual(initial);
      expect(reset.stats.time).toBe(0);
      expect(reset.stats.fallen).toBe(0);
      reset.arm();
      reset.advance(3);
      expect(reset.transforms).toEqual(first.transforms);
      expect(reset.impacts).toEqual(first.impacts);
    } finally { reset.dispose(); }
  } finally { first.dispose(); }
});
