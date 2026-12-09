import { openDB, type DBSchema } from "idb";
import { projectSchema, type Project } from "../../../packages/shared-types/src/project";

interface StudioDatabase extends DBSchema {
  projects: { key: string; value: Project; indexes: { updated: string } };
  settings: { key: string; value: string };
}

function connect() {
  return openDB<StudioDatabase>("domino-studio", 1, {
    upgrade(database) {
      database.createObjectStore("projects", { keyPath: "id" }).createIndex("updated", "updated");
      database.createObjectStore("settings");
    },
  });
}

let connection: ReturnType<typeof connect> | undefined;
const db = () => connection ??= connect();

export async function saveProject(project: Project) {
  const value = projectSchema.parse(project);
  const tx = (await db()).transaction(["projects", "settings"], "readwrite");
  await Promise.all([tx.objectStore("projects").put(value), tx.objectStore("settings").put(project.id, "recent"), tx.done]);
}

export async function recentProject() {
  const database = await db();
  const id = await database.get("settings", "recent");
  return id ? loadProject(id) : undefined;
}

export async function listProjects() {
  const projects = await (await db()).getAllFromIndex("projects", "updated");
  return projects.reverse().flatMap(project => {
    const result = projectSchema.safeParse(project);
    return result.success ? [result.data] : [];
  });
}

export async function loadProject(id: string) {
  const data = await (await db()).get("projects", id);
  return data ? projectSchema.parse(data) : undefined;
}

export async function deleteProject(id: string) {
  const tx = (await db()).transaction(["projects", "settings"], "readwrite");
  const settings = tx.objectStore("settings");
  if (await settings.get("recent") === id) await settings.delete("recent");
  await tx.objectStore("projects").delete(id);
  await tx.done;
}
