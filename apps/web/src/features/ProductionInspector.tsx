import { useState } from "react";
import { shotNames } from "../../../../packages/core/src/direction";
import { Button, NumberField, SelectField, TextField, Toggle } from "../components/ui";
import type { CameraSettings, DirectorShot, Project, Studio } from "../../../../packages/shared-types/src/project";
import { guideOptions, platformGuides } from "./ProductionView";
import { environmentOptions, studioDesign } from "./StudioEnvironment";

export const cameraOptions = [
  ["cinematic-follow", "Cinematic 45° Follow"], ["ground-follow", "Ground Level Follow"], ["top", "Top-Down View"],
  ["front-follow", "Front Tracking POV"], ["macro-follow", "Macro Close-Up"], ["orbit", "Cinematic Orbit"],
  ["manual", "Manual Camera"], ["static", "Classic Static"], ["macro", "Classic Macro"],
] as const;

type Mutate = (change: (project: Project) => void) => void;
type CameraKeyframe = CameraSettings["keyframes"][number];

function DirectorStudio({ project, mutate }: { project: Project; mutate: Mutate }) {
  const director = project.director;
  const update = (index: number, patch: Partial<DirectorShot>) => mutate(current => { Object.assign(current.director.shots[index], patch); });
  function move(index: number, shift: number) {
    mutate(current => {
      const [shot] = current.director.shots.splice(index, 1);
      current.director.shots.splice(index + shift, 0, shot);
    });
  }
  return <>
    <details className="property-section"><summary>Director and shot sequence</summary>
      <SelectField label="Camera sequence" value={director.enabled ? "director" : "single"}
        entries={[["single", "Single Continuous Shot"], ["director", "Auto Director"]]}
        onChange={value => mutate(current => { current.director.enabled = value === "director"; })} />
      <Toggle label="Slow final impact" checked={director.slowFinal} onChange={slowFinal => mutate(current => { current.director.slowFinal = slowFinal; })} />
      {director.slowFinal && <NumberField label="Final-impact speed" value={director.slowSpeed} min={0.15} max={1} suffix="×" step="any"
        onCommit={value => mutate(current => { current.director.slowSpeed = value; })} />}
      {director.enabled && director.shots.map((shot, index) => <details key={shot.id} className="camera-keyframe">
        <summary>{shotNames[shot.id]}{shot.enabled ? "" : " (off)"}</summary>
        <Toggle label={"Enable " + shotNames[shot.id]} checked={shot.enabled} onChange={enabled => update(index, { enabled })} />
        <NumberField label="Shot duration" value={shot.duration} min={0.2} max={12} suffix="s" step="any" onCommit={duration => update(index, { duration })} />
        <SelectField label="Transition type" value={shot.transition} entries={[["cut", "Cut"], ["blend", "Camera blend"]]}
          onChange={transition => update(index, { transition })} />
        <SelectField label="Override shot camera" value={shot.camera ?? ""} entries={[["", "Automatic"], ...cameraOptions]}
          onChange={camera => update(index, { camera: camera || null })} />
        <Toggle label="Set shot start manually" checked={shot.start !== null} onChange={enabled => update(index, { start: enabled ? 0 : null })} />
        {shot.start !== null && <NumberField label="Shot start time" value={shot.start} min={0} max={120} suffix="s" step="any" onCommit={start => update(index, { start })} />}
        <div className="property-actions">
          <Button size="small" disabled={index === 0} onClick={() => move(index, -1)}>Move earlier</Button>
          <Button size="small" disabled={index === director.shots.length - 1} onClick={() => move(index, 1)}>Move later</Button>
        </div>
      </details>)}
    </details>
    <details className="property-section"><summary>Short-form overlays</summary>
      <Toggle label="Clean ASMR export" checked={project.content.asmr} onChange={asmr => mutate(current => { current.content.asmr = asmr; })} />
      {!project.content.asmr && <>
        <TextField label="Opening hook" value={project.content.hook} allowEmpty onCommit={hook => mutate(current => { current.content.hook = hook; })} />
        <Toggle label="Progress counter" checked={project.content.progress} onChange={progress => mutate(current => { current.content.progress = progress; })} />
        <Toggle label="Domino count overlay" checked={project.content.count} onChange={count => mutate(current => { current.content.count = count; })} />
        <Toggle label="Final result overlay" checked={project.content.result} onChange={result => mutate(current => { current.content.result = result; })} />
      </>}
    </details>
  </>;
}

const followFields = [
  ["height", "Camera height", 0.15, 40, "× height"], ["distance", "Follow distance", 0.5, 100, "× height"],
  ["lateral", "Lateral offset", -35, 35, "× height"], ["lookAhead", "Look-ahead", 0, 60, "pieces"],
] as const;
const motionFields = [
  ["positionDamping", "Position damping", 0.2, 30, "/s"], ["rotationDamping", "Rotation damping", 0.2, 30, "/s"],
  ["movementSpeed", "Camera speed limit", 1, 100, "height/s"], ["acceleration", "Max acceleration", 1, 500, "height/s²"],
  ["roll", "Camera roll", -30, 30, "°"], ["playbackSpeed", "Production playback speed", 0.1, 3, "×"],
] as const;

export function CameraStudio({ project, mutate }: { project: Project; mutate: Mutate }) {
  const camera = project.camera;
  const patch = (value: Partial<CameraSettings>) => mutate(current => { Object.assign(current.camera, value); });
  const manual = camera.mode === "manual" || (!camera.autoFrame && ["static", "orbit", "top", "macro"].includes(camera.mode));
  const tracking = camera.mode.endsWith("-follow");
  const safe = camera.guides === "none" ? null : camera.safeArea ?? platformGuides[camera.guides];
  function setKeyframe(index: number, value: Partial<CameraKeyframe>) {
    mutate(current => { Object.assign(current.camera.keyframes[index], value); });
  }
  const coordinates = (position: CameraKeyframe["position"], target: CameraKeyframe["target"], update: (value: Partial<CameraKeyframe>) => void) =>
    (["position", "target"] as const).flatMap(key => {
      const values = key === "position" ? position : target;
      return (["X", "Y", "Z"] as const).map((axis, index) => <NumberField key={key + axis} label={key + " " + axis}
        value={values[index]} min={-100} max={100} step="any" suffix="m" onCommit={value => {
          const next: CameraKeyframe["position"] = [...values];
          next[index] = value;
          update({ [key]: next });
        }} />);
    });

  return <>
    <section className="property-section">
      <h3>Camera Studio</h3>
      <SelectField label="Camera mode" value={camera.mode} entries={cameraOptions} onChange={mode => patch({ mode })} />
      <NumberField label="Vertical FOV" value={camera.fov} min={15} max={100} step="any" suffix="°" onCommit={fov => patch({ fov })} />
      {camera.mode !== "manual" && <Toggle label="Auto framing" checked={camera.autoFrame} onChange={autoFrame => patch({ autoFrame })} />}
      <Toggle label="Collision avoidance" checked={camera.collisionAvoidance} onChange={collisionAvoidance => patch({ collisionAvoidance })} />
      <SelectField label="Target track" value={camera.trackId ?? ""} entries={[["", "Automatic"], ...project.tracks.map(track => [track.id, track.name] as const)]}
        onChange={trackId => patch({ trackId: trackId || null })} />
      {tracking && <>
        <SelectField label="Track strategy" value={camera.tracking} entries={[["leading", "Leading track"], ["selected", "Selected track"], ["wide", "Wide active fronts"], ["race", "Automatic race"]]}
          onChange={value => patch({ tracking: value })} />
        {followFields.map(([key, label, min, max, suffix]) => <NumberField key={key} label={label} value={camera[key]} min={min} max={max}
          suffix={suffix} step={key === "lookAhead" ? 1 : "any"} onCommit={value => patch({ [key]: key === "lookAhead" ? Math.round(value) : value })} />)}
      </>}
      {camera.mode === "top" && !manual && <>
        <NumberField label="Track padding" value={camera.padding * 100} min={2} max={200} suffix="%" step="any" onCommit={value => patch({ padding: value / 100 })} />
        <NumberField label="Slow overhead zoom" value={camera.overheadZoom * 100} min={0} max={65} suffix="%" step="any" onCommit={value => patch({ overheadZoom: value / 100 })} />
        <Toggle label="Overhead tracking" checked={camera.overheadTracking} onChange={overheadTracking => patch({ overheadTracking })} />
      </>}
      {camera.mode === "orbit" && <>
        <NumberField label="Orbit speed and direction" value={camera.speed} min={-6} max={6} suffix="rad/s" step="any" onCommit={speed => patch({ speed })} />
        {!manual && <><NumberField label="Orbit radius (0 = auto)" value={camera.orbitRadius} min={0} max={100} suffix="m" step="any" onCommit={orbitRadius => patch({ orbitRadius })} />
          <NumberField label="Orbit elevation" value={camera.orbitElevation} min={5} max={85} suffix="°" step="any" onCommit={orbitElevation => patch({ orbitElevation })} /></>}
      </>}
      {manual && coordinates(camera.position, camera.target, patch)}
      <SelectField label="When the chain stops" value={camera.ending} entries={[["hold", "Hold shot"], ["overview", "Ease to overview"]]} onChange={ending => patch({ ending })} />
      <NumberField label="Final hold duration" value={project.export.hold} min={0} max={10} step="any" suffix="s"
        onCommit={value => mutate(current => { current.export.hold = value; })} />
    </section>
    <details className="property-section"><summary>Motion and lens</summary>
      {motionFields.map(([key, label, min, max, suffix]) => <NumberField key={key} label={label} value={camera[key]} min={min} max={max}
        suffix={suffix} step="any" onCommit={value => patch({ [key]: value })} />)}
      <NumberField label="Focus distance (0 = auto)" value={camera.focus} min={0} max={100} step="any" suffix="m"
        onCommit={focus => patch({ focus })} />
      <NumberField label="Depth of field" value={camera.depthOfField} min={0} max={1} step="any" onCommit={depthOfField => patch({ depthOfField })} />
    </details>
    {camera.mode === "manual" && <details className="property-section" open><summary>Camera keyframes</summary>
      {camera.keyframes.map((frame, index) => <details className="camera-keyframe" key={index}>
        <summary>{frame.time.toFixed(2)} s · {frame.fov}°</summary>
        <NumberField label="Keyframe time" value={frame.time} min={0} max={120} step="any" suffix="s" onCommit={time => setKeyframe(index, { time })} />
        <NumberField label="Keyframe FOV" value={frame.fov} min={15} max={100} step="any" suffix="°" onCommit={fov => setKeyframe(index, { fov })} />
        {coordinates(frame.position, frame.target, update => setKeyframe(index, update))}
        <Button size="small" onClick={() => mutate(current => { current.camera.keyframes.splice(index, 1); })}>Remove keyframe</Button>
      </details>)}
      <Button size="small" disabled={camera.keyframes.length >= 80} onClick={() => mutate(current => {
        const last = current.camera.keyframes.at(-1);
        current.camera.keyframes.push({ time: last ? Math.min(120, last.time + 1) : 0, position: [...current.camera.position],
          target: [...current.camera.target], fov: current.camera.fov });
      })}>Add camera keyframe</Button>
    </details>}
    <details className="property-section"><summary>Safe-area guides</summary>
      <SelectField label="Guide platform" value={camera.guides} entries={guideOptions} onChange={guides => patch({ guides, safeArea: null })} />
      {safe && (["top", "right", "bottom", "left"] as const).map(edge => <NumberField key={edge} label={edge[0].toUpperCase() + edge.slice(1) + " margin"}
        value={safe[edge]} min={0} max={40} suffix="%" step="any" onCommit={value => patch({ safeArea: { ...safe, [edge]: value } })} />)}
    </details>
    <DirectorStudio project={project} mutate={mutate} />
  </>;
}

async function localAsset(file: File, hdr: boolean) {
  if (file.size > 1_800_000) throw new Error("Choose a file smaller than 1.8 MB.");
  if (hdr) {
    const header = await file.slice(0, 4096).text();
    const size = header.match(/-Y (\d+) \+X (\d+)/);
    if (!/^#\?(RADIANCE|RGBE)/.test(header) || !size || Math.max(Number(size[1]), Number(size[2])) > 4096) {
      throw new Error("Choose a Radiance .hdr image up to 4096 pixels across.");
    }
  } else {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Choose a PNG, JPEG or WebP image.");
    const bitmap = await createImageBitmap(file);
    const tooLarge = Math.max(bitmap.width, bitmap.height) > 4096;
    bitmap.close();
    if (tooLarge) throw new Error("Choose an image up to 4096 pixels across.");
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The image could not be read."));
    reader.readAsDataURL(hdr ? new Blob([file], { type: "application/octet-stream" }) : file);
  });
}

export function EnvironmentStudio({ project, mutate }: { project: Project; mutate: Mutate }) {
  const look = project.look;
  const studio = studioDesign(look);
  const [assetError, setAssetError] = useState("");
  const patch = (value: Partial<Studio>) => mutate(current => { Object.assign(current.look.studio, value); });
  const colors = [["background", "Background color"], ["floor", "Floor color"], ["keyColor", "Key color"], ["fillColor", "Fill color"], ["rimColor", "Rim color"]] as const;
  const colorField = (key: typeof colors[number][0] | "gradient", label: string) =>
    <label className="field" key={key}><span>{label}</span><input aria-label={label} type="color" value={studio[key] ?? studio.background}
      onChange={event => patch({ [key]: event.target.value })} /></label>;
  return <>
    <section className="property-section">
      <h3>Environment Studio</h3>
      <SelectField label="Environment preset" value={look.environment} entries={environmentOptions} onChange={environment => mutate(current => {
        current.look.environment = environment;
        current.look.studio = {};
      })} />
      <SelectField label="Visual quality" value={look.quality} entries={[["low", "Preview"], ["medium", "Balanced"], ["high", "High Quality"], ["cinematic", "Cinematic Export"]]}
        onChange={quality => mutate(current => { current.look.quality = quality; })} />
      <NumberField label="Exposure" value={look.exposure} min={0.2} max={3} step="any" onCommit={exposure => mutate(current => { current.look.exposure = exposure; })} />
      {colors.slice(0, 2).map(([key, label]) => colorField(key, label))}
      <Toggle label="Background gradient" checked={!!studio.gradient} onChange={enabled => patch({ gradient: enabled ? "#F4F5F7" : null })} />
      {!!studio.gradient && colorField("gradient", "Gradient color")}
      <SelectField label="Floor texture" value={studio.floorTexture} entries={[["none", "Smooth"], ["oak", "Light oak"], ["concrete", "Concrete"], ["grass", "Grass"]]}
        onChange={floorTexture => patch({ floorTexture })} />
      <NumberField label="Floor roughness" value={studio.roughness} min={0} max={1} step="any" onCommit={roughness => patch({ roughness })} />
      <NumberField label="Reflection intensity" value={studio.reflection} min={0} max={1} step="any" onCommit={reflection => patch({ reflection })} />
    </section>
    <details className="property-section"><summary>Lighting and atmosphere</summary>
      {([["environmentLight", "Environment light", 4], ["ambient", "Ambient light", 4], ["key", "Key light", 8], ["fill", "Fill light", 8], ["rim", "Rim light", 8], ["fog", "Fog", 1]] as const)
        .map(([key, label, max]) => <NumberField key={key} label={label} value={studio[key]} min={0} max={max} step="any" onCommit={value => patch({ [key]: value })} />)}
      {colors.slice(2).map(([key, label]) => colorField(key, label))}
      <NumberField label="Key light direction" value={studio.lightAngle} min={-180} max={180} suffix="°" step="any" onCommit={lightAngle => patch({ lightAngle })} />
      <SelectField label="Shadow quality" value={studio.shadows ?? "auto"} entries={[["auto", "From quality preset"], ["off", "Off"], ["soft", "Soft 1K"], ["high", "High 2K"], ["cinematic", "Cinematic 4K"]]}
        onChange={shadows => patch({ shadows: shadows === "auto" ? undefined : shadows })} />
      <SelectField label="Tone mapping" value={studio.toneMapping} entries={[["neutral", "Neutral"], ["aces", "ACES Filmic"], ["linear", "Linear"]]}
        onChange={value => patch({ toneMapping: value })} />
      <NumberField label="Bloom" value={studio.bloom ?? 0} min={0} max={1} step="any" onCommit={bloom => patch({ bloom })} />
      <Toggle label="Ambient occlusion" checked={!!studio.ambientOcclusion} onChange={ambientOcclusion => patch({ ambientOcclusion })} />
    </details>
    {look.environment === "custom" && <details className="property-section" open><summary>Local environment assets</summary>
      {([["backgroundImage", "Background image"], ["textureImage", "Floor image"], ["hdri", "HDRI lighting"]] as const).map(([key, label]) =>
        <div className="environment-asset" key={key}><label>{label}
          <input type="file" accept={key === "hdri" ? ".hdr" : "image/png,image/jpeg,image/webp"} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            void localAsset(file, key === "hdri").then(value => { patch({ [key]: value }); setAssetError(""); })
              .catch((error: Error) => setAssetError(error.message));
          }} />
        </label>{look.studio[key] && <Button size="small" onClick={() => patch({ [key]: undefined })}>Remove</Button>}</div>)}
      {assetError && <p className="warning" role="alert">{assetError}</p>}
    </details>}
  </>;
}
