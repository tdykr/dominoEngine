import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Clapperboard } from "lucide-react";
import { useEffect, useMemo, useRef, type CSSProperties, type RefObject } from "react";
import { PCFShadowMap, PerspectiveCamera, type Camera } from "three";
import type { Domino } from "../../../../packages/core/src/placement";
import { presentationTime, shotNames, type ProductionPlan } from "../../../../packages/core/src/direction";
import type { ChainFrame, DominoSimulation } from "../../../../packages/physics/src/simulation";
import { aspectOptions, cameraSchema, videoSize, type Project } from "../../../../packages/shared-types/src/project";
import { Button, SelectField } from "../components/ui";
import { useStudio } from "../state";
import { DirectedCamera } from "./ProductionCamera";
import { ProductionEffects } from "./ProductionEffects";
import { Scene } from "./Scene";
import { pixelPipeline } from "./StudioEnvironment";
import { usePlayback } from "./playback";

export const productionLens = { near: 0.003, far: 1400, position: [1, 1, 1] as [number, number, number] };
export const productionShadows = { type: PCFShadowMap };
const emptyHistory: readonly ChainFrame[] = [];

export const platformGuides = {
  shorts: { top: 10, right: 16, bottom: 20, left: 6 },
  tiktok: { top: 10, right: 18, bottom: 25, left: 6 },
  reels: { top: 12, right: 12, bottom: 26, left: 8 },
};
export const guideOptions = [["none", "Off"], ["shorts", "YouTube Shorts"], ["tiktok", "TikTok"], ["reels", "Facebook Reels"]] as const;

function LiveCamera({ project, pieces, runtime, playing, plan, shotTime, productionCamera }: {
  project: Project; pieces: readonly Domino[]; runtime: RefObject<DominoSimulation | null>; playing: boolean;
  plan?: ProductionPlan; shotTime?: RefObject<number>;
  productionCamera?: RefObject<Camera | null>;
}) {
  const { width, height } = videoSize(project.export);
  const signature = JSON.stringify(project.camera);
  const lens = useMemo(() => cameraSchema.parse(JSON.parse(signature)), [signature]);
  const rig = useMemo(() => new DirectedCamera(pieces, lens, width / height), [pieces, lens, width, height]);
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => { invalidate(); }, [rig, playing, plan, invalidate]);
  useEffect(() => usePlayback.subscribe((next, previous) => {
    if (next.stats !== previous.stats || next.ready !== previous.ready) invalidate();
  }), [invalidate]);
  useEffect(() => () => { if (productionCamera) productionCamera.current = null; }, [productionCamera]);
  useFrame(({ camera }) => {
    if (!(camera instanceof PerspectiveCamera)) return;
    const simulation = runtime.current;
    const time = shotTime?.current ?? simulation?.stats.time ?? 0;
    rig.sample(time, simulation?.chainFrames ?? emptyHistory, camera, plan);
    if (productionCamera) productionCamera.current = camera;
  }, -2);
  return null;
}

export function ProductionImage({ project, dominoes, runtime, playing = false, guides = false, plan, shotTime, productionCamera }: {
  project: Project; dominoes: readonly Domino[]; runtime?: RefObject<DominoSimulation | null>; playing?: boolean; guides?: boolean;
  plan?: ProductionPlan; shotTime?: RefObject<number>;
  productionCamera?: RefObject<Camera | null>;
}) {
  const idle = useRef<DominoSimulation | null>(null);
  const finish = useRef(Infinity);
  useEffect(() => { finish.current = plan?.finish ?? Infinity; }, [plan]);
  const { width, height } = videoSize(project.export);
  const ratio = width / height;
  const safe = project.camera.guides === "none" ? null : project.camera.safeArea ?? platformGuides[project.camera.guides];
  return <div className="production-image-box">
    <div className="production-picture" data-testid="production-picture" style={{ "--shot-aspect": ratio } as CSSProperties}>
      <Canvas key={project.look.quality === "low" ? "preview" : "quality"} dpr={1} shadows={productionShadows}
        frameloop={playing ? "always" : "demand"} camera={productionLens}
        gl={pixelPipeline(project.look.quality)} fallback={<div className="viewport-error">WebGL 2 is unavailable.</div>}>
        <Scene project={project} dominoes={dominoes} runtime={runtime ?? idle} production />
        <LiveCamera project={project} pieces={dominoes} runtime={runtime ?? idle} playing={playing} plan={plan} shotTime={shotTime} productionCamera={productionCamera} />
        <ProductionEffects project={project} runtime={runtime ?? idle} finish={finish} />
      </Canvas>
      {guides && safe && <div className="production-safe-area" data-testid="production-safe-area"
        style={{ inset: `${safe.top}% ${safe.right}% ${safe.bottom}% ${safe.left}%` }} aria-hidden="true" />}
    </div>
  </div>;
}

export function ProductionPreview({ project, dominoes, runtime, playing, onClose, plan, shotTime, preparing, error, onSeek, productionCamera }: {
  project: Project; dominoes: readonly Domino[]; runtime: RefObject<DominoSimulation | null>; playing: boolean; onClose: () => void;
  plan?: ProductionPlan; shotTime: RefObject<number>; preparing: boolean; error: string; onSeek: (time: number) => void;
  productionCamera: RefObject<Camera | null>;
}) {
  const mutate = useStudio(state => state.mutate);
  const size = videoSize(project.export);
  return <section className="production-preview" aria-label="Production Camera Preview">
    <div className="pane-heading production-heading">
      <h2><Clapperboard size={15} /> Production Camera Preview</h2>
      <Button size="small" variant="ghost" onClick={onClose}>Editor view</Button>
    </div>
    <ProductionImage project={project} dominoes={dominoes} runtime={runtime} playing={playing} guides plan={plan} shotTime={shotTime} productionCamera={productionCamera} />
    {preparing && <p className="camera-timeline" role="status">{error || "Analyzing simulation for the camera timeline…"}</p>}
    {!!plan?.shots.length && <div className="camera-timeline" aria-label="Camera timeline">
      {plan.shots.map(shot => <Button key={shot.id} size="small" onClick={() => onSeek(shot.start)}>
        {presentationTime(plan, shot.start).toFixed(2)} s · {shotNames[shot.id]}
      </Button>)}
    </div>}
    <div className="production-controls">
      <SelectField label="Preview aspect" value={project.export.aspect} entries={aspectOptions}
        onChange={aspect => mutate(current => { current.export.aspect = aspect; })} />
      <SelectField label="Safe-area guides" value={project.camera.guides} entries={guideOptions}
        onChange={guides => mutate(current => { current.camera.guides = guides; })} />
      <output>{size.width} × {size.height}</output>
    </div>
  </section>;
}
