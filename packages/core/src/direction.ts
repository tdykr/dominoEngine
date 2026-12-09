import type { ChainFrame } from "../../physics/src/simulation";
import type { CameraSettings, DirectorShot, Project } from "../../shared-types/src/project";

export const shotNames: Record<DirectorShot["id"], string> = {
  establish: "Establishing shot", trigger: "First trigger", follow: "Chain follow",
  reveal: "Pattern reveal", impact: "Final impact", final: "Result overview",
};

const modes: Record<DirectorShot["id"], CameraSettings["mode"]> = {
  establish: "orbit", trigger: "macro-follow", follow: "cinematic-follow",
  reveal: "top", impact: "macro-follow", final: "orbit",
};

export type ScheduledShot = { id: DirectorShot["id"]; start: number; mode: CameraSettings["mode"]; blend: number };
export type ProductionPlan = {
  start: number; finish: number; hold: number; speed: number;
  slow: { start: number; end: number; speed: number } | null;
  shots: ScheduledShot[];
};

export function productionPlan(project: Project, end: number, history: readonly ChainFrame[]) {
  const { trimStart, trimEnd } = project.export;
  const finish = Math.min(trimEnd ?? end, end);
  const enabled = project.director.enabled ? project.director.shots.filter(shot => shot.enabled) : [];
  const setting = (id: DirectorShot["id"]) => enabled.find(shot => shot.id === id);
  const hold = Math.max(project.export.hold, setting("final")?.duration ?? 0);
  const visible = history.filter(frame => frame.time <= finish + 1e-6 && frame.time >= trimStart - 1e-6);
  const first = visible.find(frame => frame.fronts.length || frame.impact)?.time;
  const reversed = [...visible].reverse();
  const finalFallTime = reversed.find((frame, index) => frame.fallen > (reversed[index + 1]?.fallen ?? 0))?.time;
  const lateImpact = reversed.find(frame => frame.impact > 0.025 && frame.time >= (finalFallTime ?? 0) - 0.22
    && frame.time <= (finalFallTime ?? finish) + 0.5);
  const finalImpact = lateImpact?.time ?? null;
  const establish = setting("establish");
  const start = establish && first !== undefined && trimStart === 0 && establish.start === null ? -establish.duration : trimStart;
  const followStart = (first ?? trimStart) + (setting("trigger")?.duration ?? 0.12);
  const completion = visible.find(frame => frame.total && frame.fallen / frame.total >= 0.82)?.time;
  const finalStart = visible.find(frame => frame.still)?.time ?? finish;
  const reveal = Math.max(followStart + (setting("follow")?.duration ?? 0.2),
    completion === undefined ? (finalFallTime ?? finish) - 0.12 : Math.max(completion, finalStart - (setting("reveal")?.duration ?? 0.65)));
  const anchors: Record<DirectorShot["id"], number> = {
    establish: start, trigger: Math.max(trimStart, (first ?? trimStart) - 0.07), follow: followStart,
    reveal, impact: (finalImpact ?? finish) - (setting("impact")?.duration ?? 0.6) * 0.55, final: finalStart,
  };
  const usable = enabled.filter(shot => shot.start !== null || (shot.id === "final" ||
    (first !== undefined && (shot.id !== "impact" || finalImpact !== null))));
  const slots = usable.map(shot => anchors[shot.id]).sort((a, b) => a - b);
  const shots: ScheduledShot[] = [];
  for (const [index, shot] of usable.entries()) {
    const previous = shots.at(-1);
    const time = Math.max(start, shot.start ?? slots[index], previous ? previous.start + 0.18 : start);
    if (time > finish + hold) continue;
    if (shot.id === "reveal" && shot.start === null && time > finish - 0.12) continue;
    shots.push({ id: shot.id, start: time, mode: shot.camera ?? (shot.id === "follow" && project.camera.mode.endsWith("-follow") ? project.camera.mode : modes[shot.id]),
      blend: shot.transition === "blend" ? Math.min(0.65, shot.duration * 0.67) : 0 });
  }
  const slowStart = Math.max(trimStart, (finalImpact ?? finish) - 0.26);
  const slowEnd = Math.min(finish, (finalImpact ?? finish) + 0.32);
  const slow = project.director.slowFinal && finalImpact !== null && slowEnd > slowStart
    ? { start: slowStart, end: slowEnd, speed: project.director.slowSpeed } : null;
  return { start, finish, hold, speed: project.camera.playbackSpeed, slow, shots } satisfies ProductionPlan;
}

export function playbackRate(plan: ProductionPlan, source: number) {
  if (source < 0) return 1;
  if (plan.slow && source >= plan.slow.start && source < plan.slow.end) return plan.speed * plan.slow.speed;
  return plan.speed;
}

export function presentationTime(plan: ProductionPlan, source: number) {
  const preroll = Math.max(0, -plan.start);
  if (source < 0) return source - plan.start;
  const regular = (source - Math.max(0, plan.start)) / plan.speed;
  const extra = plan.slow ? Math.max(0, Math.min(source, plan.slow.end) - plan.slow.start) * (1 / plan.slow.speed - 1) / plan.speed : 0;
  return preroll + regular + extra;
}

export function sourceTime(plan: ProductionPlan, elapsed: number) {
  const preroll = Math.max(0, -plan.start);
  if (elapsed < preroll) return plan.start + elapsed;
  const finish = presentationTime(plan, plan.finish);
  if (elapsed >= finish) return plan.finish + elapsed - finish;
  if (plan.slow) {
    const slowStart = presentationTime(plan, plan.slow.start);
    const slowEnd = presentationTime(plan, plan.slow.end);
    if (elapsed >= slowEnd) return plan.slow.end + (elapsed - slowEnd) * plan.speed;
    if (elapsed >= slowStart) return plan.slow.start + (elapsed - slowStart) * plan.speed * plan.slow.speed;
  }
  return Math.max(0, plan.start) + (elapsed - preroll) * plan.speed;
}
