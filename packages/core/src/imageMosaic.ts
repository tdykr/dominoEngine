import type { Track } from "../../shared-types/src/project";
import { createTrack, newProject } from "./projects";

export function readMosaic({ width, height, data }: Pick<ImageData, "width" | "height" | "data">) {
  const rows: { column: number; color: string }[][] = [];
  let count = 0;
  for (let row = 0; row < height; row++) {
    const cells: (typeof rows)[number] = [];
    for (let column = 0; column < width; column++) {
      const offset = (row * width + column) * 4;
      if (data[offset + 3] === 0) continue;
      const rgb = (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2];
      cells.push({ column, color: "#" + rgb.toString(16).padStart(6, "0") });
    }
    count += cells.length;
    rows.push(cells);
  }
  return { width, height, rows, count };
}

export function projectFromMosaic(filename: string, { width, height, rows }: ReturnType<typeof readMosaic>) {
  const name = filename.replace(/\.[^.]+$/, "").trim().slice(0, 100) || "Image Mosaic";
  const project = newProject(name);
  project.camera.mode = "top";
  project.simulation.trigger = "all";
  project.domino.width = 0.024;
  project.domino.thickness = 0.01;
  const pitch = 0.027;

  rows.forEach((cells, row) => {
    if (cells.length === 0) return;
    const z = (row - (height - 1) / 2) * pitch;
    const manual: Track["manual"] = cells.map(({ column, color }) => ({
      id: crypto.randomUUID(), position: { x: (column - (width - 1) / 2) * pitch, z },
      rotation: Math.PI / 2, elevation: 0, style: { color },
    }));
    const halfWidth = width * pitch / 2;
    project.tracks.push(createTrack([{ x: -halfWidth, z }, { x: halfWidth, z }], "Row " + (row + 1), {
      mode: "manual", manual, palette: { pattern: "single", colors: [cells[0].color] },
    }));
  });
  return project;
}
