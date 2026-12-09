import { readFileSync } from "node:fs";
import { PerspectiveCamera, Vector3 } from "three";
import { beforeAll, expect, it } from "vitest";
import { ProductionCamera } from "../../apps/web/src/features/ProductionCamera";
import { presentationTime, productionPlan, sourceTime } from "../../packages/core/src/direction";
import { layoutProject } from "../../packages/core/src/placement";
import { createTrack, newProject, sampleProject } from "../../packages/core/src/projects";
import { DominoSimulation, initializePhysics, physicsKey } from "../../packages/physics/src/simulation";
import { projectSchema, videoSize } from "../../packages/shared-types/src/project";

beforeAll(initializePhysics);

function straight(count: number, spacing: number) {
  const project = newProject();
  project.tracks = [createTrack([{ x: 0, z: 0 }, { x: 0, z: spacing * (count - 1) }], "Line", { mode: "count", count })];
  return project;
}

it.each(["line", "spiral"] as const)("tracks physical progression on a %s and is invariant to frame delivery", path => {
  const project = path === "spiral" ? sampleProject("spiral") : straight(40, 0.025);
  const { dominoes } = layoutProject(project);
  const sim = new DominoSimulation(project, dominoes);
  const rig = new ProductionCamera(dominoes, project.camera, 9 / 16);
  const camera = new PerspectiveCamera();
  const previous = new PerspectiveCamera();
  try {
    rig.sample(0, sim.chainFrames, previous);
    sim.arm();
    for (let i = 1; i <= 240; i++) {
      sim.advance(i / 60);
      rig.sample(i / 60, sim.chainFrames, camera);
      expect(camera.position.y).toBeGreaterThan(0.006);
      expect(camera.position.distanceTo(previous.position)).toBeLessThan(0.045);
      expect(camera.quaternion.angleTo(previous.quaternion)).toBeLessThan(0.14);
      previous.copy(camera);
    }
    expect(rig.front?.index).toBeGreaterThan(12);
    expect(sim.stats.fallen).toBeGreaterThan(12);
    const offline = new ProductionCamera(dominoes, project.camera, 9 / 16);
    const offlineCamera = new PerspectiveCamera();
    offline.sample(4, sim.chainFrames, offlineCamera);
    expect(offlineCamera.position.distanceTo(camera.position)).toBeLessThan(1e-9);
    expect(offlineCamera.quaternion.angleTo(camera.quaternion)).toBeLessThan(1e-7);
  } finally { sim.dispose(); }
});

it("holds on the genuinely active piece when a distant remainder never falls", () => {
  const project = straight(16, 0.6);
  const { dominoes } = layoutProject(project);
  const sim = new DominoSimulation(project, dominoes);
  const rig = new ProductionCamera(dominoes, { ...project.camera, mode: "ground-follow" }, 9 / 16);
  const camera = new PerspectiveCamera();
  try {
    sim.arm();
    sim.advance(4);
    expect(sim.stats.stuck).toBe(true);
    expect(sim.stats.fallen).toBe(1);
    rig.sample(3, sim.chainFrames, camera);
    expect(rig.front?.index).toBe(0);
    const held = camera.position.clone();
    rig.sample(4, sim.chainFrames, camera);
    expect(camera.position.distanceTo(held)).toBe(0);
  } finally { sim.dispose(); }
});

it("tracks two real chains while respecting a selected branch", () => {
  const project = straight(48, 0.025);
  const other = createTrack([{ x: 0.2, z: 0 }, { x: 0.2, z: 1.175 }], "Branch", { mode: "count", count: 48 });
  project.tracks[0].branches.push(other.id);
  project.tracks.push(other);
  project.simulation.trigger = "all";
  const { dominoes } = layoutProject(project);
  const sim = new DominoSimulation(project, dominoes);
  const rig = new ProductionCamera(dominoes, { ...project.camera, tracking: "selected", trackId: other.id }, 9 / 16);
  try {
    sim.arm();
    sim.advance(2);
    expect(sim.chainFrames.some(frame => frame.fronts.length === 2)).toBe(true);
    rig.sample(2, sim.chainFrames, new PerspectiveCamera());
    expect(rig.front?.trackId).toBe(other.id);
  } finally { sim.dispose(); }
});

it("fits a spiral overhead for portrait export and preserves the legacy project on load", () => {
  const saved = JSON.parse(readFileSync("samples/rainbow-spiral.domino.json", "utf8"));
  const project = projectSchema.parse(saved);
  expect(project.camera.mode).toBe(saved.camera.mode);
  expect(project.look.environment).toBe(saved.look.environment);
  expect(project.look.studio).toEqual({});
  const { dominoes } = layoutProject(project);
  const size = videoSize(project.export);
  const rig = new ProductionCamera(dominoes, { ...project.camera, mode: "top", autoFrame: true }, size.width / size.height);
  const camera = new PerspectiveCamera();
  rig.sample(0, [], camera);
  for (const piece of dominoes) {
    const point = new Vector3(piece.x, piece.style.height, piece.z).project(camera);
    expect(Math.max(Math.abs(point.x), Math.abs(point.y))).toBeLessThan(1);
  }
});

it("preserves the physics identity through cinematic, material, and palette edits", () => {
  const project = straight(16, 0.025);
  const before = physicsKey(project, layoutProject(project).dominoes);
  project.look.environment = "wood";
  project.look.studio = { reflection: 0.32, gradient: null };
  project.camera.fov = 35;
  project.domino.material = "wood";
  project.tracks[0].palette.pattern = "cool";
  expect(physicsKey(project, layoutProject(project).dominoes)).toBe(before);
  expect(projectSchema.parse(JSON.parse(JSON.stringify(project)))).toEqual(project);
  project.domino.height *= 2;
  expect(physicsKey(project, layoutProject(project).dominoes)).not.toBe(before);
});

it("uses actual events for the shot timing and time-warps audio and video together", () => {
  const project = straight(24, 0.025);
  project.director.enabled = true;
  project.director.slowFinal = true;
  project.simulation.trigger = "delayed";
  project.simulation.delay = 0.45;
  const { dominoes } = layoutProject(project);
  const sim = new DominoSimulation(project, dominoes);
  try {
    sim.arm();
    sim.advance(3);
    const plan = productionPlan(project, 3, sim.chainFrames);
    expect(plan.start).toBeLessThan(0);
    expect(plan.shots.find(shot => shot.id === "trigger")?.start).toBeGreaterThan(0.35);
    expect(plan.shots.find(shot => shot.id === "follow")?.start).toBeGreaterThan(0.65);
    expect(plan.slow).not.toBeNull();
    const lastCollision = sim.impacts.at(-1)!.time;
    expect(presentationTime(plan, lastCollision)).toBeGreaterThan(lastCollision - plan.start);
    for (const source of [...sim.impacts.map(event => event.time), plan.start, 0, plan.finish]) {
      expect(sourceTime(plan, presentationTime(plan, source))).toBeCloseTo(source, 8);
    }
    expect(sourceTime(plan, presentationTime(plan, plan.finish) + 0.4)).toBeCloseTo(plan.finish + 0.4);
    const withoutActivity = productionPlan(project, 3, []);
    expect(withoutActivity.slow).toBeNull();
    expect(withoutActivity.shots.map(shot => shot.id)).toEqual(["final"]);
  } finally { sim.dispose(); }
});

it("gives the front POV clearance when camera distance would put it in a standing domino", () => {
  const project = straight(20, 0.025);
  const { dominoes } = layoutProject(project);
  const rig = new ProductionCamera(dominoes, { ...project.camera, mode: "front-follow", lateral: 0, height: 0.15, distance: 0.5, autoFrame: false }, 9 / 16);
  const camera = new PerspectiveCamera();
  rig.sample(0, [], camera);
  expect(camera.position.y).toBeGreaterThan(dominoes[1].style.height + 0.005);
});
