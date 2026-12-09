import { measurePath } from "../../geometry/src/arc-length";
import { flattenPath } from "../../geometry/src/paths";
import type { DominoStyle, Project, Track } from "../../shared-types/src/project";
import { paletteColor, seedHash } from "./palettes";

export type Domino = {
  id: string;
  trackId: string;
  x: number;
  z: number;
  elevation: number;
  yaw: number;
  pathYaw: number;
  pathProgress: number;
  style: DominoStyle;
  color: string;
};
export type TrackLayout = {
  id: string;
  length: number;
  count: number;
  spacing: number;
  warnings: string[];
};
type LayoutSettings = Pick<Project, "tracks" | "budget" | "domino" | "seed">;

export const sceneBodyLimit = 20000;

export function allocateBudget(total: number, tracks: readonly { id: string; weight: number }[]) {
  const result = new Map<string, number>();
  if (!tracks.length || total < tracks.length * 2 || total > tracks.length * 10000) return result;
  const weight = tracks.reduce((sum, track) => sum + track.weight, 0);
  const remainder = total - tracks.length * 2;
  const shares = tracks.map(track => {
    const exact = remainder * (weight ? track.weight / weight : 1 / tracks.length);
    const added = Math.min(9998, Math.floor(exact));
    result.set(track.id, 2 + added);
    return { id: track.id, fraction: exact - Math.floor(exact), added };
  }).sort((a, b) => b.fraction - a.fraction);
  let remaining = remainder - shares.reduce((sum, share) => sum + share.added, 0);
  while (remaining > 0) {
    for (const share of shares) {
      if (!remaining || share.added >= 9998) continue;
      share.added++;
      result.set(share.id, 2 + share.added);
      remaining--;
    }
  }
  return result;
}

function countBetween(length: number, spacing: number) {
  return Math.floor(length / spacing + 1e-8) + 1;
}

function createDomino(track: Track, project: LayoutSettings, index: number, count: number,
  x: number, z: number, orientation: number, elevation: number) {
  const manual = track.mode === "manual" ? track.manual[index] : undefined;
  const style = { ...project.domino, ...track.style, ...manual?.style };
  const scale = Math.min(30, track.growth ** index);
  style.height = Math.min(2, style.height * scale);
  style.width = Math.min(1, style.width * scale);
  style.thickness = Math.min(0.5, style.thickness * scale);
  return {
    id: manual?.id ?? track.id + "_" + index, trackId: track.id,
    x, z, elevation, yaw: orientation + style.yaw, pathYaw: orientation, pathProgress: index / Math.max(1, count - 1), style,
    color: style.color ?? paletteColor(track.palette, index, count, seedHash(project.seed, track.name), x, z, project.tracks.indexOf(track), project.tracks.length),
  } satisfies Domino;
}

type Rectangle = { x: number; z: number; width: number; depth: number; rightX: number; rightZ: number; frontX: number; frontZ: number };

function footprint(domino: Domino): Rectangle {
  const sin = Math.sin(domino.yaw);
  const cos = Math.cos(domino.yaw);
  return { x: domino.x, z: domino.z, width: domino.style.width / 2, depth: domino.style.thickness / 2,
    rightX: cos, rightZ: -sin, frontX: sin, frontZ: cos };
}

function projection(rect: Rectangle, x: number, z: number) {
  return rect.width * Math.abs(rect.rightX * x + rect.rightZ * z) + rect.depth * Math.abs(rect.frontX * x + rect.frontZ * z);
}

function areOverlapping(a: Rectangle, b: Rectangle) {
  return [[a.rightX, a.rightZ], [a.frontX, a.frontZ], [b.rightX, b.rightZ], [b.frontX, b.frontZ]]
    .every(([x, z]) => Math.abs((b.x - a.x) * x + (b.z - a.z) * z) < projection(a, x, z) + projection(b, x, z) - 1e-7);
}

export function overlappingDominoes(dominoes: readonly Domino[]) {
  const cells = new Map<string, number[]>();
  const overlaps = new Set<string>();
  const boxes = dominoes.map(footprint);
  const grid = Math.max(0.08, ...dominoes.map(domino => Math.hypot(domino.style.width, domino.style.thickness)));
  boxes.forEach((box, i) => {
    const sizeX = projection(box, 1, 0);
    const sizeZ = projection(box, 0, 1);
    const candidates = new Set<number>();
    for (let x = Math.floor((box.x - sizeX) / grid); x <= Math.floor((box.x + sizeX) / grid); x++) {
      for (let z = Math.floor((box.z - sizeZ) / grid); z <= Math.floor((box.z + sizeZ) / grid); z++) {
        const key = x + ":" + z;
        const occupancy = cells.get(key) ?? [];
        for (const index of occupancy) candidates.add(index);
        occupancy.push(i);
        cells.set(key, occupancy);
      }
    }
    const domino = dominoes[i];
    for (const index of candidates) {
      const other = dominoes[index];
      if (other.elevation >= domino.elevation + domino.style.height || domino.elevation >= other.elevation + other.style.height) continue;
      if (!areOverlapping(boxes[index], box)) continue;
      overlaps.add(domino.id);
      overlaps.add(other.id);
      break;
    }
  });
  return overlaps;
}

export function layoutProject(project: LayoutSettings, validate = true) {
  const enabled = project.tracks.filter(track => track.enabled);
  const paths = new Map(project.tracks.map(track => [track.id, measurePath(flattenPath(track.anchors))]));
  const auto = enabled.filter(track => track.mode !== "manual");
  const manualCount = enabled.filter(track => track.mode === "manual").reduce((total, track) => total + track.manual.length, 0);
  const budget = project.budget;
  const allocation = budget ? allocateBudget(budget.total - manualCount, auto.map(track => ({
    id: track.id, weight: budget.by === "weight" ? track.weight : (paths.get(track.id)?.length ?? 0),
  }))) : new Map<string, number>();
  const warnings: string[] = [];
  if (budget && (auto.length ? allocation.size !== auto.length : manualCount !== budget.total)) {
    warnings.push("The global budget cannot be allocated. Allow at least two pieces for each automatic track after manual pieces.");
  }
  const dominoes: Domino[] = [];
  const tracks = new Map<string, TrackLayout>();
  const invalid: string[] = [];
  for (const track of project.tracks) {
    const path = paths.get(track.id);
    if (!path) continue;
    const length = Math.max(0, path.length - track.startOffset - track.endOffset);
    const fixed = allocation.get(track.id) ?? (track.mode === "count" ? track.count : null);
    const count = track.mode === "manual" ? track.manual.length : length === 0 ? 0 : fixed ?? countBetween(length, track.spacing);
    const spacing = track.mode === "manual" ? 0 : fixed ? length / (fixed - 1) : track.spacing;
    const data: TrackLayout = { id: track.id, length: path.length, count, spacing, warnings: [] };
    tracks.set(track.id, data);
    if (!track.enabled) continue;
    if (!count && track.mode !== "manual") data.warnings.push("Track has no usable length. Check anchors and endpoint offsets.");
    if (count + dominoes.length > sceneBodyLimit) {
      invalid.push(track.name + " requests " + count + " pieces. Scene preview supports " + sceneBodyLimit + " pieces in total.");
      continue;
    }
    const firstIndex = dominoes.length;
    for (let i = 0; i < count; i++) {
      const manual = track.mode === "manual" ? track.manual[i] : undefined;
      if (manual) {
        dominoes.push(createDomino(track, project, i, count, manual.position.x, manual.position.z, manual.rotation, manual.elevation));
      } else {
        const { point, tangent } = path.sample(track.startOffset + spacing * i);
        dominoes.push(createDomino(track, project, i, count, point.x, point.z, Math.atan2(tangent.x, tangent.z), track.elevation));
      }
    }
    const a = dominoes[firstIndex];
    if (validate && a) {
      if (spacing && spacing < a.style.thickness * 1.2) data.warnings.push("Spacing is smaller than the starting domino thickness clearance.");
      if (spacing && track.growth === 1 && spacing > a.style.height * 0.72) {
        data.warnings.push("Dominoes may fail to reach. Try " + countBetween(length, a.style.height * 0.48) + " pieces or spacing near " + (a.style.height * 48).toFixed(1) + " cm.");
      }
      const inside = dominoes.slice(firstIndex);
      if (track.mode !== "manual" && inside.some((next, index) => index > 0 && Math.cos(next.yaw - inside[index - 1].yaw) < Math.cos(Math.PI * 0.27))) {
        data.warnings.push("A turn is sharp between neighboring dominoes.");
      }
      if (inside.some(domino => domino.elevation > 0.002)) data.warnings.push("Elevated dominoes have no supporting surface.");
      if (track.branches.some(id => !enabled.some(other => other.id === id && other.id !== track.id))) {
        data.warnings.push("One or more branch destinations are unavailable.");
      }
    }
  }
  if (validate) {
    const overlaps = overlappingDominoes(dominoes);
    if (overlaps.size) {
      for (const id of new Set(dominoes.filter(domino => overlaps.has(domino.id)).map(domino => domino.trackId))) {
        tracks.get(id)?.warnings.push("Initial domino footprints overlap.");
      }
    }
    if (dominoes.length > 1000) warnings.push("Large scene. Consider low viewport quality and waiting for offline rendering.");
  }
  return { dominoes, tracks, warnings, invalid };
}

export type ProjectLayout = ReturnType<typeof layoutProject>;
