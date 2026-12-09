import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { layoutProject, type ProjectLayout } from "../../../../packages/core/src/placement";
import { DominoSimulation, initializePhysics, type ImpactEvent } from "../../../../packages/physics/src/simulation";
import { projectSchema, type Project } from "../../../../packages/shared-types/src/project";
import { frameCamera, sceneBounds, Scene } from "./Scene";

type RenderControl = {
  probe: (limit: number) => Promise<number>;
  frame: (time: number) => void;
  impacts: () => ImpactEvent[];
};

declare global {
  interface Window {
    dominoBoot?: (config: unknown) => Promise<void>;
    dominoRender?: RenderControl;
  }
}

function Driver({ work, runtime, pose }: { work: Work; runtime: RefObject<DominoSimulation | null>; pose: RefObject<Float32Array | null> }) {
  const { advance, camera, gl, size } = useThree();
  useEffect(() => {
    const sim = new DominoSimulation(work.project, work.layout.dominoes);
    runtime.current = sim;
    sim.arm();
    const bounds = sceneBounds(work.layout.dominoes);
    let previous = sim.transforms.slice();
    let older = 0;
    let newer = 0;
    const composed = new Float32Array(sim.transforms.length);
    const a = new THREE.Quaternion();
    const b = new THREE.Quaternion();
    window.dominoRender = {
      async probe(limit) {
        const trial = new DominoSimulation(work.project, work.layout.dominoes);
        trial.arm();
        let completeAt: number | null = null;
        try {
          while (trial.stats.time < limit && !trial.stats.still) {
            for (let tick = 0; tick < 120 && trial.stats.time < limit && !trial.stats.still; tick++) {
              trial.step(false);
              if (trial.stats.fallen !== trial.stats.total) continue;
              completeAt ??= trial.stats.time;
              if (trial.stats.time - completeAt >= 0.8) return trial.stats.time;
            }
            await new Promise(resolve => setTimeout(resolve, 0));
          }
          return Math.min(limit, Math.max(0.25, trial.stats.time));
        } finally { trial.dispose(); }
      },
      frame(time) {
        while (newer + 1e-8 < time) {
          previous = sim.transforms.slice();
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
        frameCamera(camera, work.project.camera, bounds, time, size.width / size.height, "shot");
        advance(time * 1000, true);
        gl.getContext().finish();
      },
      impacts: () => sim.impacts,
    };
    window.dominoRender.frame(0);
    work.resolve();
    return () => {
      delete window.dominoRender;
      pose.current = null;
      runtime.current = null;
      sim.dispose();
    };
  }, [work, advance, camera, size.width, size.height, gl, runtime, pose]);
  return null;
}

type Work = { project: Project; layout: ProjectLayout; resolve: () => void };

export function Offline() {
  const [work, setWork] = useState<Work>();
  const runtime = useRef<DominoSimulation | null>(null);
  const pose = useRef<Float32Array | null>(null);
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
    {work && <Canvas frameloop="never" dpr={1} shadows
      gl={{ antialias: true, preserveDrawingBuffer: true, toneMapping: THREE.ACESFilmicToneMapping }}
      camera={{ near: 0.005, far: 500, position: [1, 1, 1] }}>
      <Scene project={work.project} dominoes={work.layout.dominoes} runtime={runtime} pose={pose} offline />
      <Driver work={work} runtime={runtime} pose={pose} />
    </Canvas>}
  </main>;
}
