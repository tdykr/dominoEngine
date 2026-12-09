import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Box, Clapperboard, Hand, Maximize2 } from "lucide-react";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref, type RefObject } from "react";
import * as THREE from "three";
import { presentationTime, productionPlan, sourceTime, type ProductionPlan } from "../../../../packages/core/src/direction";
import type { ProjectLayout } from "../../../../packages/core/src/placement";
import { analyzeSimulation, DominoSimulation, initializePhysics, physicsKey } from "../../../../packages/physics/src/simulation";
import type { Project } from "../../../../packages/shared-types/src/project";
import { Button } from "../components/ui";
import { useStudio } from "../state";
import { CameraMicrophone, ImpactAudio } from "./audio";
import { ProductionPreview } from "./ProductionView";
import { Scene, type ViewMode } from "./Scene";
import { initialStats, usePlayback } from "./playback";

export { usePlayback } from "./playback";

export type Transport = { toggle: () => void; reset: () => void; step: () => void; seek: (time: number) => void };

function Clock({ runtime, audio, sound, production, speed, plan, shotTime, pendingShotTime, productionCamera }: {
  runtime: RefObject<DominoSimulation | null>; audio: ImpactAudio; sound: Project["audio"]; production: boolean; speed: number;
  plan?: ProductionPlan; shotTime: RefObject<number>;
  pendingShotTime: RefObject<number | null>;
  productionCamera: RefObject<THREE.Camera | null>;
}) {
  const microphone = useMemo(() => new CameraMicrophone(), []);
  const clock = useRef({ runtime: null as DominoSimulation | null, buffer: 0, report: 0, frames: 0, impact: 0, drawingMs: 0,
    lastTime: 0, plan: undefined as ProductionPlan | undefined });
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => usePlayback.subscribe((next, previous) => {
    if (next.ready !== previous.ready || next.playing !== previous.playing || next.stats.time !== previous.stats.time) invalidate();
  }), [invalidate]);
  useFrame((state, delta) => {
    const sim = runtime.current;
    const timer = clock.current;
    const playback = usePlayback.getState();
    if (pendingShotTime.current !== null || timer.runtime !== sim || (sim && sim.stats.time !== timer.lastTime) || timer.plan !== plan) {
      const rewound = timer.runtime !== sim || (sim && sim.stats.time < timer.lastTime);
      timer.runtime = sim;
      timer.buffer = 0;
      timer.impact = rewound ? 0 : sim?.impacts.length ?? 0;
      timer.plan = plan;
      shotTime.current = pendingShotTime.current ?? (sim?.stats.time || Math.min(0, plan?.start ?? 0));
      pendingShotTime.current = null;
    }
    if (sim && playback.playing) {
      const elapsed = Math.min(0.1, delta) * playback.speed;
      let done = false;
      if (plan) {
        const actionEnd = presentationTime(plan, plan.finish);
        const current = shotTime.current > plan.finish ? actionEnd + shotTime.current - plan.finish : presentationTime(plan, shotTime.current);
        const next = Math.min(actionEnd + plan.hold, Math.max(0, current) + elapsed);
        shotTime.current = sourceTime(plan, next);
        const physical = Math.min(plan.finish, shotTime.current, sim.stats.time + sim.dt * 48);
        if (physical > sim.stats.time) sim.advance(physical);
        if (physical < Math.min(plan.finish, shotTime.current)) shotTime.current = physical;
        done = next >= actionEnd + plan.hold && shotTime.current >= plan.finish;
      } else {
        timer.buffer += elapsed * (production ? speed : 1);
        let steps = 0;
        while (timer.buffer >= sim.dt && steps < 48) {
          sim.step(false);
          timer.buffer -= sim.dt;
          steps++;
        }
        if (steps) sim.advance(sim.stats.time);
        shotTime.current = sim.stats.time;
        done = sim.stats.still || sim.stats.time >= 120;
      }
      while (timer.impact < sim.impacts.length) {
        const event = sim.impacts[timer.impact++];
        const camera = production ? productionCamera.current : null;
        audio.play(camera ? microphone.impact(event, camera, sim.project.domino.height) : event, sound);
      }
      if (done) {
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
    if (production) return;
    const start = performance.now();
    state.gl.render(state.scene, state.camera);
    clock.current.drawingMs = performance.now() - start;
  }, 1);
  return null;
}

const viewModes: [ViewMode, string][] = [
  ["perspective", "Perspective"], ["ortho", "Orthographic"], ["top", "Top"], ["front", "Front"], ["side", "Side"],
];

export function Viewport({ project, layout, transport }: { project: Project; layout: ProjectLayout; transport: Ref<Transport> }) {
  const root = useRef<HTMLDivElement>(null);
  const runtime = useRef<DominoSimulation | null>(null);
  const audio = useMemo(() => new ImpactAudio(), []);
  const [mode, setMode] = useState<ViewMode>("perspective");
  const [production, setProduction] = useState(false);
  const shotTime = useRef(0);
  const pendingShotTime = useRef<number | null>(null);
  const productionCamera = useRef<THREE.Camera | null>(null);
  const [push, setPush] = useState(false);
  const [error, setError] = useState("");
  const ready = usePlayback(state => state.ready);
  const playing = usePlayback(state => state.playing);
  const { id, simulation, audio: { threshold } } = project;
  const bodyKey = useMemo(() => physicsKey({ id, simulation, audio: { threshold } }, layout.dominoes), [id, simulation, threshold, layout.dominoes]);
  const latest = useRef({ project, dominoes: layout.dominoes });
  const analyzeKey = production && (project.director.enabled || project.director.slowFinal)
    ? JSON.stringify([bodyKey, project.export.mode, project.export.duration]) : "";
  const [analysis, setAnalysis] = useState<(Awaited<ReturnType<typeof analyzeSimulation>> & { key: string })>();
  const [analysisError, setAnalysisError] = useState("");
  useEffect(() => {
    latest.current = { project, dominoes: layout.dominoes };
    if (runtime.current?.dominoes.length === layout.dominoes.length) runtime.current.setPresentation(layout.dominoes);
  }, [project, layout.dominoes]);
  useEffect(() => {
    if (!analyzeKey || !latest.current.dominoes.length) return;
    const abort = new AbortController();
    const { project, dominoes } = latest.current;
    void initializePhysics().then(() => analyzeSimulation(project, dominoes, abort.signal)).then(result => {
      if (!abort.signal.aborted) { setAnalysis({ ...result, key: analyzeKey }); setAnalysisError(""); }
    }).catch(error => { if (!abort.signal.aborted) setAnalysisError(String(error)); });
    return () => abort.abort();
  }, [analyzeKey]);
  const plan = useMemo(() => analyzeKey && analysis?.key === analyzeKey ? productionPlan(project, analysis.end, analysis.history) : undefined,
    [analysis, analyzeKey, project]);

  const rebuild = useCallback(() => {
    runtime.current?.dispose();
    runtime.current = new DominoSimulation(latest.current.project, latest.current.dominoes);
    return runtime.current;
  }, []);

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
  }, [audio, bodyKey, rebuild, layout.dominoes.length]);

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
    <div className="pane-heading" hidden={production}>
      <h2><Box size={15} /> 3D Viewport</h2>
      <div className="pane-actions">
        <select className="view-select" aria-label="3D view angle" value={mode} onChange={event => setMode(event.target.value as ViewMode)}>
          {viewModes.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
        <Button size="small" variant="ghost" aria-label="Open production camera preview" onClick={() => setProduction(true)}><Clapperboard /> Production</Button>
        <Button size="icon" variant={push ? "primary" : "ghost"} title="Push domino on click" aria-label="Push domino on click" aria-pressed={push} onClick={() => setPush(!push)}><Hand /></Button>
        <Button size="icon" variant="ghost" title="Toggle fullscreen" aria-label="Toggle fullscreen" onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen();
          else void root.current?.requestFullscreen();
        }}><Maximize2 /></Button>
      </div>
    </div>
    <div className={production ? "viewport-canvas editor-view-inactive" : "viewport-canvas"} aria-hidden={production}>
      <Canvas key={String(orthographic)} frameloop={playing ? "always" : "demand"} orthographic={orthographic} shadows dpr={project.look.quality === "low" ? 1 : [1, 1.5]}
        gl={{ antialias: project.look.quality !== "low", toneMapping: THREE.ACESFilmicToneMapping }}
        camera={{ near: 0.005, far: 500, position: [1, 1, 1] }} fallback={<div className="viewport-error">WebGL 2 is unavailable.</div>}>
        <Clock runtime={runtime} audio={audio} sound={project.audio} production={production} speed={project.camera.playbackSpeed}
          plan={plan} shotTime={shotTime} pendingShotTime={pendingShotTime} productionCamera={productionCamera} />
        <Scene project={project} dominoes={layout.dominoes} runtime={runtime} mode={mode} onClick={click} />
      </Canvas>
      <div className="viewport-caption">
        <span className={ready ? "status-dot" : "status-dot idle"} />
        {error || (ready ? layout.dominoes.length ? (push ? "Click a domino to push" : "Rapier ready") : "Empty scene" : "Loading physics")}
      </div>
    </div>
    {production && <ProductionPreview project={project} dominoes={layout.dominoes} runtime={runtime} playing={playing}
      plan={plan} shotTime={shotTime} preparing={!!analyzeKey && !plan} error={analysisError} productionCamera={productionCamera}
      onSeek={time => {
        const sim = rebuild();
        sim.arm();
        sim.advance(Math.max(0, Math.min(plan?.finish ?? time, time)));
        pendingShotTime.current = shotTime.current = time;
        audio.stop();
        usePlayback.setState({ playing: false, stats: { ...sim.stats }, furthest: Math.max(sim.stats.time, usePlayback.getState().furthest) });
      }} onClose={() => setProduction(false)} />}
  </div>;
}
