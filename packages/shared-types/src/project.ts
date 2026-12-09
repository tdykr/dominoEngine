import { z } from "zod";

const coordinate = z.number().finite().min(-100).max(100);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const point2 = z.object({ x: coordinate, z: coordinate });
export const point3 = z.tuple([coordinate, coordinate, coordinate]);
export const anchorSchema = point2.extend({ in: point2.optional(), out: point2.optional() });

export const dominoStyle = z.object({
  height: z.number().min(0.005).max(2),
  width: z.number().min(0.003).max(1),
  thickness: z.number().min(0.001).max(0.5),
  density: z.number().min(10).max(25000),
  mass: z.number().min(0.001).max(100).nullable(),
  friction: z.number().min(0).max(3),
  restitution: z.number().min(0).max(1),
  yaw: z.number().min(-Math.PI * 2).max(Math.PI * 2),
  tilt: z.number().min(-Math.PI / 3).max(Math.PI / 3),
  material: z.enum(["plastic", "wood", "ceramic", "metal", "glass", "neon", "matte", "glossy"]),
  impact: z.enum(["plastic", "wood", "ceramic", "metal", "glass"]),
  bevel: z.number().min(0).max(0.02),
  roughness: z.number().min(0).max(1),
  metalness: z.number().min(0).max(1),
  opacity: z.number().min(0.1).max(1),
  color: hex.optional(),
});

export const paletteSchema = z.object({
  pattern: z.enum(["single", "rainbow", "gradient", "alternating", "seeded", "neon", "pastel"]),
  colors: z.array(hex).min(1).max(24),
});

export const manualDomino = z.object({
  id,
  position: point2,
  rotation: z.number().finite(),
  elevation: z.number().min(0).max(10).default(0),
  style: dominoStyle.partial(),
});

export const trackSchema = z.object({
  id,
  name: z.string().trim().min(1).max(100),
  anchors: z.array(anchorSchema).min(2).max(4000),
  mode: z.enum(["count", "spacing", "manual"]),
  count: z.number().int().min(2).max(10000),
  spacing: z.number().min(0.001).max(10),
  startOffset: z.number().min(0).max(20),
  endOffset: z.number().min(0).max(20),
  enabled: z.boolean(),
  elevation: z.number().min(0).max(10),
  style: dominoStyle.partial(),
  palette: paletteSchema,
  manual: z.array(manualDomino).max(10000),
  weight: z.number().min(0.001).max(100000),
  growth: z.number().min(1).max(1.5),
  branches: z.array(id).max(50),
});

export const simulationSchema = z.object({
  gravity: z.number().min(0.1).max(50),
  hz: z.union([z.literal(60), z.literal(120), z.literal(240)]),
  solverIterations: z.number().int().min(1).max(16),
  ccd: z.boolean(),
  trigger: z.enum(["first", "all", "delayed", "manual"]),
  delay: z.number().min(0).max(10),
  strength: z.number().min(0.05).max(5),
});

export const cameraSchema = z.object({
  mode: z.enum(["static", "orbit", "top", "macro"]),
  position: point3,
  target: point3,
  autoFrame: z.boolean(),
  fov: z.number().min(15).max(100),
  speed: z.number().min(-6).max(6),
});

export const lookSchema = z.object({
  environment: z.enum(["dark", "white", "wood", "neon", "black", "pastel", "industrial"]),
  quality: z.enum(["low", "medium", "high", "cinematic"]),
  exposure: z.number().min(0.2).max(3),
});

export const audioSchema = z.object({
  muted: z.boolean(),
  master: z.number().min(0).max(1),
  collision: z.number().min(0).max(1),
  stereo: z.boolean(),
  threshold: z.number().min(0).max(0.1),
  voices: z.number().int().min(1).max(64),
});

export const exportSchema = z.object({
  aspect: z.enum(["9:16", "16:9", "1:1", "4:5"]),
  resolution: z.union([z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]),
  mode: z.enum(["auto", "manual"]),
  duration: z.number().min(0.25).max(120),
  trimStart: z.number().min(0).max(119.75),
  trimEnd: z.number().min(0.25).max(120).nullable(),
  hold: z.number().min(0).max(10),
  crf: z.number().int().min(15).max(35),
  preset: z.enum(["ultrafast", "veryfast", "fast", "medium", "slow"]),
  encoder: z.enum(["cpu", "auto", "nvenc", "qsv", "amf"]),
}).superRefine((settings, ctx) => {
  if (settings.trimEnd !== null && settings.trimEnd <= settings.trimStart) {
    ctx.addIssue({ code: "custom", path: ["trimEnd"], message: "Trim end must be after trim start" });
  }
  if (settings.mode === "manual" && settings.trimStart >= settings.duration) {
    ctx.addIssue({ code: "custom", path: ["trimStart"], message: "Trim start must be before the project duration" });
  }
});

export const projectSchema = z.object({
  version: z.literal(1),
  id,
  name: z.string().trim().min(1).max(100),
  created: z.iso.datetime(),
  updated: z.iso.datetime(),
  units: z.enum(["cm", "m"]),
  seed: z.number().int().min(0).max(0xffffffff),
  tracks: z.array(trackSchema).max(100),
  domino: dominoStyle,
  budget: z.object({
    total: z.number().int().min(2).max(10000),
    by: z.enum(["length", "weight"]),
  }).nullable(),
  simulation: simulationSchema,
  camera: cameraSchema,
  look: lookSchema,
  audio: audioSchema,
  export: exportSchema,
});

export type Project = z.infer<typeof projectSchema>;
export type Track = z.infer<typeof trackSchema>;
export type Anchor = z.infer<typeof anchorSchema>;
export type ManualDomino = z.infer<typeof manualDomino>;
export type DominoStyle = z.infer<typeof dominoStyle>;
export type Palette = z.infer<typeof paletteSchema>;
export type ExportSettings = z.infer<typeof exportSchema>;

export function videoSize(settings: Pick<ExportSettings, "aspect" | "resolution">) {
  const [wide, tall] = settings.aspect.split(":").map(Number);
  const short = settings.resolution;
  const even = (value: number) => Math.round(value / 2) * 2;
  return wide >= tall
    ? { width: even(short * wide / tall), height: short }
    : { width: short, height: even(short * tall / wide) };
}
