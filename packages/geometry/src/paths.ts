import type { Anchor } from "../../shared-types/src/project";
import type { Point2 } from "./arc-length";

export type Shape = "line" | "spiral" | "circle" | "ellipse" | "rectangle" | "zigzag" | "sine" | "quadratic";

export function interpolate(a: Point2, b: Point2, t: number): Point2 {
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}

export function pointOnCurve(a: Anchor, b: Anchor, t: number): Point2 {
  if (a.out && b.in) {
    const ab = interpolate(a, a.out, t);
    const bc = interpolate(a.out, b.in, t);
    const cd = interpolate(b.in, b, t);
    return interpolate(interpolate(ab, bc, t), interpolate(bc, cd, t), t);
  }
  const handle = a.out ?? b.in;
  return handle
    ? interpolate(interpolate(a, handle, t), interpolate(handle, b, t), t)
    : interpolate(a, b, t);
}

export function flattenPath(anchors: readonly Anchor[]) {
  if (!anchors.length) return [];
  const points: Point2[] = [anchors[0]];
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1];
    const b = anchors[i];
    const curved = a.out || b.in;
    const divisions = curved ? 48 : 1;
    for (let j = 1; j <= divisions; j++) points.push(pointOnCurve(a, b, j / divisions));
  }
  return points;
}

function pointLineDistanceSquared(point: Point2, from: Point2, to: Point2) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const span = dx * dx + dz * dz;
  const projection = span ? Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.z - from.z) * dz) / span)) : 0;
  return (point.x - from.x - dx * projection) ** 2 + (point.z - from.z - dz * projection) ** 2;
}

export function simplifyPath(points: readonly Point2[], tolerance: number): Point2[] {
  if (points.length < 3 || tolerance <= 0) return [...points];
  const keep = new Set([0, points.length - 1]);
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const segment = stack.pop();
    if (!segment) break;
    const [from, to] = segment;
    let threshold = tolerance ** 2;
    let best = from;
    for (let i = from + 1; i < to; i++) {
      const distance = pointLineDistanceSquared(points[i], points[from], points[to]);
      if (distance > threshold) {
        threshold = distance;
        best = i;
      }
    }
    if (best === from) continue;
    keep.add(best);
    stack.push([from, best], [best, to]);
  }
  return points.filter((_, i) => keep.has(i));
}

export function smoothPath(points: readonly Point2[], smoothing: number): Anchor[] {
  const cleaned = simplifyPath(points, 0.001 + smoothing * 0.018);
  return cleaned.map((point, i) => {
    if (!smoothing) return point;
    const left = cleaned[i - 1] ?? point;
    const right = cleaned[i + 1] ?? point;
    const factor = smoothing * 0.18;
    const dx = (right.x - left.x) * factor;
    const dz = (right.z - left.z) * factor;
    return {
      ...point,
      in: i > 0 ? { x: point.x - dx, z: point.z - dz } : undefined,
      out: i < cleaned.length - 1 ? { x: point.x + dx, z: point.z + dz } : undefined,
    };
  });
}

export function transformAnchors(anchors: readonly Anchor[], transform: (point: Point2) => Point2) {
  return anchors.map(anchor => ({
    ...transform(anchor),
    in: anchor.in && transform(anchor.in),
    out: anchor.out && transform(anchor.out),
  }));
}

export function reversePath(anchors: readonly Anchor[]) {
  return [...anchors].reverse().map(anchor => ({ ...anchor, in: anchor.out, out: anchor.in }));
}

export function insertAnchor(anchors: readonly Anchor[], segment: number, t: number): Anchor[] {
  const a = anchors[segment];
  const b = anchors[segment + 1];
  if (!a || !b || t <= 0 || t >= 1) return [...anchors];
  const point = pointOnCurve(a, b, t);
  let start = a;
  let middle: Anchor = point;
  let end = b;
  if (a.out && b.in) {
    const p = interpolate(a, a.out, t);
    const q = interpolate(a.out, b.in, t);
    const r = interpolate(b.in, b, t);
    start = { ...a, out: p };
    middle = { ...point, in: interpolate(p, q, t), out: interpolate(q, r, t) };
    end = { ...b, in: r };
  } else {
    const handle = a.out ?? b.in;
    if (handle) {
      start = { ...a, out: interpolate(a, handle, t) };
      middle = { ...point, out: interpolate(handle, b, t) };
      end = { ...b, in: undefined };
    }
  }
  return [...anchors.slice(0, segment), start, middle, end, ...anchors.slice(segment + 2)];
}

export function mergePaths(first: readonly Anchor[], second: readonly Anchor[], tolerance = 0.05) {
  const end = first.at(-1);
  const start = second[0];
  if (!end || !start || Math.hypot(end.x - start.x, end.z - start.z) > tolerance) return null;
  return [...first.slice(0, -1), { ...end, out: start.out }, ...second.slice(1)];
}

export const defaultSpiralLayers = 2.6;
export const spiralSamplesPerTurn = 42;

export function spiralPoints(center: Point2, radius: number, turns = defaultSpiralLayers, inner = radius * 0.17) {
  const divisions = Math.ceil(turns * spiralSamplesPerTurn);
  return Array.from({ length: divisions + 1 }, (_, i) => {
    const t = i / divisions;
    const angle = t * turns * Math.PI * 2;
    const r = inner + (radius - inner) * t;
    return { x: center.x + Math.cos(angle) * r, z: center.z + Math.sin(angle) * r };
  });
}

export function shapeAnchors(shape: Shape, a: Point2, b: Point2): Anchor[] {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  if (shape === "line") return [a, b];
  if (shape === "quadratic") return [{ ...a, out: { x: a.x + dx * 0.35 - dz * 0.35, z: a.z + dz * 0.35 + dx * 0.35 } }, b];
  if (shape === "spiral") return spiralPoints(a, Math.hypot(dx, dz));
  if (shape === "rectangle") return [a, { x: b.x, z: a.z }, b, { x: a.x, z: b.z }, a];
  if (shape === "circle" || shape === "ellipse") {
    const rx = Math.abs(dx);
    const rz = shape === "circle" ? rx : Math.abs(dz);
    return Array.from({ length: 81 }, (_, i) => {
      const angle = i / 80 * Math.PI * 2;
      return { x: a.x + Math.cos(angle) * rx, z: a.z + Math.sin(angle) * rz };
    });
  }
  const steps = shape === "sine" ? 68 : 12;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const offset = shape === "sine" ? Math.sin(t * Math.PI * 6) : i % 2 ? 1 : -1;
    return { x: a.x + dx * t - dz * offset * 0.15, z: a.z + dz * t + dx * offset * 0.15 };
  });
}
