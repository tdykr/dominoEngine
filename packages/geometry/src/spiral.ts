import { measurePath, type Point2 } from "./arc-length";
import { defaultSpiralLayers, spiralPoints, spiralSamplesPerTurn } from "./paths";
import type { Anchor } from "../../shared-types/src/project";

export const maxSpiralLayers = 20;

type Spiral = {
  layers: number;
  innerRatio: number;
  center: Point2;
  angle: number;
  reversed: boolean;
};

export function recognizeSpiral(anchors: readonly Anchor[]): Spiral | null {
  const divisions = anchors.length - 1;
  const layers = divisions === Math.ceil(defaultSpiralLayers * spiralSamplesPerTurn)
    ? defaultSpiralLayers : divisions / spiralSamplesPerTurn;
  if (layers < 1 || layers > maxSpiralLayers || (!Number.isInteger(layers) && layers !== defaultSpiralLayers)) return null;
  if (anchors.some(anchor => anchor.in || anchor.out)) return null;

  const first = anchors[0];
  const last = anchors[divisions];
  const dx = last.x - first.x;
  const dz = last.z - first.z;
  if (Math.hypot(dx, dz) < 1e-8) return null;

  for (const innerRatio of [0.13, 0.17]) {
    const unit = spiralPoints({ x: 0, z: 0 }, 1, layers, innerRatio);
    for (const reversed of [false, true]) {
      const start = unit[reversed ? divisions : 0];
      const end = unit[reversed ? 0 : divisions];
      const unitX = end.x - start.x;
      const unitZ = end.z - start.z;
      const denominator = unitX * unitX + unitZ * unitZ;
      const a = (dx * unitX + dz * unitZ) / denominator;
      const b = (dz * unitX - dx * unitZ) / denominator;
      const center = { x: first.x - (a * start.x - b * start.z), z: first.z - (b * start.x + a * start.z) };
      const tolerance = Math.hypot(a, b) * 1e-6;
      const matches = anchors.every((point, i) => {
        const { x, z } = unit[reversed ? divisions - i : i];
        return Math.hypot(point.x - (center.x + a * x - b * z), point.z - (center.z + b * x + a * z)) <= tolerance;
      });
      if (matches) return { layers, innerRatio, center, angle: Math.atan2(b, a), reversed };
    }
  }
  return null;
}

export function spiralWithLayers(spiral: Spiral, layers: number, length: number): Anchor[] {
  const unit = spiralPoints({ x: 0, z: 0 }, 1, layers, spiral.innerRatio);
  const radius = length / measurePath(unit).length;
  const cos = Math.cos(spiral.angle) * radius;
  const sin = Math.sin(spiral.angle) * radius;
  const points = unit.map(({ x, z }) => ({
    x: spiral.center.x + cos * x - sin * z,
    z: spiral.center.z + sin * x + cos * z,
  }));
  return spiral.reversed ? points.reverse() : points;
}
