import { AlertTriangle, ArrowDownUp, Combine, Scissors } from "lucide-react";
import { useState } from "react";
import type { ProjectLayout } from "../../../../packages/core/src/placement";
import { createTrack, materialLooks } from "../../../../packages/core/src/projects";
import { mergePaths, reversePath, transformAnchors } from "../../../../packages/geometry/src/paths";
import { maxSpiralLayers, recognizeSpiral, spiralWithLayers } from "../../../../packages/geometry/src/spiral";
import { trackSchema, type DominoStyle, type Project, type Track } from "../../../../packages/shared-types/src/project";
import { Button, NumberField, SelectField, TextField, Toggle } from "../components/ui";
import { useStudio } from "../state";
import { ImpactAudio } from "./audio";
import { CameraStudio, EnvironmentStudio } from "./ProductionInspector";

type InspectTab = "track" | "scene" | "camera" | "environment" | "audio";
const tabs: [InspectTab, string][] = [["track", "Selection"], ["scene", "Scene"], ["camera", "Camera"], ["environment", "Environment"], ["audio", "Audio"]];
const patterns = [["single", "Solid color"], ["rainbow", "Rainbow gradient"], ["gradient", "Custom gradient"], ["alternating", "Alternating"], ["seeded", "Seeded random"],
  ["neon", "Neon gradient"], ["pastel", "Pastel rainbow"], ["warm", "Warm gradient"], ["cool", "Cool gradient"], ["race", "Red vs. blue"]] as const;
const materials = [["plastic", "Smooth plastic"], ["wood", "Natural wood"], ["ceramic", "Ceramic"], ["metal", "Metal"], ["glass", "Glass-like"], ["neon", "Neon"], ["matte", "Matte plastic"], ["glossy", "Polished plastic"]] as const;
const impacts = [["plastic", "Plastic"], ["wood", "Wood"], ["ceramic", "Ceramic"], ["metal", "Metal"], ["glass", "Glass-like"]] as const;
const appearanceKeys = ["height", "width", "thickness", "density", "friction", "restitution", "yaw", "tilt", "bevel", "roughness", "metalness", "opacity"] as const;
const soundPreview = new ImpactAudio();
const degrees = 180 / Math.PI;

function StyleFields({ style, update, units }: { style: DominoStyle; update: (patch: Partial<DominoStyle>) => void; units: Project["units"] }) {
  const scale = units === "cm" ? 100 : 1;
  const values = [
    ["Height", 0.005, 2, scale, units], ["Width", 0.003, 1, scale, units], ["Thickness", 0.001, 0.5, scale, units],
    ["Density", 10, 25000, 1, "kg/m³"], ["Friction", 0, 3, 1, ""], ["Restitution", 0, 1, 1, ""],
    ["Yaw offset", -Math.PI * 2, Math.PI * 2, degrees, "°"], ["Initial tilt", -Math.PI / 3, Math.PI / 3, degrees, "°"],
    ["Bevel", 0, 0.02, scale, units], ["Roughness", 0, 1, 1, ""], ["Metalness", 0, 1, 1, ""], ["Opacity", 0.1, 1, 1, ""],
  ] as const;
  return <>
    {appearanceKeys.map((key, index) => {
      const [label, min, max, factor, suffix] = values[index];
      return <NumberField key={key} label={label} value={style[key] * factor} min={min * factor} max={max * factor} suffix={suffix}
        step="any" onCommit={value => update({ [key]: value / factor })} />;
    })}
    <Toggle label="Override mass" checked={style.mass !== null} onChange={on => update({ mass: on ? Math.max(0.001, Math.min(100,
      style.height * style.width * style.thickness * style.density)) : null })} />
    {style.mass !== null && <NumberField label="Mass" value={style.mass * 1000} min={1} max={100000} suffix="g" step="any" onCommit={value => update({ mass: value / 1000 })} />}
    <SelectField label="Surface" value={style.material} entries={materials} onChange={value => update({ material: value, ...materialLooks[value] })} />
    <SelectField label="Surface texture" value={style.texture ?? (style.material === "wood" ? "oak" : "none")} entries={[["none", "Smooth"], ["oak", "Oak grain"]]}
      onChange={texture => update({ texture })} />
    <NumberField label="Clearcoat" value={style.clearcoat ?? (style.material === "plastic" ? 0.19 : style.material === "glossy" || style.material === "ceramic" ? 0.65 : 0)}
      min={0} max={1} step="any" onCommit={clearcoat => update({ clearcoat })} />
    <SelectField label="Impact sound" value={style.impact} entries={impacts} onChange={value => update({ impact: value })} />
  </>;
}

export function Inspector({ layout, notice }: { layout: ProjectLayout; notice: (message: string) => void }) {
  const state = useStudio();
  const [tab, setTab] = useState<InspectTab>("track");
  const [transforms, setTransforms] = useState({ x: 0, z: 0, rotate: 0, scale: 1 });
  const [bulkColor, setBulkColor] = useState("#ee6855");
  const { project } = state;
  const track = project.tracks.find(track => track.id === state.tracks[0]);
  const sample = track && layout.tracks.get(track.id);
  const spiral = track && track.mode !== "manual" ? recognizeSpiral(track.anchors) : null;
  const manual = track?.manual.filter(piece => state.pieces.includes(piece.id)) ?? [];
  const unit = project.units === "cm" ? 100 : 1;

  function updateTrack(change: (track: Track) => void) {
    state.mutate(project => {
      const target = project.tracks.find(row => row.id === track?.id);
      if (target) change(target);
    });
  }

  function changeSpiralLayers(value: number) {
    if (!spiral || !sample) return;
    const layers = Math.round(value);
    if (layers === spiral.layers) return layers;
    const anchors = spiralWithLayers(spiral, layers, sample.length);
    if (!trackSchema.shape.anchors.safeParse(anchors).success) {
      notice("Move the spiral closer to the map center before lowering its layer count.");
      return spiral.layers;
    }
    updateTrack(row => { row.anchors = anchors; });
    state.anchor(null);
    return layers;
  }

  function selectMode(mode: Track["mode"]) {
    updateTrack(row => {
      if (mode === "manual" && !row.manual.length) {
        row.manual = layout.dominoes.filter(domino => domino.trackId === row.id).slice(0, 10000).map(domino => ({
          id: crypto.randomUUID(), position: { x: domino.x, z: domino.z }, rotation: domino.yaw - domino.style.yaw,
          elevation: domino.elevation, style: { color: domino.color },
        }));
      }
      row.mode = mode;
    });
  }

  function applyTransform() {
    const { x, z, rotate, scale } = transforms;
    const cos = Math.cos(rotate / degrees);
    const sin = Math.sin(rotate / degrees);
    state.mutate(project => {
      const selected = project.tracks.filter(track => state.tracks.includes(track.id));
      const points = selected.flatMap(track => track.anchors);
      if (!points.length) return;
      const pivot = points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, z: sum.z + point.z / points.length }), { x: 0, z: 0 });
      const transform = (point: { x: number; z: number }) => ({
        x: pivot.x + ((point.x - pivot.x) * cos - (point.z - pivot.z) * sin) * scale + x / unit,
        z: pivot.z + ((point.x - pivot.x) * sin + (point.z - pivot.z) * cos) * scale + z / unit,
      });
      for (const track of selected) {
        track.anchors = transformAnchors(track.anchors, transform);
        for (const piece of track.manual) {
          piece.position = transform(piece.position);
          piece.rotation -= rotate / degrees;
        }
      }
    });
    setTransforms({ x: 0, z: 0, rotate: 0, scale: 1 });
  }

  function split() {
    const index = state.activeAnchor;
    if (!track || index === null || index < 1 || index >= track.anchors.length - 1) return;
    const newTrack = createTrack(track.anchors.slice(index), (track.name + " B").slice(0, 100), {
      style: track.style, mode: track.mode, palette: track.palette, spacing: track.spacing, count: track.count, elevation: track.elevation,
    });
    state.mutate(project => {
      const original = project.tracks.find(row => row.id === track.id);
      if (!original) return;
      original.anchors = original.anchors.slice(0, index + 1);
      original.endOffset = Math.max(original.endOffset, Math.min(original.spacing * 0.5, (sample?.length ?? 0) * 0.1));
      project.tracks.push(newTrack);
    });
    state.select(newTrack.id);
  }

  function join() {
    if (state.tracks.length !== 2 || !track) return;
    const other = project.tracks.find(row => row.id === state.tracks[1]);
    if (!other || track.mode === "manual" || other.mode === "manual") return;
    const merged = mergePaths(track.anchors, other.anchors) ?? mergePaths(track.anchors, reversePath(other.anchors));
    if (!merged) { notice("Move the second track endpoint within 5 cm of the first track's end."); return; }
    state.mutate(project => {
      const original = project.tracks.find(row => row.id === track.id);
      if (original) original.anchors = merged;
      project.tracks = project.tracks.filter(row => row.id !== other.id);
      for (const row of project.tracks) row.branches = row.branches.filter(id => id !== other.id);
    });
    state.select(track.id);
  }

  function patchPiece(style: Partial<DominoStyle>) {
    updateTrack(row => {
      for (const piece of row.manual.filter(piece => state.pieces.includes(piece.id))) piece.style = { ...piece.style, ...style };
    });
  }

  function applyColor(all: boolean) {
    const selectedTracks = new Set(state.tracks);
    const selectedPieces = !all && state.pieces.length ? new Set(state.pieces) : null;
    state.mutate(project => {
      for (const track of project.tracks) {
        if (selectedPieces) {
          if (track.mode !== "manual") continue;
          for (const piece of track.manual) {
            if (selectedPieces.has(piece.id)) piece.style.color = bulkColor;
          }
          continue;
        }
        if (!all && !selectedTracks.has(track.id)) continue;
        track.palette.pattern = "single";
        track.palette.colors[0] = bulkColor;
        // A project-level color takes precedence over the track palette in older projects.
        if (project.domino.color) track.style.color = bulkColor;
        else delete track.style.color;
        for (const piece of track.manual) piece.style.color = bulkColor;
      }
    });
    notice(all ? "Color applied to all dominoes." : "Color applied to the selection.");
  }

  const effective = { ...project.domino, ...track?.style, ...manual[0]?.style };
  return <aside className="inspector">
    <div className="sidebar-heading"><h2>Properties</h2></div>
    <nav className="inspector-tabs" aria-label="Property groups">
      {tabs.map(([name, label]) => <button key={name} className={name === tab ? "active" : ""} onClick={() => setTab(name)}>{label}</button>)}
    </nav>
    <div className="inspector-scroll">
      {tab === "track" && project.tracks.length > 0 && <section className="property-section">
        <h3>Bulk Domino Color</h3>
        <label className="field"><span>Color</span><input type="color" aria-label="Bulk domino color" value={bulkColor}
          onChange={event => setBulkColor(event.target.value)} /></label>
        <div className="property-actions">
          <Button size="small" disabled={!track} onClick={() => applyColor(false)}>
            {state.pieces.length ? "Apply to selected pieces" : "Apply to selected tracks"}
          </Button>
          <Button size="small" onClick={() => applyColor(true)}>Apply to all</Button>
        </div>
      </section>}
      {tab === "track" && !track && <div className="inspector-empty">Select or draw a track to edit its properties.</div>}
      {tab === "track" && track && <>
        <section className="property-section">
          <TextField label="Track name" value={track.name} onCommit={name => updateTrack(row => { row.name = name; })} />
          <Toggle label="Enabled" checked={track.enabled} onChange={enabled => updateTrack(row => { row.enabled = enabled; })} />
          <div className="track-metrics">
            <span><strong>{(sample?.length ?? 0).toFixed(2)}</strong> m length</span>
            <span><strong data-testid="generated-count">{sample?.count ?? 0}</strong> pieces</span>
          </div>
          {spiral && <NumberField label="Spiral layers" value={spiral.layers} min={1} max={maxSpiralLayers} step={1}
            onCommit={changeSpiralLayers} />}
          <div className="property-actions">
            <Button size="small" title="Reverse direction" onClick={() => updateTrack(row => { row.anchors = reversePath(row.anchors); })}><ArrowDownUp /> Reverse</Button>
            <Button size="small" title="Split at selected anchor" disabled={track.mode === "manual" || state.activeAnchor === null || state.activeAnchor === 0 || state.activeAnchor === track.anchors.length - 1} onClick={split}><Scissors /> Split</Button>
            <Button size="small" title="Join selected tracks" disabled={state.tracks.length !== 2} onClick={join}><Combine /> Join</Button>
          </div>
        </section>
        <section className="property-section">
          <h3>Domino Placement</h3>
          <SelectField label="Mode" value={track.mode} entries={[["count", "Fixed count"], ["spacing", "Fixed spacing"], ["manual", "Manual placement"]]} onChange={selectMode} />
          {track.mode === "count" && <NumberField data-testid="domino-count" label="Domino count" value={track.count} min={2} max={10000} step={1} onCommit={count => updateTrack(row => { row.count = Math.round(count); })} />}
          {track.mode === "spacing" && <NumberField label="Spacing" value={track.spacing * unit} min={0.001 * unit} max={10 * unit} step="any" suffix={project.units}
            onCommit={spacing => updateTrack(row => { row.spacing = spacing / unit; })} />}
          {track.mode !== "manual" && <>
            <div className="readout"><span>Effective spacing</span><strong>{((sample?.spacing ?? 0) * unit).toFixed(2)} {project.units}</strong></div>
            <NumberField label="Start offset" value={track.startOffset * unit} min={0} max={20 * unit} step="any" suffix={project.units}
              onCommit={value => updateTrack(row => { row.startOffset = value / unit; })} />
            <NumberField label="End offset" value={track.endOffset * unit} min={0} max={20 * unit} step="any" suffix={project.units}
              onCommit={value => updateTrack(row => { row.endOffset = value / unit; })} />
            <NumberField label="Size ratio" value={track.growth} min={1} max={1.5} step="any" onCommit={value => updateTrack(row => { row.growth = value; })} />
            {project.budget?.by === "weight" && <NumberField label="Budget weight" value={track.weight} min={0.001} max={100000} step="any" onCommit={weight => updateTrack(row => { row.weight = weight; })} />}
          </>}
          {track.mode === "manual" && <Button size="small" onClick={() => state.setTool("manual")}>Place individual dominoes</Button>}
          {sample?.warnings.map(warning => <div className="warning" key={warning}><AlertTriangle size={14} /> {warning}</div>)}
        </section>
        <section className="property-section">
          <h3>{manual.length ? manual.length + " Selected Dominoes" : "Palette"}</h3>
          {manual.length ? <>
            <label className="field"><span>Color</span><input type="color" aria-label="Domino color" value={manual[0].style.color ?? "#f0ab58"} onChange={event => patchPiece({ color: event.target.value })} /></label>
            <NumberField label="Rotation" value={manual[0].rotation * degrees} min={-360} max={360} step="any" suffix="°" onCommit={value => updateTrack(row => {
              for (const piece of row.manual.filter(piece => state.pieces.includes(piece.id))) piece.rotation = value / degrees;
            })} />
            {manual.length === 1 && (["x", "z"] as const).map(axis => <NumberField key={axis} label={"Position " + axis.toUpperCase()} value={manual[0].position[axis] * unit}
              min={-98 * unit} max={98 * unit} step="any" suffix={project.units} onCommit={value => updateTrack(row => {
                const piece = row.manual.find(piece => piece.id === manual[0].id);
                if (piece) piece.position[axis] = value / unit;
              })} />)}
          </> : <>
            <SelectField label="Pattern" value={track.palette.pattern} entries={patterns} onChange={pattern => updateTrack(row => { row.palette.pattern = pattern; })} />
            <SelectField label="Color assignment" value={track.palette.assignment ?? "progress"} entries={[["progress", "Track progression"], ["track", "Individual track"],
              ["index", "Domino index"], ["world", "World position"]]} onChange={assignment => updateTrack(row => { row.palette.assignment = assignment; })} />
            <div className="palette-row">{track.palette.colors.map((color, i) => <input key={i} type="color" aria-label={"Palette color " + (i + 1)} value={color}
              onChange={event => updateTrack(row => { row.palette.colors[i] = event.target.value; })}
              onContextMenu={event => { event.preventDefault(); if (track.palette.colors.length > 1) updateTrack(row => { row.palette.colors.splice(i, 1); }); }} />)}
              <Button size="icon" title="Add palette color" aria-label="Add palette color" disabled={track.palette.colors.length >= 24} onClick={() => updateTrack(row => { row.palette.colors.push("#ffffff"); })}>+</Button>
              <Button size="icon" title="Remove last color" aria-label="Remove last color" disabled={track.palette.colors.length <= 1} onClick={() => updateTrack(row => { row.palette.colors.pop(); })}>−</Button>
            </div>
          </>}
        </section>
        <details className="property-section" open={manual.length > 0 || undefined}>
          <summary>Domino Properties</summary>
          <StyleFields style={effective} units={project.units} update={style => manual.length ? patchPiece(style) : updateTrack(row => { row.style = { ...row.style, ...style }; })} />
          <Button size="small" onClick={() => updateTrack(row => {
            if (manual.length) for (const piece of row.manual.filter(piece => state.pieces.includes(piece.id))) piece.style = {};
            else row.style = {};
          })}>Clear overrides</Button>
        </details>
        <details className="property-section">
          <summary>Track Transform</summary>
          {(["x", "z", "rotate", "scale"] as const).map((key, index) => <NumberField key={key} label={["Move X", "Move Z", "Rotate", "Scale"][index]} value={transforms[key]}
            min={key === "scale" ? 0.02 : -360} max={key === "scale" ? 25 : 360} step="any" onCommit={value => setTransforms(current => ({ ...current, [key]: value }))} />)}
          <Button size="small" onClick={applyTransform}>Apply to selection</Button>
        </details>
      </>}
      {tab === "scene" && <>
        <section className="property-section">
          <h3>Scene Settings</h3>
          <SelectField label="Units" value={project.units} entries={[["cm", "Centimeters"], ["m", "Meters"]]} onChange={units => state.mutate(project => { project.units = units; })} />
          <NumberField label="Random seed" value={project.seed} min={0} max={0xffffffff} step={1} onCommit={value => state.mutate(project => { project.seed = Math.round(value); })} />
          <Toggle label="Global domino budget" checked={!!project.budget} onChange={enabled => state.mutate(project => { project.budget = enabled ? { total: 500, by: "length" } : null; })} />
          {project.budget && <>
            <NumberField label="Budget total" value={project.budget.total} min={2} max={10000} step={1} onCommit={total => state.mutate(project => { if (project.budget) project.budget.total = Math.round(total); })} />
            <SelectField label="Allocation" value={project.budget.by} entries={[["length", "Track length"], ["weight", "Track weights"]]}
              onChange={by => state.mutate(project => { if (project.budget) project.budget.by = by; })} />
          </>}
        </section>
        <section className="property-section">
          <h3>Simulation</h3>
          <SelectField label="Trigger" value={project.simulation.trigger} entries={[["first", "First domino"], ["all", "All track starts"], ["delayed", "Delayed"], ["manual", "Click to push"]]}
            onChange={trigger => state.mutate(project => { project.simulation.trigger = trigger; })} />
          {project.simulation.trigger === "delayed" && <NumberField label="Trigger delay" value={project.simulation.delay} min={0} max={10} step="any" suffix="s"
            onCommit={value => state.mutate(project => { project.simulation.delay = value; })} />}
          <NumberField label="Push strength" value={project.simulation.strength} min={0.05} max={5} step="any" onCommit={value => state.mutate(project => { project.simulation.strength = value; })} />
          <NumberField label="Gravity" value={project.simulation.gravity} min={0.1} max={50} step="any" suffix="m/s²" onCommit={value => state.mutate(project => { project.simulation.gravity = value; })} />
          <SelectField label="Physics timestep" value={String(project.simulation.hz) as "60" | "120" | "240"} entries={[["60", "60 Hz"], ["120", "120 Hz"], ["240", "240 Hz"]]}
            onChange={value => state.mutate(project => { project.simulation.hz = Number(value) as 60 | 120 | 240; })} />
          <NumberField label="Solver iterations" value={project.simulation.solverIterations} min={1} max={16} step={1} onCommit={value => state.mutate(project => { project.simulation.solverIterations = Math.round(value); })} />
          <Toggle label="Continuous collision detection" checked={project.simulation.ccd} onChange={ccd => state.mutate(project => { project.simulation.ccd = ccd; })} />
        </section>
        <details className="property-section"><summary>Default Domino Properties</summary>
          <StyleFields style={project.domino} units={project.units} update={patch => state.mutate(project => { project.domino = { ...project.domino, ...patch }; })} />
        </details>
      </>}
      {tab === "camera" && <CameraStudio project={project} mutate={state.mutate} />}
      {tab === "environment" && <EnvironmentStudio project={project} mutate={state.mutate} />}
      {tab === "audio" && <section className="property-section">
        <h3>Collision Audio</h3>
        <Toggle label="Mute" checked={project.audio.muted} onChange={muted => state.mutate(project => { project.audio.muted = muted; })} />
        <Toggle label="Stereo panning" checked={project.audio.stereo} onChange={stereo => state.mutate(project => { project.audio.stereo = stereo; })} />
        <NumberField label="Master volume" value={project.audio.master * 100} min={0} max={100} suffix="%" onCommit={master => state.mutate(project => { project.audio.master = master / 100; })} />
        <NumberField label="Collision volume" value={project.audio.collision * 100} min={0} max={100} suffix="%" onCommit={collision => state.mutate(project => { project.audio.collision = collision / 100; })} />
        <NumberField label="Impact threshold" value={project.audio.threshold} min={0} max={0.1} step="any" onCommit={threshold => state.mutate(project => { project.audio.threshold = threshold; })} />
        <NumberField label="Maximum voices" value={project.audio.voices} min={1} max={64} step={1} onCommit={voices => state.mutate(project => { project.audio.voices = Math.round(voices); })} />
        <Button size="small" onClick={() => {
          soundPreview.enable();
          soundPreview.play({ time: 0, intensity: 0.7, pan: 0, material: effective.impact, seed: project.seed }, project.audio);
        }}>Preview impact</Button>
      </section>}
      {[...layout.invalid, ...layout.warnings].map(message => <div className="warning global-warning" key={message}><AlertTriangle size={14} /> {message}</div>)}
    </div>
  </aside>;
}
