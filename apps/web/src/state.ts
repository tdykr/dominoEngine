import { create } from "zustand";
import { createTrack, newProject, sampleProject } from "../../../packages/core/src/projects";
import { transformAnchors } from "../../../packages/geometry/src/paths";
import type { Anchor, Project } from "../../../packages/shared-types/src/project";

export type Tool = "select" | "freehand" | "line" | "polyline" | "quadratic" | "bezier" | "spiral"
  | "circle" | "ellipse" | "rectangle" | "zigzag" | "sine" | "manual" | "eraser" | "pan";

type Store = {
  project: Project;
  past: Project[];
  future: Project[];
  tracks: string[];
  pieces: string[];
  activeAnchor: number | null;
  tool: Tool;
  snap: boolean;
  grid: number;
  smoothing: number;
  select: (track: string | null, extend?: boolean) => void;
  selectPiece: (track: string, piece: string, extend?: boolean) => void;
  anchor: (index: number | null) => void;
  setTool: (tool: Tool) => void;
  mutate: (change: (project: Project) => void) => void;
  open: (project: Project) => void;
  undo: () => void;
  redo: () => void;
  addTrack: (anchors: Anchor[]) => void;
  duplicate: () => void;
  remove: () => void;
};

export const useStudio = create<Store>((set, get) => ({
  project: sampleProject("spiral"),
  past: [], future: [], tracks: [], pieces: [], activeAnchor: null,
  tool: "select", snap: false, grid: 0.05, smoothing: 0.42,
  select: (track, extend) => set(state => ({
    tracks: !track ? [] : extend ? state.tracks.includes(track) ? state.tracks.filter(id => id !== track) : [...state.tracks, track] : [track],
    pieces: [], activeAnchor: null,
  })),
  selectPiece: (track, piece, extend) => set(state => ({
    tracks: [track], activeAnchor: null,
    pieces: extend ? state.pieces.includes(piece) ? state.pieces.filter(id => id !== piece) : [...state.pieces, piece] : [piece],
  })),
  anchor: index => set({ activeAnchor: index }),
  setTool: tool => set({ tool }),
  mutate: change => set(state => {
    const project = structuredClone(state.project);
    change(project);
    for (const key of ["tracks", "domino", "budget", "simulation", "camera", "look", "director", "content", "export", "audio"] as const) {
      if (JSON.stringify(project[key]) === JSON.stringify(state.project[key])) Object.assign(project, { [key]: state.project[key] });
    }
    project.updated = new Date().toISOString();
    return { project, past: [...state.past.slice(-39), state.project], future: [] };
  }),
  open: project => set({ project, past: [], future: [], tracks: project.tracks[0] ? [project.tracks[0].id] : [], pieces: [], activeAnchor: null, tool: "select" }),
  undo: () => set(state => {
    const project = state.past.at(-1);
    return project ? { project, past: state.past.slice(0, -1), future: [state.project, ...state.future], pieces: [], activeAnchor: null } : state;
  }),
  redo: () => set(state => {
    const project = state.future[0];
    return project ? { project, past: [...state.past, state.project], future: state.future.slice(1), pieces: [], activeAnchor: null } : state;
  }),
  addTrack: anchors => {
    const state = get();
    const track = createTrack(anchors, "Track " + (state.project.tracks.length + 1));
    state.mutate(project => { project.tracks.push(track); });
    state.select(track.id);
  },
  duplicate: () => {
    const state = get();
    if (!state.tracks.length) return;
    if (state.pieces.length) {
      const newIds: string[] = [];
      state.mutate(project => {
        for (const track of project.tracks.filter(track => state.tracks.includes(track.id))) {
          const copies = track.manual.filter(piece => state.pieces.includes(piece.id)).map(piece => {
            const id = crypto.randomUUID();
            newIds.push(id);
            return { ...piece, id, position: { x: piece.position.x + 0.04, z: piece.position.z + 0.04 } };
          });
          track.manual.push(...copies);
        }
      });
      set({ pieces: newIds });
      return;
    }
    const copies = state.project.tracks.filter(track => state.tracks.includes(track.id)).map(track => ({
      ...structuredClone(track), id: crypto.randomUUID(), name: (track.name + " Copy").slice(0, 100),
      anchors: transformAnchors(track.anchors, point => ({ x: point.x + 0.09, z: point.z + 0.09 })),
      branches: [],
      manual: track.manual.map(piece => ({
        ...piece, id: crypto.randomUUID(), position: { x: piece.position.x + 0.09, z: piece.position.z + 0.09 },
      })),
    }));
    state.mutate(project => { project.tracks.push(...copies); });
    set({ tracks: copies.map(copy => copy.id) });
  },
  remove: () => {
    const state = get();
    if (!state.tracks.length) return;
    state.mutate(project => {
      if (state.pieces.length) {
        for (const track of project.tracks) track.manual = track.manual.filter(piece => !state.pieces.includes(piece.id));
      } else if (state.activeAnchor !== null && state.tracks.length === 1) {
        const track = project.tracks.find(row => row.id === state.tracks[0]);
        if (track && track.anchors.length > 2) track.anchors.splice(state.activeAnchor, 1);
      } else {
        project.tracks = project.tracks.filter(track => !state.tracks.includes(track.id));
        for (const track of project.tracks) track.branches = track.branches.filter(id => !state.tracks.includes(id));
      }
    });
    set(state => ({ tracks: state.tracks.filter(id => state.project.tracks.some(track => track.id === id)), pieces: [], activeAnchor: null }));
  },
}));

export function resetProject() {
  useStudio.getState().open(newProject());
}
