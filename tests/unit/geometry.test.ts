import { describe, expect, it } from "vitest";
import { measurePath } from "../../packages/geometry/src/arc-length";
import { flattenPath, insertAnchor, mergePaths, pointOnCurve, reversePath, smoothPath, spiralPoints, transformAnchors } from "../../packages/geometry/src/paths";
import { recognizeSpiral, spiralWithLayers } from "../../packages/geometry/src/spiral";

describe("world-space paths", () => {
  it("changes the turns of a moved, rotated and reversed Rainbow Spiral without changing its length", () => {
    const original = spiralPoints({ x: 0, z: 0 }, 2, 3, 0.26);
    const reversed = reversePath(transformAnchors(original, ({ x, z }) => ({ x: 4 - z, z: 6 + x })));
    const spiral = recognizeSpiral(reversed);
    expect(spiral).toMatchObject({ layers: 3, reversed: true });
    if (!spiral) throw new Error("Spiral was not recognized.");
    const length = measurePath(reversed).length;
    const fiveLayers = spiralWithLayers(spiral, 5, length);
    const rebuilt = recognizeSpiral(fiveLayers);
    expect(rebuilt).toMatchObject({ layers: 5, reversed: true });
    expect(rebuilt?.center.x).toBeCloseTo(4);
    expect(rebuilt?.center.z).toBeCloseTo(6);
    expect(rebuilt?.angle).toBeCloseTo(Math.PI / 2);
    expect(measurePath(fiveLayers).length).toBeCloseTo(length, 8);
    fiveLayers[10].x += 0.02;
    expect(recognizeSpiral(fiveLayers)).toBeNull();
  });

  it("accumulates arc length and ignores duplicate points", () => {
    const path = measurePath([{ x: 0, z: 0 }, { x: 0, z: 0 }, { x: 3, z: 0 }, { x: 3, z: 4 }]);
    expect(path.length).toBe(7);
    expect(path.sample(5)).toEqual({ point: { x: 3, z: 2 }, tangent: { x: 0, z: 1 } });
    expect(path.sample(8).point).toEqual({ x: 3, z: 4 });
    expect(path.sample(-1).point).toEqual({ x: 0, z: 0 });
  });

  it("interpolates quadratic and cubic B?zier curves", () => {
    const a = { x: 0, z: 0, out: { x: 0, z: 2 } };
    expect(pointOnCurve(a, { x: 2, z: 0 }, 0.5)).toEqual({ x: 0.5, z: 1 });
    const b = { x: 2, z: 0, in: { x: 2, z: 2 } };
    expect(pointOnCurve(a, b, 0.5)).toEqual({ x: 1, z: 1.5 });
    expect(measurePath(flattenPath([a, b])).length).toBeGreaterThan(3);
  });

  it("preserves cubic geometry when inserting an anchor", () => {
    const a = { x: 0, z: 0, out: { x: 0, z: 2 } };
    const b = { x: 2, z: 0, in: { x: 2, z: 2 } };
    const [start, middle, end] = insertAnchor([a, b], 0, 0.5);
    expect(pointOnCurve(start, middle, 0.5)).toEqual(pointOnCurve(a, b, 0.25));
    expect(pointOnCurve(middle, end, 0.5)).toEqual(pointOnCurve(a, b, 0.75));
  });

  it("reverses the travel direction and swaps the curve handles", () => {
    const a = { x: 0, z: 0, out: { x: 0, z: 2 } };
    const b = { x: 2, z: 0, in: { x: 2, z: 2 } };
    const reversed = reversePath([a, b]);
    expect(reversed[0].out).toEqual(b.in);
    expect(pointOnCurve(reversed[0], reversed[1], 0.75)).toEqual(pointOnCurve(a, b, 0.25));
  });

  it("merges compatible endpoints and declines disconnected paths", () => {
    const a = [{ x: 0, z: 0 }, { x: 1, z: 0 }];
    expect(mergePaths(a, [{ x: 1.01, z: 0 }, { x: 2, z: 0 }])).toHaveLength(3);
    expect(mergePaths(a, [{ x: 2, z: 0 }, { x: 3, z: 0 }])).toBeNull();
  });

  it("simplifies freehand output and retains smoothing handles", () => {
    const result = smoothPath([{ x: 0, z: 0 }, { x: 0.1, z: 0 }, { x: 0.2, z: 0 }, { x: 0.3, z: 0.1 }], 0.5);
    expect(result).toHaveLength(3);
    expect(result[1].in).toBeDefined();
  });
});
