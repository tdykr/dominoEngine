import { Download, Film, FolderOpen, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { JobState, VideoFile } from "../../../server/src/render";
import type { Domino } from "../../../../packages/core/src/placement";
import { decodeProject } from "../../../../packages/core/src/serialization";
import { aspectOptions, type ExportSettings } from "../../../../packages/shared-types/src/project";
import { Button, Modal, NumberField, SelectField, Toggle } from "../components/ui";
import { useStudio } from "../state";
import { ProductionImage } from "./ProductionView";

const final = new Set(["complete", "failed", "cancelled"]);
const stages = { queued: "Queued", preparing: "Preparing", simulating: "Simulating", rendering: "Rendering frames", mixing: "Mixing impact audio", encoding: "Finalizing MP4", complete: "Export complete", failed: "Export failed", cancelled: "Export cancelled" };
const formatBytes = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1) + " MB";
const time = (seconds: number) => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const content = await response.json();
  if (!response.ok) throw new Error(content.error || "Request failed.");
  return content as T;
}

function BatchExport() {
  const [files, setFiles] = useState<File[]>([]);
  const [jobs, setJobs] = useState<JobState[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const polling = jobs.filter(job => !final.has(job.stage)).map(job => job.id).join(",");
  useEffect(() => {
    if (!polling) return;
    const abort = new AbortController();
    let running = false;
    const timer = window.setInterval(() => {
      if (running) return;
      running = true;
      void Promise.all(polling.split(",").map(id => request<JobState>("/api/exports/" + id, { signal: abort.signal }))).then(updates => {
        if (!abort.signal.aborted) setJobs(current => current.map(job => updates.find(update => update.id === job.id) ?? job));
      }).catch((error: Error) => {
        if (!abort.signal.aborted) setError(error.message);
      }).finally(() => { running = false; });
    }, 600);
    return () => { abort.abort(); window.clearInterval(timer); };
  }, [polling]);

  async function queue() {
    setError("");
    setPending(true);
    try {
      const projects = await Promise.all(files.map(async file => {
        try { return decodeProject(await file.text()); }
        catch (error) { throw new Error(file.name + " — " + (error instanceof Error ? error.message : String(error))); }
      }));
      const next = await request<JobState[]>("/api/exports/batch", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(projects),
      });
      setJobs(current => [...current.filter(job => !final.has(job.stage)), ...next]);
      setFiles([]);
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setPending(false); }
  }

  return <details className="export-logs batch-export"><summary>Batch render saved projects</summary>
    <div className="property-actions">
      <label className="batch-input">Project files<input type="file" multiple accept="application/json,.json" onChange={event => {
        const selected = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        if (selected.length > 6) { setError("Choose up to six project files."); return; }
        setError("");
        setFiles(selected);
      }} /></label>
      <Button size="small" disabled={pending || !files.length} onClick={() => { void queue(); }}>Queue {files.length || ""} MP4s</Button>
    </div>
    {error && <p className="warning" role="alert">{error}</p>}
    <div className="item-list">
      {jobs.map(job => <div className="batch-job" key={job.id}>
        <span>{job.projectName} · {job.error || stages[job.stage]}{job.stage === "rendering" ? ` ${job.percent}%` : ""}</span>
        {job.file && <Button asChild size="small"><a download href={"/api/videos/" + job.file.id + "?download=1"}>Download</a></Button>}
        {!final.has(job.stage) && <Button size="small" onClick={() => {
          void request("/api/exports/" + job.id, { method: "DELETE" }).catch((error: Error) => setError(error.message));
        }}>Cancel</Button>}
      </div>)}
    </div>
  </details>;
}

export function ExportPanel({ open, onClose, dominoes }: { open: boolean; onClose: () => void; dominoes: readonly Domino[] }) {
  const project = useStudio(state => state.project);
  const mutate = useStudio(state => state.mutate);
  const [job, setJob] = useState<JobState>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const settings = project.export;
  const id = job?.id;
  const busy = !!job && !final.has(job.stage);
  useEffect(() => {
    if (!busy || !id) return;
    let running = false;
    const abort = new AbortController();
    async function update() {
      if (running) return;
      running = true;
      try {
        const next = await request<JobState>("/api/exports/" + id, { signal: abort.signal });
        if (!abort.signal.aborted) setJob(next);
      } catch (error) {
        if (!abort.signal.aborted) setError(error instanceof Error ? error.message : "Could not read export status.");
      } finally { running = false; }
    }
    const interval = window.setInterval(() => { void update(); }, 550);
    void update();
    return () => { window.clearInterval(interval); abort.abort(); };
  }, [busy, id]);

  async function start() {
    setError("");
    setPending(true);
    try {
      const next = await request<JobState>("/api/exports", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(useStudio.getState().project),
      });
      setJob(next);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not start export."); }
    finally { setPending(false); }
  }

  const patch = (partial: Partial<ExportSettings>) => mutate(project => { project.export = { ...project.export, ...partial }; });
  const report = (error: unknown) => setError(error instanceof Error ? error.message : String(error));
  if (!open) return null;

  return <Modal title="Export video" onClose={onClose} className="export-modal">
    <div className="export-grid">
      <div className="export-preview">
        {job?.file ? <video key={job.file.id} src={"/api/videos/" + job.file.id} controls preload="metadata" /> :
          <ProductionImage project={project} dominoes={dominoes} />}
      </div>
      <fieldset disabled={busy || pending}>
        <SelectField label="Aspect ratio" value={settings.aspect} entries={aspectOptions} onChange={aspect => patch({ aspect })} />
        <SelectField label="Resolution" value={String(settings.resolution) as "720" | "1080" | "1440" | "2160"} entries={[["720", "720p"], ["1080", "1080p"], ["1440", "1440p"], ["2160", "4K"]]}
          onChange={resolution => patch({ resolution: Number(resolution) as ExportSettings["resolution"] })} />
        <SelectField label="Frame rate" value={String(settings.fps) as "24" | "30" | "60"} entries={[["24", "24 FPS"], ["30", "30 FPS"], ["60", "60 FPS"]]}
          onChange={fps => patch({ fps: Number(fps) as ExportSettings["fps"] })} />
        <SelectField label="Duration" value={settings.mode} entries={[["auto", "Automatic"], ["manual", "Manual duration"]]} onChange={mode => patch({ mode })} />
        <NumberField label={settings.mode === "auto" ? "Maximum duration" : "Duration seconds"} value={settings.duration} min={0.25} max={120} step="any" suffix="s" onCommit={duration => patch({ duration })} />
        <NumberField label="Trim start" value={settings.trimStart} min={0} max={119.75} step="any" suffix="s" onCommit={trimStart => patch({ trimStart })} />
        <Toggle label="Trim end" checked={settings.trimEnd !== null} onChange={enabled => patch({ trimEnd: enabled ? settings.duration : null })} />
        {settings.trimEnd !== null && <NumberField label="Trim end seconds" value={settings.trimEnd} min={0.25} max={120} step="any" suffix="s" onCommit={trimEnd => patch({ trimEnd })} />}
        <NumberField label="Final hold" value={settings.hold} min={0} max={10} step="any" suffix="s" onCommit={hold => patch({ hold })} />
        <NumberField label="CRF quality" value={settings.crf} min={15} max={35} step={1} onCommit={crf => patch({ crf: Math.round(crf) })} />
        <SelectField label="Encoder preset" value={settings.preset} entries={[["ultrafast", "Ultrafast"], ["veryfast", "Very fast"], ["fast", "Fast"], ["medium", "Medium"], ["slow", "Slow"]]} onChange={preset => patch({ preset })} />
        <SelectField label="Encoder" value={settings.encoder} entries={[["cpu", "CPU H.264"], ["auto", "Auto-detect"], ["nvenc", "NVIDIA NVENC"], ["qsv", "Intel Quick Sync"], ["amf", "AMD AMF"]]} onChange={encoder => patch({ encoder })} />
      </fieldset>
    </div>
    {job && <div className="export-progress" data-testid="export-status">
      <div className="export-progress-top"><strong>{stages[job.stage]}</strong><span>{job.percent}%</span></div>
      <progress value={job.percent} max={100} aria-label="Export progress" />
      <div className="export-details">
        <span>{job.frames.toLocaleString()} / {job.total.toLocaleString()} frames</span><span>Elapsed {time(job.elapsed)}</span>
        {job.eta !== null && <span>ETA {time(job.eta)}</span>}
        {job.file && <span>{formatBytes(job.file.bytes)}</span>}
      </div>
      <details className="export-logs"><summary>Export logs</summary><pre>{job.logs.join("\n")}</pre></details>
    </div>}
    {(error || job?.error) && <p role="alert" className="warning">{error || job?.error}</p>}
    <BatchExport />
    <div className="modal-actions">
      {job?.file && <Button asChild><a download href={"/api/videos/" + job.file.id + "?download=1"}><Download /> Download MP4</a></Button>}
      <Button onClick={() => { void request("/api/output/open", { method: "POST" }).catch(report); }}><FolderOpen /> Output folder</Button>
      {busy ? <Button variant="destructive" onClick={() => { void request("/api/exports/" + id, { method: "DELETE" }).catch(report); }}>Cancel export</Button>
        : <Button variant="primary" disabled={pending || !dominoes.length} onClick={() => { void start(); }}>{pending ? <LoaderCircle className="spinner" /> : <Film />} {job?.stage === "failed" ? "Retry export" : "Render MP4"}</Button>}
    </div>
  </Modal>;
}

export function VideoLibrary({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<VideoFile[]>();
  const [active, setActive] = useState<VideoFile>();
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    request<VideoFile[]>("/api/videos", { signal: abort.signal }).then(setFiles).catch(error => {
      if (!abort.signal.aborted) setError(String(error));
    });
    return () => abort.abort();
  }, []);
  return <Modal title="Video library" onClose={onClose}>
    {!files && !error && <p className="muted">Loading local videos…</p>}
    {error && <p className="warning">{error}</p>}
    {files?.length === 0 && <p className="muted">Rendered videos will appear here.</p>}
    {active && <video className="library-preview" key={active.id} src={"/api/videos/" + active.id} controls preload="metadata" />}
    <div className="item-list">{files?.map(file => <div key={file.id} className="library-item">
      <button onClick={() => setActive(file)}><strong>{file.projectName}</strong><small>{file.width} × {file.height} · {file.fps} FPS · {time(file.duration)} · {new Date(file.created).toLocaleDateString()}</small></button>
      <Button asChild variant="ghost" size="icon"><a aria-label="Download MP4" download href={"/api/videos/" + file.id + "?download=1"}><Download /></a></Button>
    </div>)}</div>
  </Modal>;
}
