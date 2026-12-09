import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { productionPlan, type ProductionPlan } from "../../../../packages/core/src/direction";
import { layoutProject, type ProjectLayout } from "../../../../packages/core/src/placement";
import { analyzeSimulation, DominoSimulation, initializePhysics, type ImpactEvent } from "../../../../packages/physics/src/simulation";
import { projectSchema, videoSize, type Project } from "../../../../packages/shared-types/src/project";
import { Scene } from "./Scene";
import { DirectedCamera } from "./ProductionCamera";
import { ProductionEffects } from "./ProductionEffects";
import { productionLens, productionShadows } from "./ProductionView";
import { pixelPipeline } from "./StudioEnvironment";
import { CameraMicrophone } from "./audio";

type RenderControl = {
  prepare: () => Promise<ProductionPlan>;
  frame: (time: number) => void;
  impacts: () => ImpactEvent[];
};

declare global {
  interface Window {
    dominoBoot?: (config: unknown) => Promise<void>;
    dominoRender?: RenderControl;
  }
}

function Driver({ work, runtime, pose, finish }: { work: Work; runtime: RefObject<DominoSimulation | null>; pose: RefObject<Float32Array | null>; finish: RefObject<number> }) {
  const { advance, camera, gl } = useThree();
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) throw new Error("Production rendering requires a perspective camera.");
    const sim = new DominoSimulation(work.project, work.layout.dominoes);
    runtime.current = sim;
    sim.arm();
    const size = videoSize(work.project.export);
    const rig = new DirectedCamera(work.layout.dominoes, work.project.camera, size.width / size.height);
    let plan = productionPlan(work.project, work.project.export.duration, []);
    finish.current = plan.finish;
    let lastTime = -1;
    const previous = sim.transforms.slice();
    let older = 0;
    let newer = 0;
    const composed = new Float32Array(sim.transforms.length);
    const a = new THREE.Quaternion();
    const b = new THREE.Quaternion();
    window.dominoRender = {
      async prepare() {
        const project = work.project;
        if (project.export.mode === "auto" || project.director.enabled || project.director.slowFinal) {
          const analysis = await analyzeSimulation(project, work.layout.dominoes);
          plan = productionPlan(project, analysis.end, analysis.history);
        }
        finish.current = plan.finish;
        return plan;
      },
      frame(shotTime) {
        const time = Math.max(0, Math.min(shotTime, plan.finish));
        while (newer + 1e-8 < time) {
          previous.set(sim.transforms);
          older = newer;
          sim.step();
          newer = sim.stats.time;
        }
        const alpha = newer === older ? 0 : Math.min(1, Math.max(0, (time - older) / (newer - older)));
        const next = sim.transforms;
        for (let offset = 0; offset < next.length; offset += 7) {
          for (let axis = 0; axis < 3; axis++) composed[offset + axis] = previous[offset + axis] + (next[offset + axis] - previous[offset + axis]) * alpha;
          a.fromArray(previous, offset + 3).slerp(b.fromArray(next, offset + 3), alpha).toArray(composed, offset + 3);
        }
        pose.current = composed;
        if (time < lastTime) throw new Error("Production frames must be requested in timestamp order.");
        lastTime = time;
        rig.sample(shotTime, sim.chainFrames, camera, plan);
        advance(Math.max(0, shotTime) * 1000, true);
        gl.getContext().finish();
      },
      impacts() {
        const mic = new DirectedCamera(work.layout.dominoes, work.project.camera, size.width / size.height);
        const micCamera = new THREE.PerspectiveCamera();
        const listener = new CameraMicrophone();
        return sim.impacts.filter(event => event.time <= plan.finish + 1e-6).map(event => {
          if (!event.position) return event;
          mic.sample(event.time, sim.chainFrames, micCamera, plan);
          return listener.impact(event, micCamera, work.project.domino.height);
        });
      },
    };
    window.dominoRender.frame(0);
    work.resolve();
    return () => {
      delete window.dominoRender;
      pose.current = null;
      runtime.current = null;
      sim.dispose();
    };
  }, [work, advance, camera, gl, runtime, pose, finish]);
  return null;
}

type Work = { project: Project; layout: ProjectLayout; resolve: () => void };

export function Offline() {
  const [work, setWork] = useState<Work>();
  const runtime = useRef<DominoSimulation | null>(null);
  const pose = useRef<Float32Array | null>(null);
  const finish = useRef(Infinity);
  useEffect(() => {
    window.dominoBoot = async config => {
      const project = projectSchema.parse(config);
      const layout = layoutProject(project, false);
      if (layout.invalid.length || !layout.dominoes.length) throw new Error(layout.invalid[0] ?? "Add dominoes before export.");
      await initializePhysics();
      await new Promise<void>(resolve => setWork({ project, layout, resolve }));
    };
    return () => { delete window.dominoBoot; };
  }, []);
  return <main className="offline-render">
    {work && <Canvas frameloop="never" dpr={1} shadows={productionShadows}
      gl={pixelPipeline(work.project.look.quality, true)} camera={productionLens}>
      <Scene project={work.project} dominoes={work.layout.dominoes} runtime={runtime} pose={pose} production />
      <ProductionEffects project={work.project} runtime={runtime} finish={finish} />
      <Driver work={work} runtime={runtime} pose={pose} finish={finish} />
    </Canvas>}
  </main>;
}
