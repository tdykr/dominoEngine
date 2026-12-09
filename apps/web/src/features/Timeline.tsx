import { Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import type { RefObject } from "react";
import { Button } from "../components/ui";
import { usePlayback, type Transport } from "./Viewport";

export function Timeline({ transport }: { transport: RefObject<Transport | null> }) {
  const { ready, playing, stats, speed, furthest, fps, drawingMs } = usePlayback();
  const percentage = stats.total ? Math.round(100 * stats.fallen / stats.total) : 0;
  const limit = Math.max(4, Math.ceil(furthest / 4) * 4);
  const label = !ready ? "Loading" : stats.stuck ? "Possible stuck chain" : !playing && stats.total > 0 && stats.fallen === stats.total ? "Complete" : playing ? "Simulating" : stats.time > 0 ? "Paused" : "Ready";
  return <section className="timeline" aria-label="Simulation timeline">
    <div className="timeline-head">
      <h2>Simulation Timeline</h2>
      <span className={"timeline-status" + (stats.stuck ? " stuck" : "")}><i />{label}</span>
      <div className="transport">
        <Button size="icon" variant="ghost" title="Reset simulation" aria-label="Reset simulation" disabled={!ready} onClick={() => transport.current?.reset()}><RotateCcw /></Button>
        <Button size="icon" variant="primary" aria-label={playing ? "Pause simulation" : "Play simulation"} title="Play or pause (Space)" data-testid="play-simulation"
          disabled={!ready || !stats.total} onClick={() => transport.current?.toggle()}>{playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</Button>
        <Button size="icon" variant="ghost" aria-label="Step forward" title="Step forward one tick" disabled={!ready || !stats.total} onClick={() => transport.current?.step()}><SkipForward /></Button>
        <select aria-label="Playback speed" value={speed} onChange={event => usePlayback.setState({ speed: Number(event.target.value) })}>
          {[0.25, 0.5, 1, 2, 4].map(value => <option value={value} key={value}>{value}×</option>)}
        </select>
        <output data-testid="simulation-time">{stats.time.toFixed(2)} s</output>
      </div>
      <span className="performance" title="Draw time is CPU submission time">{fps} FPS <b>·</b> {stats.stepMs.toFixed(2)} ms physics <b>·</b> {drawingMs.toFixed(1)} ms draw <b>·</b> {stats.active}/{stats.total} active</span>
    </div>
    <div className="timeline-body">
      <div className="ruler" aria-hidden="true">{Array.from({ length: 9 }, (_, index) => <span key={index}>{(index * limit / 8).toFixed(1)}s</span>)}</div>
      <div className="timeline-lane">
        <div className="timeline-fill" style={{ width: 100 * Math.min(furthest, limit) / limit + "%" }} />
        <div className="playhead" style={{ left: 100 * Math.min(stats.time, limit) / limit + "%" }} />
        <input type="range" aria-label="Seek recorded simulation" min={0} max={limit} step={0.01} value={stats.time} disabled={!furthest}
          onChange={event => transport.current?.seek(Math.min(furthest, Number(event.target.value)))} />
      </div>
    </div>
    <div className="timeline-foot">
      <span>Dominoes <b data-testid="simulation-total">{stats.total.toLocaleString()}</b></span>
      <span>Fallen <b data-testid="fallen-count">{stats.fallen.toLocaleString()}</b></span>
      <span>Remaining <b>{(stats.total - stats.fallen).toLocaleString()}</b></span>
      <div className="completion"><span>Completion</span><progress value={percentage} max={100} aria-label="Domino completion" /><b>{percentage}%</b></div>
      {stats.lastFallen && <span className="last-fallen" title={stats.lastFallen}>Last fallen <b>{stats.lastFallen.slice(-9)}</b></span>}
    </div>
  </section>;
}
