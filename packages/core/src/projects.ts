import { measurePath } from "../../geometry/src/arc-length";
import { flattenPath, shapeAnchors, spiralPoints } from "../../geometry/src/paths";
import { cameraSchema, contentSchema, directorSchema, type Anchor, type DominoStyle, type Project, type Track } from "../../shared-types/src/project";

export const originalStyle: DominoStyle = {
  height: 0.06, width: 0.03, thickness: 0.008, density: 1150, mass: null,
  friction: 0.65, restitution: 0.12, yaw: 0, tilt: 0, material: "plastic",
  impact: "plastic", bevel: 0.0024, roughness: 0.35, metalness: 0, opacity: 1,
};

export const materialLooks: Record<DominoStyle["material"], Pick<DominoStyle, "roughness" | "metalness" | "opacity">> = {
  plastic: { roughness: 0.35, metalness: 0, opacity: 1 },
  wood: { roughness: 0.67, metalness: 0, opacity: 1 },
  ceramic: { roughness: 0.21, metalness: 0.05, opacity: 1 },
  metal: { roughness: 0.24, metalness: 0.85, opacity: 1 },
  glass: { roughness: 0.12, metalness: 0.1, opacity: 0.42 },
  neon: { roughness: 0.25, metalness: 0.12, opacity: 1 },
  matte: { roughness: 0.86, metalness: 0, opacity: 1 },
  glossy: { roughness: 0.15, metalness: 0.16, opacity: 1 },
};

export function newProject(name = "Untitled Project"): Project {
  const now = new Date().toISOString();
  return {
    version: 1, id: crypto.randomUUID(), name, created: now, updated: now, units: "cm", seed: 43117,
    tracks: [], domino: { ...originalStyle }, budget: null,
    simulation: { gravity: 9.81, hz: 120, solverIterations: 6, ccd: false, trigger: "first", delay: 0.5, strength: 0.8 },
    camera: cameraSchema.parse({ mode: "cinematic-follow", position: [1, 1.25, 1.6], target: [0, 0, 0], autoFrame: true, fov: 45, speed: 0.24 }),
    look: { environment: "white", quality: "high", exposure: 1, studio: {} },
    audio: { muted: false, master: 0.72, collision: 0.75, stereo: true, threshold: 0.00008, voices: 16 },
    export: { aspect: "9:16", resolution: 1080, fps: 60, mode: "auto", duration: 12, trimStart: 0, trimEnd: null, hold: 0.65, crf: 19, preset: "fast", encoder: "cpu" },
    director: directorSchema.parse({}),
    content: contentSchema.parse({}),
  };
}

export function createTrack(anchors: Anchor[], name = "Track", options: Partial<Track> = {}): Track {
  return {
    id: crypto.randomUUID(), name, anchors, mode: "spacing", count: 100, spacing: 0.025,
    enabled: true, elevation: 0, startOffset: 0, endOffset: 0,
    style: {}, palette: { pattern: "rainbow", colors: ["#ee6855", "#ffc86b", "#6ddca2", "#739dff", "#c68cff"] },
    manual: [], weight: 1, growth: 1, branches: [], ...options,
  };
}

export function cloneProject(project: Project) {
  const now = new Date().toISOString();
  return { ...structuredClone(project), id: crypto.randomUUID(), name: (project.name + " Copy").slice(0, 100), created: now, updated: now };
}

export const sampleNames = [
  { key: "spiral", name: "Rainbow Spiral", description: "500 dominoes · Clean White Studio" },
  { key: "wave", name: "Wooden Wave", description: "Light oak · ground-level tracking" },
  { key: "heart", name: "Pastel Heart", description: "Pastel gradients · overhead" },
  { key: "race", name: "Red vs Blue Race", description: "250 vs. 250 · dual-track framing" },
  { key: "giant", name: "Giant Domino Challenge", description: "Progressive sizes · macro to wide" },
] as const;
export type SampleKey = typeof sampleNames[number]["key"];

export function sampleProject(key: SampleKey): Project {
  const name = sampleNames.find(sample => sample.key === key)?.name ?? "Sample";
  const project = newProject(name);
  if (key === "spiral") {
    const unitSpiral = spiralPoints({ x: 0, z: 0 }, 1, 3, 0.13);
    const scale = (499 * 0.025) / measurePath(flattenPath(unitSpiral)).length;
    const anchors = unitSpiral.map(point => ({ x: point.x * scale, z: point.z * scale }));
    project.tracks = [createTrack(anchors, "Rainbow spiral", { mode: "count", count: 500 })];
    project.export.duration = 24;
    return project;
  }
  if (key === "race") {
    project.tracks = ["#f25550", "#5e99ff"].map((color, index) => {
      const z = index ? 0.14 : -0.14;
      return createTrack([{ x: -3.1125, z }, { x: 3.1125, z }], index ? "Blue lane" : "Red lane", {
        mode: "count", count: 250, palette: { pattern: "single", colors: [color] },
      });
    });
    project.simulation.trigger = "all";
    project.camera.tracking = "wide";
    project.export.duration = 26;
    return project;
  }
  if (key === "wave") {
    const anchors = Array.from({ length: 101 }, (_, index) => {
      const t = index / 100;
      return { x: 3.2 * (t - 0.5), z: Math.sin(t * Math.PI * 4) * 0.18 };
    });
    project.tracks = [createTrack(anchors, "Wooden wave", { spacing: 0.024, palette: { pattern: "gradient", colors: ["#FFF0D3", "#EAC499", "#CFA279"] } })];
    project.domino = { ...project.domino, material: "wood", impact: "wood", ...materialLooks.wood };
    project.camera.mode = "ground-follow";
    project.look.environment = "wood";
    return project;
  }
  if (key === "heart") {
    project.tracks = templateTracks("heart");
    for (const track of project.tracks) {
      track.palette = { pattern: "gradient", colors: ["#F4A6C5", "#C6ADFB", "#A6DEDA", "#FFF0B8", "#A9CCF4"] };
      track.anchors = track.anchors.map(point => ({ x: point.x * 1.55, z: point.z * 1.55 }));
    }
    project.camera.mode = "top";
    project.look.environment = "pastel";
    return project;
  }
  project.look.environment = "industrial";
  project.camera.mode = "macro-follow";
  project.camera.ending = "overview";
  project.director.enabled = true;
  for (const shot of project.director.shots) shot.enabled = shot.id === "follow" || shot.id === "final";
  project.director.slowFinal = true;
  project.export.duration = 5;
  project.domino = { ...project.domino, height: 0.043, width: 0.019, thickness: 0.0043 };
  project.tracks = [createTrack([{ x: -0.2645, z: 0 }, { x: 0.2645, z: 0 }], "Giant chain", {
    mode: "count", count: 24, growth: 1.068, palette: { pattern: "gradient", colors: ["#3d7af1", "#d9a452", "#f25f4a"] },
  })];
  return project;
}

export const templates = [
  { key: "line", name: "Straight chain" },
  { key: "spiral", name: "Rainbow spiral" },
  { key: "double", name: "Double spiral" },
  { key: "sine", name: "Sine wave" },
  { key: "zigzag", name: "Zigzag maze" },
  { key: "heart", name: "Heart shape" },
  { key: "parallel", name: "Parallel race" },
  { key: "circle", name: "Circle collapse" },
  { key: "rings", name: "Concentric rings" },
] as const;
export type TemplateKey = typeof templates[number]["key"];

export function templateTracks(key: TemplateKey): Track[] {
  const name = templates.find(template => template.key === key)?.name ?? "Template";
  const middle = { x: 0, z: 0 };
  if (key === "double") return [-0.42, 0.42].map((x, i) => createTrack(spiralPoints({ x, z: 0 }, 0.34), name + " " + (i + 1)));
  if (key === "parallel") return [-0.1, 0.1].map((z, i) => createTrack([{ x: -0.65, z }, { x: 0.65, z }], name + " " + (i + 1), {
    palette: { pattern: "single", colors: [i ? "#6799ff" : "#f35d4c"] },
  }));
  if (key === "rings") return [0.25, 0.36, 0.47].map((radius, i) => createTrack(shapeAnchors("circle", middle, { x: radius, z: 0 }), name + " " + (i + 1), { endOffset: 0.028 }));
  if (key === "heart") {
    const anchors = Array.from({ length: 97 }, (_, i) => {
      const t = i / 96 * Math.PI * 2;
      return { x: 0.023 * 16 * Math.sin(t) ** 3, z: -0.023 * (13 * Math.cos(t) - 5 * Math.cos(2*t) - 2 * Math.cos(3*t) - Math.cos(4*t)) };
    });
    return [createTrack(anchors, name, { endOffset: 0.03 })];
  }
  const a = key === "spiral" || key === "circle" ? middle : { x: -0.65, z: 0 };
  return [createTrack(shapeAnchors(key, a, { x: 0.65, z: 0 }), name, key === "circle" ? { endOffset: 0.028 } : undefined)];
}
