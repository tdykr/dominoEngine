import { create } from "zustand";
import type { SimulationStats } from "../../../../packages/physics/src/simulation";

export const initialStats = (total: number): SimulationStats => ({ time: 0, fallen: 0, total, active: 0, lastFallen: null, stepMs: 0, stuck: false, still: false });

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
