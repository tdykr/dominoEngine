import { Crosshair, Grid3X3, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { ProjectLayout } from "../../../../packages/core/src/placement";
import { createTrack } from "../../../../packages/core/src/projects";
import { type Point2 } from "../../../../packages/geometry/src/arc-length";
import { flattenPath, insertAnchor, pointOnCurve, shapeAnchors, smoothPath, transformAnchors, type Shape } from "../../../../packages/geometry/src/paths";
import type { Anchor } from "../../../../packages/shared-types/src/project";
import { Button } from "../components/ui";
import { useStudio, type Tool } from "../state";

type Drag = {
  tool: Tool;
  start: Point2;
  origin: Point2;
  points: Point2[];
  track?: string;
  anchor?: number;
  handle?: "in" | "out";
  piece?: string;
};
type View = { x: number; z: number; scale: number };
const originView = { x: 0, z: 0, scale: 270 };
const minZoomScale = 7;
const maxZoomScale = 2800;
const zoomStep = 1.25;
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);
const pathData = (points: readonly Point2[]) => points.map((point, index) => (index ? "L" : "M") + point.x + " " + point.z).join(" ");

function drawing(tool: Tool, start: Point2, end: Point2, points: Point2[], smoothing: number): Anchor[] {
  if (tool === "freehand") return smoothPath([...points, end], smoothing);
  if (tool === "bezier") {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    return [
      { ...start, out: { x: start.x + dx * 0.28 - dz * 0.26, z: start.z + dz * 0.28 + dx * 0.26 } },
      { ...end, in: { x: end.x - dx * 0.28 + dz * 0.26, z: end.z - dz * 0.28 - dx * 0.26 } },
    ];
  }
  return shapeAnchors(tool as Shape, start, end);
}

function snapPoint(point: Point2, grid: number) {
  return { x: Math.round(point.x / grid) * grid, z: Math.round(point.z / grid) * grid };
}

function moveAnchor(anchor: Anchor, position: Point2): Anchor {
  const dx = position.x - anchor.x;
  const dz = position.z - anchor.z;
  return {
    ...position,
    in: anchor.in && { x: anchor.in.x + dx, z: anchor.in.z + dz },
    out: anchor.out && { x: anchor.out.x + dx, z: anchor.out.z + dz },
  };
}

export function TrackEditor({ layout }: { layout: ProjectLayout }) {
  const state = useStudio();
  const { addTrack } = state;
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [view, setView] = useState<View>(originView);
  const [size, setSize] = useState({ width: 600, height: 460 });
  const [cursor, setCursor] = useState<Point2>({ x: 0, z: 0 });
  const [preview, setPreview] = useState<Anchor[]>([]);
  const [edited, setEdited] = useState<{ id: string; anchors: Anchor[] }>();
  const [pending, setPending] = useState<Point2[]>([]);
  const [manualPreview, setManualPreview] = useState<{ id: string; dx: number; dz: number }>();
  const pixels = 1 / view.scale;
  const viewWidth = size.width * pixels;
  const viewHeight = size.height * pixels;
  const selectedTrack = state.project.tracks.find(track => track.id === state.tracks[0]);
  const unitScale = state.project.units === "cm" ? 100 : 1;

  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const observer = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const zoom = useCallback((factor: number, offsetX = 0, offsetY = 0) => {
    setView(current => {
      const scale = Math.max(minZoomScale, Math.min(maxZoomScale, current.scale * factor));
      if (scale === current.scale) return current;
      const shift = 1 / current.scale - 1 / scale;
      return { x: current.x + offsetX * shift, z: current.z + offsetY * shift, scale };
    });
  }, []);

  useEffect(() => {
    const element = svg.current;
    if (!element) return;

    const wheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      if (drag.current) return;
      const rect = element.getBoundingClientRect();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? rect.height : 1;
      zoom(Math.exp(-event.deltaY * unit * 0.0014),
        event.clientX - rect.left - rect.width / 2,
        event.clientY - rect.top - rect.height / 2);
    };

    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoom]);

  const fit = useCallback(() => {
    const points = state.project.tracks.flatMap(track => [...track.anchors, ...track.manual.map(piece => piece.position)]);
    if (!points.length) { setView(originView); return; }
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const point of points) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minZ = Math.min(minZ, point.z);
      maxZ = Math.max(maxZ, point.z);
    }
    const rect = svg.current?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    setSize({ width: rect.width, height: rect.height });
    const scale = Math.min(1300, rect.width * 0.78 / Math.max(0.2, maxX - minX), rect.height * 0.74 / Math.max(0.2, maxZ - minZ));
    setView({ x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, scale: Math.max(minZoomScale, scale) });
  }, [state.project.tracks]);

  const fittedProject = useRef("");
  useLayoutEffect(() => {
    if (state.project.id !== fittedProject.current) {
      fittedProject.current = state.project.id;
      fit();
    }
  }, [state.project.id, fit]);

  useEffect(() => { setPending([]); setPreview([]); }, [state.tool]);
  const finishPolyline = useCallback(() => {
    if (pending.length > 1) addTrack(pending);
    setPending([]);
  }, [pending, addTrack]);

  useEffect(() => {
    if (state.tool !== "polyline") return;
    const key = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("input, select, textarea, button")) return;
      if (event.key === "Enter") finishPolyline();
      if (event.key === "Escape") setPending([]);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [finishPolyline, state.tool]);

  const markings = useMemo(() => {
    const marks = new Map<string, string[]>();
    for (const domino of layout.dominoes) {
      const list = marks.get(domino.trackId) ?? [];
      list.push("M" + (domino.x - Math.cos(domino.yaw) * domino.style.width * 0.48) + " " +
        (domino.z + Math.sin(domino.yaw) * domino.style.width * 0.48) + "l" +
        (Math.cos(domino.yaw) * domino.style.width * 0.96) + " " + (-Math.sin(domino.yaw) * domino.style.width * 0.96));
      marks.set(domino.trackId, list);
    }
    return new Map([...marks].map(([id, commands]) => [id, commands.join("")]));
  }, [layout.dominoes]);

  function world(clientX: number, clientY: number, snapping = true): Point2 {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect) return { x: 0, z: 0 };
    const clamp = (value: number) => Math.max(-98, Math.min(98, value));
    const point = { x: clamp(view.x + (clientX - rect.left - size.width / 2) * pixels), z: clamp(view.z + (clientY - rect.top - size.height / 2) * pixels) };
    return state.snap && snapping ? snapPoint(point, state.grid) : point;
  }

  function start(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    const target = (event.target as SVGElement).closest<SVGElement>("[data-track-id]");
    const id = target?.dataset.trackId;
    const raw = world(event.clientX, event.clientY, false);
    const point = state.snap ? snapPoint(raw, state.grid) : raw;
    const tool = event.button === 1 ? "pan" : state.tool;
    if (tool === "eraser") {
      const piece = target?.dataset.pieceId;
      if (id && piece) { state.selectPiece(id, piece); useStudio.getState().remove(); }
      else if (id) { state.select(id); useStudio.getState().remove(); }
      return;
    }
    if (tool === "polyline") {
      const last = pending.at(-1);
      if (!last || distance(last, point) > pixels * 3) setPending([...pending, point]);
      return;
    }
    if (tool === "manual") {
      const piece = { id: crypto.randomUUID(), position: point, rotation: 0, elevation: 0, style: {} };
      const track = selectedTrack?.mode === "manual" ? selectedTrack : createTrack([point, { x: point.x + 0.2, z: point.z }], "Manual placement", { mode: "manual" });
      state.mutate(project => {
        const existing = project.tracks.find(row => row.id === track.id);
        if (existing) existing.manual.push(piece);
        else project.tracks.push({ ...track, manual: [piece] });
      });
      state.selectPiece(track.id, piece.id);
      return;
    }
    const anchor = target?.dataset.anchorIndex === undefined ? undefined : Number(target.dataset.anchorIndex);
    const piece = target?.dataset.pieceId;
    const handle = target?.dataset.handle as Drag["handle"];
    if (tool === "select") {
      if (id && piece) {
        if (!state.pieces.includes(piece) || event.shiftKey) state.selectPiece(id, piece, event.shiftKey);
      } else if (id) {
        if (!state.tracks.includes(id) || event.shiftKey || state.pieces.length) state.select(id, event.shiftKey);
        state.anchor(anchor ?? null);
      } else state.select(null);
    }
    drag.current = { tool, start: tool === "pan" ? { x: event.clientX, z: event.clientY } : point,
      origin: { x: view.x, z: view.z }, points: [point], track: id, anchor, handle, piece };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const point = world(event.clientX, event.clientY);
    setCursor(point);
    const data = drag.current;
    if (!data) return;
    if (data.tool === "pan") {
      setView(current => ({ ...current, x: data.origin.x - (event.clientX - data.start.x) * pixels, z: data.origin.z - (event.clientY - data.start.z) * pixels }));
      return;
    }
    if (data.tool === "select") {
      const track = state.project.tracks.find(row => row.id === data.track);
      if (!track) return;
      const dx = point.x - data.start.x;
      const dz = point.z - data.start.z;
      if (data.piece) {
        setManualPreview({ id: data.piece, dx, dz });
      } else if (data.anchor !== undefined) {
        const anchors = track.anchors.map((anchor, index) => index === data.anchor
          ? data.handle ? { ...anchor, [data.handle]: point } : moveAnchor(anchor, point)
          : anchor);
        setEdited({ id: track.id, anchors });
      } else if (Math.hypot(dx, dz) > pixels * 2) {
        setEdited({ id: track.id, anchors: transformAnchors(track.anchors, p => ({ x: p.x + dx, z: p.z + dz })) });
      }
      return;
    }
    const last = data.points.at(-1);
    if (data.tool === "freehand" && last && distance(last, point) > pixels * 3 && data.points.length < 3998) data.points.push(point);
    setPreview(drawing(data.tool, data.start, point, data.points, state.smoothing));
  }

  function end(event: PointerEvent<SVGSVGElement>, cancel = false) {
    const data = drag.current;
    drag.current = null;
    if (!data) return;
    const point = world(event.clientX, event.clientY);
    setPreview([]);
    setEdited(undefined);
    setManualPreview(undefined);
    if (cancel || data.tool === "pan") return;
    if (data.tool === "select") {
      if ((!edited || (!data.handle && distance(data.start, point) < pixels * 2)) && !manualPreview) return;
      state.mutate(project => {
        const track = project.tracks.find(row => row.id === data.track);
        if (!track) return;
        if (edited) track.anchors = edited.anchors;
        if (manualPreview) {
          const ids = state.pieces.includes(manualPreview.id) ? state.pieces : [manualPreview.id];
          for (const piece of track.manual.filter(piece => ids.includes(piece.id))) {
            piece.position = { x: piece.position.x + manualPreview.dx, z: piece.position.z + manualPreview.dz };
          }
        }
      });
      return;
    }
    if (data.points.length < 3 && distance(point, data.start) < pixels * 4) return;
    const anchors = drawing(data.tool, data.start, point, data.points, state.smoothing);
    if (anchors.length > 1) state.addTrack(anchors);
  }

  function addAnchor(clientX: number, clientY: number, id: string) {
    const point = world(clientX, clientY, false);
    const track = state.project.tracks.find(row => row.id === id);
    if (!track) return;
    let segment = 0;
    let parameter = 0.5;
    let nearest = Infinity;
    for (let i = 0; i < track.anchors.length - 1; i++) {
      const a = track.anchors[i];
      const b = track.anchors[i + 1];
      for (let step = 1; step < 32; step++) {
        const t = step / 32;
        const candidate = distance(point, pointOnCurve(a, b, t));
        if (candidate < nearest) { nearest = candidate; segment = i; parameter = t; }
      }
    }
    state.mutate(project => {
      const target = project.tracks.find(row => row.id === id);
      if (target) target.anchors = insertAnchor(track.anchors, segment, parameter);
    });
    state.select(id);
    state.anchor(segment + 1);
  }

  return <div className="track-editor">
    <div className="pane-heading">
      <h2><span className="pane-dot" /> Track Editor <span className="pane-badge">2D</span></h2>
      <div className="pane-actions">
        <Button size="icon" variant={state.snap ? "primary" : "ghost"} title="Toggle grid snapping" aria-label="Toggle grid snapping" onClick={() => useStudio.setState({ snap: !state.snap })}><Grid3X3 /></Button>
        <Button size="icon" variant="ghost" title="Fit tracks" aria-label="Fit tracks" onClick={fit}><Crosshair /></Button>
      </div>
    </div>
    <div className="editor-canvas">
      <svg ref={svg} tabIndex={0} className={"editor-svg tool-" + state.tool} data-testid="track-editor" aria-label="Track drawing canvas"
        aria-keyshortcuts="+ - 0"
        viewBox={[(view.x - viewWidth / 2), (view.z - viewHeight / 2), viewWidth, viewHeight].join(" ")}
        onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={event => end(event, true)}
        onKeyDown={event => {
          if (event.ctrlKey || event.metaKey || event.altKey || drag.current) return;
          if (event.key === "+" || event.key === "=") zoom(zoomStep);
          else if (event.key === "-") zoom(1 / zoomStep);
          else if (event.key === "0") fit();
          else return;
          event.preventDefault();
        }}
        onDoubleClick={event => {
          if (state.tool === "polyline") finishPolyline();
          if (state.tool !== "select") return;
          const id = (event.target as SVGElement).closest<SVGElement>("[data-track-id]")?.dataset.trackId;
          if (id) addAnchor(event.clientX, event.clientY, id);
        }}>
        <defs>
          <pattern id="editor-grid" width={state.grid * Math.max(1, Math.ceil(16 * pixels / state.grid))} height={state.grid * Math.max(1, Math.ceil(16 * pixels / state.grid))} patternUnits="userSpaceOnUse">
            <circle cx={0} cy={0} r={pixels * 1.15} fill="#ffffff" opacity="0.13" />
          </pattern>
          <marker id="track-arrow" markerWidth="6" markerHeight="6" refX="3.5" refY="3" orient="auto" viewBox="0 0 6 6">
            <path d="M0 0L6 3L0 6Z" fill="#edac59" />
          </marker>
        </defs>
        <rect x={view.x - viewWidth / 2} y={view.z - viewHeight / 2} width={viewWidth} height={viewHeight} fill="url(#editor-grid)" />
        <path d={`M${view.x - viewWidth / 2} 0h${viewWidth} M0 ${view.z - viewHeight / 2}v${viewHeight}`} fill="none" stroke="#32383e" vectorEffect="non-scaling-stroke" />
        {state.project.tracks.map(track => {
          const anchors = edited?.id === track.id ? edited.anchors : track.anchors;
          const selected = state.tracks.includes(track.id);
          const path = pathData(flattenPath(anchors));
          const first = anchors[0], last = anchors.at(-1);
          const a = anchors[Math.floor((anchors.length - 1) / 2)];
          const b = anchors[Math.min(anchors.length - 1, Math.floor((anchors.length - 1) / 2) + 1)];
          return <g key={track.id} opacity={track.enabled ? 1 : 0.27}>
            {!edited && track.mode !== "manual" && <path d={markings.get(track.id)} className="editor-marks" vectorEffect="non-scaling-stroke" />}
            {track.mode !== "manual" && <>
              <path d={path} fill="none" className={selected ? "editor-path selected" : "editor-path"} vectorEffect="non-scaling-stroke" />
              <path data-track-id={track.id} d={path} className="editor-hit" vectorEffect="non-scaling-stroke" />
              {a && b && distance(a, b) > pixels * 2 && <path d={pathData([a, b])} stroke="none" markerEnd="url(#track-arrow)" strokeWidth={pixels * 2} pointerEvents="none" />}
              {first && <circle cx={first.x} cy={first.z} r={pixels * 5.1} fill="#86dda8" data-track-id={track.id} />}
              {last && <circle cx={last.x} cy={last.z} r={pixels * 4.6} fill="#cd8a80" data-track-id={track.id} />}
            </>}
            {track.mode === "manual" && track.manual.map(piece => {
              const shift = manualPreview && (manualPreview.id === piece.id || state.pieces.includes(piece.id)) ? manualPreview : undefined;
              const x = piece.position.x + (shift?.dx ?? 0), z = piece.position.z + (shift?.dz ?? 0);
              const width = piece.style.width ?? track.style.width ?? state.project.domino.width;
              const halfWidth = Math.min(pixels * 4, width / 2), halfHeight = Math.min(pixels * 3, width / 2);
              return <rect key={piece.id} x={x - halfWidth} y={z - halfHeight} width={2 * halfWidth} height={2 * halfHeight} rx={pixels}
                data-track-id={track.id} data-piece-id={piece.id} fill={piece.style.color ?? "#dc9d52"} stroke={state.pieces.includes(piece.id) ? "#fff4d7" : "#27211c"}
                vectorEffect="non-scaling-stroke" transform={`rotate(${-piece.rotation * 180 / Math.PI} ${x} ${z})`} />;
            })}
            {selected && track.mode !== "manual" && state.tool === "select" && anchors.map((anchor, index) => (
              <g key={index}>
                {state.activeAnchor === index && (["in", "out"] as const).map(side => {
                  const p = anchor[side];
                  return p && <g key={side}>
                    <line x1={anchor.x} y1={anchor.z} x2={p.x} y2={p.z} stroke="#e3c987" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                    <rect x={p.x - pixels * 4} y={p.z - pixels * 4} width={pixels * 8} height={pixels * 8} fill="#f7d993"
                      data-track-id={track.id} data-anchor-index={index} data-handle={side} />
                  </g>;
                })}
                <circle cx={anchor.x} cy={anchor.z} r={pixels * (state.activeAnchor === index ? 5.5 : 3.5)} className="editor-anchor"
                  fill={state.activeAnchor === index ? "#fbb768" : "#1f2427"} stroke="#fbb768" vectorEffect="non-scaling-stroke"
                  data-testid="track-anchor" data-track-id={track.id} data-anchor-index={index} />
              </g>
            ))}
          </g>;
        })}
        {!!pending.length && <path d={pathData([...pending, cursor])} className="editor-preview" vectorEffect="non-scaling-stroke" />}
        {!!preview.length && <path d={pathData(flattenPath(preview))} className="editor-preview" vectorEffect="non-scaling-stroke" />}
      </svg>
      {!state.project.tracks.length && state.tool === "select" && <div className="editor-empty">Choose a drawing tool to create a track.</div>}
      <div className="editor-footer">
        <span>{(cursor.x * unitScale).toFixed(1)}, {(cursor.z * unitScale).toFixed(1)} {state.project.units}</span>
        {state.tool === "polyline" && <span>Click points · Enter to finish</span>}
        <div className="zoom-controls" role="group" aria-label="Map zoom">
          <Button size="icon" variant="ghost" aria-label="Zoom out" title="Zoom out (-)" onClick={() => zoom(1 / zoomStep)}><Minus /></Button>
          <button className="zoom-value" onClick={fit} title="Fit tracks (0)">{Math.round(view.scale / originView.scale * 100)}%</button>
          <Button size="icon" variant="ghost" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoom(zoomStep)}><Plus /></Button>
        </div>
      </div>
    </div>
  </div>;
}
