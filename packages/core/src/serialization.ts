import { projectSchema, type Project } from "../../shared-types/src/project";

export function decodeProject(input: string) {
  return projectSchema.parse(JSON.parse(input));
}

export function encodeProject(project: Project) {
  return JSON.stringify(projectSchema.parse(project), null, 2);
}
