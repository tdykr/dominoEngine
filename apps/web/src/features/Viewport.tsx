import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Box, Hand, Maximize2 } from "lucide-react";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref, type RefObject } from "react";
import * as THREE from "three";
import { create } from "zustand";
import type { ProjectLayout } from "../../../../packages/core/src/placement";
import { DominoSimulation, initializePhysics, type SimulationStats } from "../../../../packages/physics/src/simulation";
import type { Project } from "../../../../packages/shared-types/src/project";
import { Button } from "../components/ui";
import { useStudio } from "../state";
import { ImpactAudio } from "./audio";
import { Scene, type ViewMode } from "./Scene";

const initialStats = (total: number): SimulationStats => ({ time: 0, fallen: 0, total, active: 0, lastFallen: null, stepMs: 0, stuck: false, still: false });
type Playback = {
  playing: boolean;
  speed: number;
  stats: SimulationStats;
  furthest: number;
  fps: number;
  drawingMs: number;
  ready: boolean;
};

export const usePlayback = create<Playback>(() => ({
  playing: false, speed: 1, stats: initialStats(0), furthest: 0, fps: 0, drawingMs: 0, ready: false,
}));

export type Transport = { toggle: () => void; reset: () => void; step: () => void; seek: (time: number) => void };

function Clock({ runtime, audio }: { runtime: RefObject<DominoSimulation | null>; audio: ImpactAudio }) {
  const clock = useRef({ runtime: null as DominoSimulation | null, buffer: 0, report: 0, frames: 0, impact: 0, drawingMs: 0, lastTime: 0 });
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => usePlayback.subscribe((next, previous) => {
    if (next.ready !== previous.ready || next.playing !== previous.playing || next.stats.time !== previous.stats.time) invalidate();
  }), [invalidate]);
  useFrame((state, delta) => {
    const sim = runtime.current;
    const timer = clock.current;
    const playback = usePlayback.getState();
    if (timer.runtime !== sim || (sim && sim.stats.time < timer.lastTime)) {
      timer.runtime = sim;
      timer.buffer = 0;
      timer.impact = 0;
    }
    if (sim && playback.playing) {
      timer.buffer += Math.min(0.1, delta) * playback.speed;
      let steps = 0;
      while (timer.buffer >= sim.dt && steps < 48) {
        sim.step(false);
        timer.buffer -= sim.dt;
        steps++;
      }
      if (steps) sim.advance(sim.stats.time);
      while (timer.impact < sim.impacts.length) audio.play(sim.impacts[timer.impact++], sim.project.audio);
      if (sim.stats.still || sim.stats.time >= 120) {
        usePlayback.setState({ playing: false, stats: { ...sim.stats }, furthest: Math.max(playback.furthest, sim.stats.time) });
      }
    } else if (sim) {
      timer.impact = sim.impacts.length;
    }
    if (sim) timer.lastTime = sim.stats.time;
    timer.report += delta;
    timer.frames++;
    if (timer.report >= 0.25) {
      usePlayback.setState({
        fps: Math.round(timer.frames / timer.report),
        drawingMs: timer.drawingMs,
        stats: sim ? { ...sim.stats } : playback.stats,
        furthest: Math.max(playback.furthest, sim?.stats.time ?? 0),
      });
      timer.frames = 0;
      timer.report = 0;
    }
    state.gl.info.autoReset = true;
  }, -3);
  useFrame(state => {
    const start = performance.now();
    state.gl.render(state.scene, state.camera);
    clock.current.drawingMs = performance.now() - start;
  }, 1);
  return null;
}

const viewModes: [ViewMode, string][] = [
  ["perspective", "Perspective"], ["ortho", "Orthographic"], ["top", "Top"], ["front", "Front"], ["side", "Side"], ["shot", "Export camera"],
];

export function Viewport({ project, layout, transport }: { project: Project; layout: ProjectLayout; transport: Ref<Transport> }) {
  const root = useRef<HTMLDivElement>(null);
  const runtime = useRef<DominoSimulation | null>(null);
  const audio = useMemo(() => new ImpactAudio(), []);
  const [mode, setMode] = useState<ViewMode>("perspective");
  const [push, setPush] = useState(false);
  const [error, setError] = useState("");
  const ready = usePlayback(state => state.ready);
  const playing = usePlayback(state => state.playing);

  const rebuild = useCallback(() => {
    runtime.current?.dispose();
    runtime.current = new DominoSimulation(project, layout.dominoes);
    return runtime.current;
  }, [project, layout.dominoes]);

  useEffect(() => {
    let cancelled = false;
    usePlayback.setState({ playing: false, ready: false, stats: initialStats(layout.dominoes.length), furthest: 0 });
    initializePhysics().then(() => {
      if (cancelled) return;
      rebuild();
      setError("");
      usePlayback.setState({ ready: true });
    }).catch(error => { if (!cancelled) setError(error instanceof Error ? error.message : String(error)); });
    return () => {
      cancelled = true;
      audio.stop();
      runtime.current?.dispose();
      runtime.current = null;
    };
  }, [audio, rebuild, layout.dominoes.length]);

  useImperativeHandle(transport, () => ({
    toggle() {
      const sim = runtime.current;
      if (!sim || !sim.dominoes.length) return;
      const playing = usePlayback.getState().playing;
      if (!playing) {
        audio.enable();
        sim.arm();
      } else audio.stop();
      usePlayback.setState({
        playing: !playing,
        stats: { ...sim.stats },
        furthest: Math.max(usePlayback.getState().furthest, sim.stats.time),
      });
    },
    reset() {
      if (!runtime.current) return;
      audio.stop();
      const sim = rebuild();
      usePlayback.setState({ playing: false, stats: { ...sim.stats }, furthest: 0 });
    },
    step() {
      const sim = runtime.current;
      if (!sim || !sim.dominoes.length) return;
      sim.arm();
      sim.step();
      usePlayback.setState({ playing: false, stats: { ...sim.stats }, furthest: Math.max(usePlayback.getState().furthest, sim.stats.time) });
    },
    seek(time) {
      let sim = runtime.current;
      if (!sim || !sim.dominoes.length) return;
      audio.stop();
      if (time < sim.stats.time) sim = rebuild();
      sim.arm();
      sim.advance(time);
      usePlayback.setState({ playing: false, stats: { ...sim.stats } });
    },
  }), [audio, rebuild]);

  function click(index: number) {
    const domino = layout.dominoes[index];
    if (!domino) return;
    const sim = runtime.current;
    if (sim && (push || project.simulation.trigger === "manual")) {
      audio.enable();
      sim.push(index);
      usePlayback.setState({ playing: true, stats: { ...sim.stats } });
      return;
    }
    const state = useStudio.getState();
    const track = project.tracks.find(track => track.id === domino.trackId);
    if (track?.mode === "manual") state.selectPiece(domino.trackId, domino.id);
    else state.select(domino.trackId);
  }

  const orthographic = mode === "ortho" || mode === "top" || mode === "front" || mode === "side";
  return <div className="viewport" ref={root}>
    <div className="pane-heading">
      <h2><Box size={15} /> 3D Viewport</h2>
      <div className="pane-actions">
        <select className="view-select" aria-label="3D view angle" value={mode} onChange={event => setMode(event.target.value as ViewMode)}>
          {viewModes.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
        <Button size="icon" variant={push ? "primary" : "ghost"} title="Push domino on click" aria-label="Push domino on click" aria-pressed={push} onClick={() => setPush(!push)}><Hand /></Button>
        <Button size="icon" variant="ghost" title="Toggle fullscreen" aria-label="Toggle fullscreen" onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen();
          else void root.current?.requestFullscreen();
        }}><Maximize2 /></Button>
      </div>
    </div>
    <div className="viewport-canvas">
      <Canvas key={String(orthographic)} frameloop={playing ? "always" : "demand"} orthographic={orthographic} shadows dpr={project.look.quality === "low" ? 1 : [1, 1.5]}
        gl={{ antialias: project.look.quality !== "low", toneMapping: THREE.ACESFilmicToneMapping }}
        camera={{ near: 0.005, far: 500, position: [1, 1, 1] }} fallback={<div className="viewport-error">WebGL 2 is unavailable.</div>}>
        <Clock runtime={runtime} audio={audio} />
        <Scene project={project} dominoes={layout.dominoes} runtime={runtime} mode={mode} onClick={click} />
      </Canvas>
      <div className="viewport-caption">
        <span className={ready ? "status-dot" : "status-dot idle"} />
        {error || (ready ? layout.dominoes.length ? (push ? "Click a domino to push" : "Rapier ready") : "Empty scene" : "Loading physics")}
      </div>
    </div>
  </div>;
}
