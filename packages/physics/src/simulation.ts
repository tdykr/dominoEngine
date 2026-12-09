import RAPIER from "@dimforge/rapier3d-compat";
import type { Domino } from "../../core/src/placement";
import type { Project } from "../../shared-types/src/project";

export type ImpactEvent = {
  time: number;
  intensity: number;
  pan: number;
  material: Domino["style"]["impact"];
  seed: number;
};

export type SimulationStats = {
  time: number;
  fallen: number;
  total: number;
  active: number;
  lastFallen: string | null;
  stepMs: number;
  stuck: boolean;
  still: boolean;
};

let initialized: Promise<void> | undefined;

export function initializePhysics() {
  return initialized ??= RAPIER.init();
}

export function initialPose(domino: Domino) {
  const tilt = domino.style.tilt;
  const x = Math.sin(tilt / 2);
  const y = Math.sin(domino.yaw / 2);
  const wx = Math.cos(tilt / 2);
  const wy = Math.cos(domino.yaw / 2);
  return {
    position: { x: domino.x, y: domino.elevation + (domino.style.height * Math.cos(tilt) + domino.style.thickness * Math.abs(Math.sin(tilt))) / 2 + 0.0006, z: domino.z },
    rotation: { x: x * wy, y: y * wx, z: -x * y, w: wx * wy },
  };
}

function magnitude(vector: { x: number; y: number; z: number }) {
  return Math.hypot(vector.x, vector.y, vector.z);
}

export class DominoSimulation {
  readonly dt: number;
  readonly world: RAPIER.World;
  readonly impacts: ImpactEvent[] = [];
  readonly transforms: Float32Array;
  readonly stats: SimulationStats;
  private readonly queue = new RAPIER.EventQueue(true);
  private readonly bodyMap = new Map<number, number>();
  private readonly bodies: RAPIER.RigidBody[];
  private readonly firstIndices: number[] = [];
  private readonly fallen: Uint8Array;
  private readonly lastImpact = new Map<string, number>();
  private ticks = 0;
  private delayed = false;
  private armed = false;
  private lastMotion = 0;
  private lastFallTime = 0;
  private disposed = false;
  private collecting = false;

  constructor(readonly project: Project, readonly dominoes: readonly Domino[]) {
    const config = project.simulation;
    this.dt = 1 / config.hz;
    this.world = new RAPIER.World({ x: 0, y: -config.gravity, z: 0 });
    this.world.timestep = this.dt;
    this.world.numSolverIterations = config.solverIterations;
    this.world.integrationParameters.lengthUnit = 0.06;
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.1, 500).setTranslation(0, -0.1, 0)
      .setFriction(0.72).setRestitution(0.05));
    this.fallen = new Uint8Array(dominoes.length);
    this.transforms = new Float32Array(dominoes.length * 7);
    this.stats = { time: 0, fallen: 0, total: dominoes.length, active: 0, lastFallen: null, stepMs: 0, stuck: false, still: false };
    const tracks = new Set<string>();
    this.bodies = dominoes.map((domino, index) => {
      const { position, rotation } = initialPose(domino);
      const style = domino.style;
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z).setRotation(rotation)
        .setSleeping(true).setCanSleep(true).setCcdEnabled(config.ccd).setAngularDamping(0.12));
      const collider = this.world.createCollider(RAPIER.ColliderDesc.cuboid(style.width / 2, style.height / 2, style.thickness / 2)
        .setMass(style.mass ?? style.density * style.width * style.height * style.thickness)
        .setFriction(style.friction).setRestitution(style.restitution)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(Math.max(0.001, project.audio.threshold / this.dt)), body);
      this.bodyMap.set(collider.handle, index);
      if (!tracks.has(domino.trackId)) {
        tracks.add(domino.trackId);
        this.firstIndices.push(index);
      }
      if (Math.abs(style.tilt) > 0.06 || domino.elevation > 0) body.wakeUp();
      return body;
    });
    this.captureTransforms();
  }

  arm() {
    if (this.armed) return;
    this.armed = true;
    switch (this.project.simulation.trigger) {
      case "first": this.push(this.firstIndices[0]); break;
      case "all": this.firstIndices.forEach(index => this.push(index)); break;
      case "delayed": this.delayed = true; break;
      case "manual": break;
    }
  }

  push(index: number) {
    const body = this.bodies[index];
    const domino = this.dominoes[index];
    if (!body || !domino) return;
    const center = body.translation();
    const mass = body.mass();
    const impulse = mass * this.project.simulation.strength;
    body.applyImpulseAtPoint(
      { x: Math.sin(domino.yaw) * impulse, y: 0, z: Math.cos(domino.yaw) * impulse },
      { x: center.x, y: center.y + domino.style.height * 0.41, z: center.z }, true,
    );
    this.collecting = true;
    this.lastMotion = this.stats.time;
    this.stats.still = false;
    this.stats.stuck = false;
  }

  private captureTransforms() {
    this.bodies.forEach((body, index) => {
      const position = body.translation();
      const rotation = body.rotation();
      const i = index * 7;
      this.transforms[i] = position.x;
      this.transforms[i + 1] = position.y;
      this.transforms[i + 2] = position.z;
      this.transforms[i + 3] = rotation.x;
      this.transforms[i + 4] = rotation.y;
      this.transforms[i + 5] = rotation.z;
      this.transforms[i + 6] = rotation.w;
    });
  }

  private trackImpact(first: number, second: number, force: number) {
    if (!this.collecting || this.impacts.length >= 150000) return;
    const a = this.bodyMap.get(first);
    const b = this.bodyMap.get(second);
    const index = a ?? b;
    if (index === undefined) return;
    const time = this.stats.time;
    const impulse = force * this.dt;
    if (impulse < this.project.audio.threshold) return;
    const body = this.bodies[index];
    const other = a !== undefined && b !== undefined ? this.bodies[b] : undefined;
    const domino = this.dominoes[index];
    const speed = magnitude(body.linvel()) + magnitude(body.angvel()) * domino.style.height * 0.5;
    const otherSpeed = other ? magnitude(other.linvel()) + magnitude(other.angvel()) * 0.03 : 0;
    if (Math.max(speed, otherSpeed) < (other ? 0.045 : 0.09)) return;
    const key = Math.min(first, second) + ":" + Math.max(first, second);
    if (time - (this.lastImpact.get(key) ?? -1) < 0.07) return;
    this.lastImpact.set(key, time);
    this.impacts.push({
      time,
      intensity: Math.min(1, Math.pow(impulse / 0.016, 0.48)),
      pan: Math.max(-0.9, Math.min(0.9, body.translation().x * 1.6)),
      material: domino.style.impact,
      seed: (this.project.seed + Math.imul(this.impacts.length + 1, 0x9e3779b1)) >>> 0,
    });
  }

  step(capture = true) {
    if (this.disposed) return;
    const now = performance.now();
    if (this.delayed && this.stats.time + 1e-8 >= this.project.simulation.delay) {
      this.delayed = false;
      this.push(this.firstIndices[0]);
    }
    this.world.step(this.queue);
    this.ticks++;
    this.stats.time = this.ticks * this.dt;
    this.queue.drainContactForceEvents(event => this.trackImpact(event.collider1(), event.collider2(), event.totalForceMagnitude()));
    let active = 0;
    let moving = false;
    this.bodies.forEach((body, index) => {
      if (!body.isSleeping()) {
        active++;
        if (magnitude(body.linvel()) > 0.025 || magnitude(body.angvel()) > 0.45) moving = true;
      }
      if (this.fallen[index]) return;
      const { x, z } = body.rotation();
      if (1 - 2 * (x * x + z * z) < 0.64) {
        this.fallen[index] = 1;
        this.stats.fallen++;
        this.stats.lastFallen = this.dominoes[index].id;
        this.lastFallTime = this.stats.time;
        this.collecting = true;
      }
    });
    if (moving) this.lastMotion = this.stats.time;
    this.stats.active = active;
    this.stats.still = !this.delayed && this.stats.time - this.lastMotion > 0.9;
    this.stats.stuck = this.stats.still && this.stats.fallen < this.dominoes.length
      && this.stats.time - this.lastFallTime > 0.9 && this.collecting;
    if (capture) this.captureTransforms();
    this.stats.stepMs = performance.now() - now;
  }

  advance(time: number) {
    const target = Math.floor(time / this.dt + 1e-7);
    while (this.ticks < target && !this.disposed) this.step(false);
    this.captureTransforms();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.queue.free();
    this.world.free();
  }
}
