import {
  Box, ChevronDown, Circle, ClipboardList, Dice5, Download, Eraser, Eye, EyeOff, FilePlus2, Film, FolderOpen, Grid2X2,
  Hand, ImagePlus, Layers3, Minus, MousePointer2, MoveUpRight, PanelLeft, PanelRight, Pencil, Redo2, Save, Spline, Square, Undo2, Upload, Waves,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { layoutProject } from "../../../packages/core/src/placement";
import { cloneProject, sampleNames, sampleProject, templateTracks, templates, type SampleKey, type TemplateKey } from "../../../packages/core/src/projects";
import { decodeProject, encodeProject } from "../../../packages/core/src/serialization";
import type { Project } from "../../../packages/shared-types/src/project";
import { Button, Modal, NumberField, TextField } from "./components/ui";
import { ExportPanel, VideoLibrary } from "./features/ExportPanel";
import { ImageImport } from "./features/ImageImport";
import { Inspector } from "./features/Inspector";
import { Timeline } from "./features/Timeline";
import { TrackEditor } from "./features/TrackEditor";
import { Viewport, type Transport } from "./features/Viewport";
import { deleteProject, listProjects, recentProject, saveProject } from "./persistence";
import { resetProject, useStudio, type Tool } from "./state";

const tools = [
  ["select", "Select", MousePointer2, "V"], ["freehand", "Freehand", Pencil, "P"], ["line", "Line", Minus, "L"],
  ["polyline", "Polyline", MoveUpRight, ""], ["bezier", "Bezier", Spline, "B"], ["quadratic", "Quadratic", Spline, ""],
  ["spiral", "Spiral", Waves, "S"], ["circle", "Circle", Circle, ""], ["ellipse", "Ellipse", Circle, ""],
  ["rectangle", "Rectangle", Square, ""], ["sine", "Sine", Waves, ""], ["zigzag", "Zigzag", MoveUpRight, ""],
  ["manual", "Domino", Box, ""], ["eraser", "Erase", Eraser, ""], ["pan", "Pan", Hand, ""],
] as const;

function LeftPanel({ loadSample }: { loadSample: (key: SampleKey) => void }) {
  const state = useStudio();
  const [template, setTemplate] = useState<TemplateKey>("line");
  return <aside className="left-panel">
    <div className="sidebar-heading"><h2>Workspace</h2><Grid2X2 size={15} /></div>
    <div className="left-scroll">
      <section className="left-section">
        <h3>Track Tools</h3>
        <div className="tool-grid">
          {tools.map(([tool, label, Icon, shortcut]) => <button key={tool} className={state.tool === tool ? "tool selected" : "tool"}
            title={shortcut ? label + " (" + shortcut + ")" : label} data-testid={"draw-" + tool} aria-pressed={state.tool === tool} onClick={() => state.setTool(tool)}>
            <Icon size={17} /><span>{label}</span>
          </button>)}
        </div>
        {state.tool === "freehand" && <label className="slider-field"><span>Smoothing</span>
          <input type="range" aria-label="Freehand smoothing" min={0} max={1} step={0.01} value={state.smoothing} onChange={event => useStudio.setState({ smoothing: Number(event.target.value) })} />
          <b>{Math.round(state.smoothing * 100)}%</b>
        </label>}
        <details className="grid-settings">
          <summary>Grid settings</summary>
          <NumberField label="Grid size" value={state.grid * 100} min={0.5} max={500} suffix="cm" step="any" onCommit={size => useStudio.setState({ grid: size / 100 })} />
        </details>
      </section>
      <section className="left-section">
        <h3><Layers3 size={14} /> Tracks <span className="badge">{state.project.tracks.length}</span></h3>
        {state.project.tracks.length === 0 && <p className="muted">No tracks yet</p>}
        {state.project.tracks.map(track => <div className={state.tracks.includes(track.id) ? "track-row selected" : "track-row"} key={track.id}>
          <button className="track-select" title={track.name} onClick={event => state.select(track.id, event.shiftKey)}>
            <span className="track-icon" style={{ background: track.palette.colors[0] }} /><span>{track.name}</span>
          </button>
          <Button size="icon" variant="ghost" title={track.enabled ? "Disable track" : "Enable track"} aria-label={track.enabled ? "Disable track" : "Enable track"} onClick={() => state.mutate(project => {
            const row = project.tracks.find(row => row.id === track.id);
            if (row) row.enabled = !row.enabled;
          })}>{track.enabled ? <Eye /> : <EyeOff />}</Button>
        </div>)}
      </section>
      <section className="left-section">
        <h3><Spline size={14} /> Templates</h3>
        <div className="template-picker">
          <select aria-label="Track template" value={template} onChange={event => setTemplate(event.target.value as TemplateKey)}>
            {templates.map(({ key, name }) => <option key={key} value={key}>{name}</option>)}
          </select>
          <Button size="small" onClick={() => {
            const tracks = templateTracks(template);
            const shift = state.project.tracks.length ? state.project.tracks.length * 0.14 : 0;
            state.mutate(project => {
              for (const track of tracks) {
                track.anchors = track.anchors.map(point => ({ ...point, z: point.z + shift }));
                project.tracks.push(track);
              }
              if (template === "parallel") project.simulation.trigger = "all";
            });
            state.select(tracks[0].id);
          }}>Add</Button>
        </div>
      </section>
      <section className="left-section samples">
        <h3><ClipboardList size={14} /> Sample Projects</h3>
        {sampleNames.map(sample => <button key={sample.key} onClick={() => loadSample(sample.key)}>
          <span>{sample.name}</span><small>{sample.description}</small>
        </button>)}
      </section>
    </div>
  </aside>;
}

export function App() {
  const project = useStudio(state => state.project);
  const canUndo = useStudio(state => state.past.length > 0);
  const canRedo = useStudio(state => state.future.length > 0);
  const transport = useRef<Transport>(null);
  const importFile = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"open" | "image" | "export" | "videos" | null>(null);
  const [saved, setSaved] = useState<Project[]>([]);
  const [deleteCandidate, setDeleteCandidate] = useState<Project>();
  const [side, setSide] = useState({ left: 208, right: 282, leftHidden: false, rightHidden: false, split: 48 });
  const [manualSave, setManualSave] = useState(false);
  const { tracks, budget, domino, seed } = project;
  const layout = useMemo(() => layoutProject({ tracks, budget, domino, seed }), [tracks, budget, domino, seed]);

  const handleError = useCallback((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)), []);
  const dismiss = useCallback(() => { setDialog(null); setDeleteCandidate(undefined); }, []);

  useEffect(() => {
    let live = true;
    recentProject().then(recent => {
      if (live) useStudio.getState().open(recent ?? useStudio.getState().project);
    }).catch(handleError).finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [handleError]);

  useEffect(() => {
    if (!loaded) return;
    const id = window.setTimeout(() => { void saveProject(project).catch(handleError); }, 750);
    return () => window.clearTimeout(id);
  }, [loaded, project, handleError]);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(id);
  }, [notice]);

  const save = useCallback(async (announce = true) => {
    try {
      setManualSave(true);
      await saveProject(useStudio.getState().project);
      if (announce) setNotice("Project saved locally.");
    } catch (error) { handleError(error); }
    finally { setManualSave(false); }
  }, [handleError]);

  function open(next?: Project) {
    void save(false).then(() => {
      if (next) useStudio.getState().open(next);
      else resetProject();
      dismiss();
    });
  }

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (!loaded || event.defaultPrevented || dialog) return;
      const key = event.key.toLowerCase();
      const primary = event.ctrlKey || event.metaKey;
      if (primary && key === "s") { event.preventDefault(); void save(); return; }
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable=true]")) return;
      const state = useStudio.getState();
      if (primary && key === "z") { event.preventDefault(); if (event.shiftKey) state.redo(); else state.undo(); return; }
      if (primary && key === "d") { event.preventDefault(); state.duplicate(); return; }
      if (primary || event.altKey || event.repeat) return;
      if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); transport.current?.toggle(); }
      if (key === "delete") { event.preventDefault(); state.remove(); }
      const shortcuts: Record<string, Tool> = { v: "select", p: "freehand", b: "bezier", l: "line", s: "spiral" };
      if (shortcuts[key]) state.setTool(shortcuts[key]);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [loaded, dialog, save]);

  async function showProjects() {
    try {
      setSaved(await listProjects());
      setDialog("open");
    } catch (error) { handleError(error); }
  }

  function exportJson() {
    try {
      const url = URL.createObjectURL(new Blob([encodeProject(project)], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = (project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "domino-project") + ".domino.json";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 800);
    } catch (error) { handleError(error); }
  }

  function resize(event: PointerEvent<HTMLDivElement>, target: "left" | "right" | "split") {
    const initial = side;
    const x = event.clientX;
    const width = event.currentTarget.parentElement?.clientWidth ?? 800;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (event: globalThis.PointerEvent) => {
      const change = event.clientX - x;
      const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
      if (target === "left") setSide(side => ({ ...side, left: clamp(initial.left + change, 158, 340) }));
      if (target === "right") setSide(side => ({ ...side, right: clamp(initial.right - change, 226, 440) }));
      if (target === "split") setSide(side => ({ ...side, split: clamp(initial.split + change / width * 100, 24, 76) }));
    };
    const release = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", release); window.removeEventListener("pointercancel", release); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
  }

  const sizing = {
    "--left-width": (side.leftHidden ? 0 : side.left) + "px", "--right-width": (side.rightHidden ? 0 : side.right) + "px",
    "--editor-width": side.split + "%",
  } as CSSProperties;
  if (!loaded) return <main className="studio-shell" aria-busy="true">
    <p className="viewport-error" role="status">Opening Domino Studio…</p>
  </main>;

  return <main className="studio-shell" style={sizing}>
    <header className="toolbar">
      <div className="brand"><span className="brand-mark"><Dice5 size={24} strokeWidth={2.1} /></span><span>Domino<span> Studio</span></span></div>
      <div className="project-name">
        <TextField label="Project name" value={project.name} onCommit={name => useStudio.getState().mutate(project => { project.name = name; })} />
        <Button variant="ghost" size="icon" title="Recent projects" aria-label="Recent projects" onClick={() => { void showProjects(); }}><ChevronDown size={13} /></Button>
      </div>
      <div className="toolbar-actions">
        <Button variant="ghost" size="small" onClick={() => open()} aria-label="New" title="New project"><FilePlus2 /> <span>New</span></Button>
        <Button variant="ghost" size="small" onClick={() => { void showProjects(); }} aria-label="Open" title="Open project"><FolderOpen /> <span>Open</span></Button>
        <Button variant="ghost" size="small" disabled={manualSave} onClick={() => { void save(); }} aria-label="Save" title="Save (Ctrl+S)"><Save /> <span>Save</span></Button>
        <span className="toolbar-divider" />
        <Button variant="ghost" size="icon" disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo" onClick={() => useStudio.getState().undo()}><Undo2 /></Button>
        <Button variant="ghost" size="icon" disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={() => useStudio.getState().redo()}><Redo2 /></Button>
        <span className="toolbar-divider" />
        <Button variant="ghost" size="small" title="Import project JSON" onClick={() => importFile.current?.click()}><Upload /> <span>Import</span></Button>
        <Button variant="ghost" size="small" title="Import image as dominoes" aria-label="Import Image" onClick={() => setDialog("image")}><ImagePlus /> <span>Import Image</span></Button>
        <Button variant="ghost" size="icon" title="Export project JSON" aria-label="Export project JSON" onClick={exportJson}><Download /></Button>
      </div>
      <div className="toolbar-right">
        <Button variant="ghost" size="icon" title="Toggle workspace panel" aria-label="Toggle workspace panel" onClick={() => setSide(side => ({ ...side, leftHidden: !side.leftHidden }))}><PanelLeft /></Button>
        <Button variant="ghost" size="icon" title="Toggle properties panel" aria-label="Toggle properties panel" onClick={() => setSide(side => ({ ...side, rightHidden: !side.rightHidden }))}><PanelRight /></Button>
        <Button variant="ghost" size="icon" title="Video library" aria-label="Video library" onClick={() => setDialog("videos")}><Film /></Button>
        <Button variant="primary" onClick={() => setDialog("export")}><Film /> Export <span className="wide-only">Video</span></Button>
      </div>
    </header>
    <div className="work-area">
      {!side.leftHidden && <><LeftPanel loadSample={key => open(sampleProject(key))} /><div className="resizer" role="separator" aria-label="Resize workspace panel" onPointerDown={event => resize(event, "left")} /></>}
      <div className="center">
        <TrackEditor layout={layout} />
        <div className="resizer center-resizer" role="separator" aria-label="Resize track editor and viewport" onPointerDown={event => resize(event, "split")} />
        <Viewport project={project} layout={layout} transport={transport} />
      </div>
      {!side.rightHidden && <><div className="resizer" role="separator" aria-label="Resize properties panel" onPointerDown={event => resize(event, "right")} /><Inspector layout={layout} notice={setNotice} /></>}
    </div>
    <Timeline transport={transport} />
    <input ref={importFile} type="file" accept="application/json,.json" hidden onChange={async event => {
      const target = event.currentTarget;
      const file = target.files?.[0];
      target.value = "";
      if (!file) return;
      try {
        if (file.size > 8 * 1024 * 1024) throw new Error("Project JSON exceeds 8 MiB.");
        const data = decodeProject(await file.text());
        open({ ...cloneProject(data), name: data.name });
        setNotice("Project imported.");
      } catch (error) { handleError(error); }
    }} />
    {notice && <div className="toast" role="status">{notice}</div>}
    <ExportPanel open={dialog === "export"} onClose={dismiss} dominoes={layout.dominoes} />
    {dialog === "image" && <ImageImport onClose={dismiss} onCreate={open} />}
    {dialog === "videos" && <VideoLibrary onClose={dismiss} />}
    {dialog === "open" && <Modal title="Open project" onClose={dismiss}>
      {saved.length === 0 && <p className="muted">No projects saved yet.</p>}
      <div className="item-list">{saved.map(item => <div key={item.id} className="library-item">
        <button onClick={() => open(item)}><strong>{item.name}</strong><small>{item.tracks.length} tracks · {new Date(item.updated).toLocaleString()}</small></button>
        <Button size="small" variant="ghost" onClick={() => open(cloneProject(item))}>Duplicate</Button>
        <Button size="small" variant="ghost" onClick={() => setDeleteCandidate(item)}>Delete</Button>
      </div>)}</div>
      {deleteCandidate && <div className="confirm-delete">
        <p>Delete {deleteCandidate.name} from this browser?</p>
        <Button variant="ghost" onClick={() => setDeleteCandidate(undefined)}>Keep project</Button>
        <Button variant="destructive" onClick={async () => {
          try {
            await deleteProject(deleteCandidate.id);
            if (project.id === deleteCandidate.id) resetProject();
            setDeleteCandidate(undefined);
            setSaved(await listProjects());
          } catch (error) { handleError(error); }
        }}>Delete project</Button>
      </div>}
    </Modal>}
  </main>;
}
