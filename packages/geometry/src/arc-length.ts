export type Point2 = Readonly<{ x: number; z: number }>;

type Segment = {
  start: Point2;
  tangent: Point2;
  startDistance: number;
  endDistance: number;
};

export function measurePath(points: readonly Point2[]) {
  const segments: Segment[] = [];
  let length = 0;

  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1];
    const end = points[i];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const segmentLength = Math.hypot(dx, dz);
    if (segmentLength === 0) continue;

    segments.push({
      start,
      tangent: { x: dx / segmentLength, z: dz / segmentLength },
      startDistance: length,
      endDistance: length + segmentLength,
    });
    length += segmentLength;
  }

  function sample(distance: number) {
    if (!Number.isFinite(distance)) throw new RangeError("Distance must be finite");
    const position = Math.max(0, Math.min(distance, length));
    let low = 0;
    let high = segments.length - 1;

    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (segments[mid].endDistance <= position) low = mid + 1;
      else high = mid;
    }

    const segment = segments[low];
    if (!segment) throw new RangeError("Path must have a nonzero length");
    const offset = position - segment.startDistance;

    return {
      point: {
        x: segment.start.x + segment.tangent.x * offset,
        z: segment.start.z + segment.tangent.z * offset,
      },
      tangent: segment.tangent,
    };
  }

  return { length, sample };
}
