import { MathUtils, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "three";
import type { Domino } from "../../../../packages/core/src/placement";
import type { ProductionPlan, ScheduledShot } from "../../../../packages/core/src/direction";
import type { ChainFrame, ChainFront } from "../../../../packages/physics/src/simulation";
import type { CameraSettings } from "../../../../packages/shared-types/src/project";

const up = new Vector3(0, 1, 0);
const overhead = new Vector3(0, 0, -1);
const forward = new Vector3(0, 0, -1);
const fixedStep = 1 / 60;
const decay = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const angleDelta = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export function sceneBounds(dominoes: readonly Domino[]) {
  if (!dominoes.length) return { x: 0, y: 0, z: 0, radius: 0.55, span: 1, width: 1, depth: 1, top: 0 };
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity, top = 0;
  for (const domino of dominoes) {
    const padding = Math.max(0.025, Math.hypot(domino.style.width, domino.style.thickness) / 2);
    minX = Math.min(minX, domino.x - padding);
    maxX = Math.max(maxX, domino.x + padding);
    minZ = Math.min(minZ, domino.z - padding);
    maxZ = Math.max(maxZ, domino.z + padding);
    top = Math.max(top, domino.elevation + domino.style.height);
  }
  const width = maxX - minX, depth = maxZ - minZ;
  return { x: (maxX + minX) / 2, y: top * 0.12, z: (maxZ + minZ) / 2, top, width, depth,
    radius: Math.max(0.14, Math.hypot(width, depth) / 2), span: Math.max(0.24, width, depth) };
}

type Bounds = ReturnType<typeof sceneBounds>;

export class ProductionCamera {
  private readonly tracks = new Map<string, number[]>();
  private readonly ordinals: number[] = [];
  private readonly bounds: Bounds;
  private readonly targetBounds: Bounds;
  private readonly obstacles = new Map<string, Domino[]>();
  private readonly position = new Vector3();
  private readonly target = new Vector3();
  private readonly velocity = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly desiredPosition = new Vector3();
  private readonly desiredTarget = new Vector3();
  private readonly desiredRotation = new Quaternion();
  private readonly delta = new Vector3();
  private readonly change = new Vector3();
  private readonly matrix = new Matrix4();
  private readonly roll = new Quaternion();
  private readonly keyframes: CameraSettings["keyframes"];
  private readonly obstacleCell: number;
  private history: readonly ChainFrame[] | null = null;
  private cursor = 0;
  private tick = 0;
  private selected: ChainFront | undefined;
  private selectedAt = 0;
  private direction: number | undefined;
  private overviewMix = 0;
  private focalLength = 45;
  private wantedFov = 45;
  private activeHeight = 0.06;
  private settled = false;

  constructor(private readonly pieces: readonly Domino[], readonly settings: CameraSettings, readonly aspect: number) {
    this.bounds = sceneBounds(pieces);
    this.keyframes = [...settings.keyframes].sort((a, b) => a.time - b.time);
    this.obstacleCell = Math.max(0.07, this.bounds.top * 0.6);
    pieces.forEach((piece, index) => {
      const track = this.tracks.get(piece.trackId) ?? [];
      this.ordinals[index] = track.length;
      track.push(index);
      this.tracks.set(piece.trackId, track);
      const key = this.cell(piece.x, piece.z);
      const nearby = this.obstacles.get(key) ?? [];
      nearby.push(piece);
      this.obstacles.set(key, nearby);
    });
    const selected = settings.trackId && this.tracks.get(settings.trackId);
    this.targetBounds = selected ? sceneBounds(selected.map(index => pieces[index])) : this.bounds;
    this.reset();
  }

  get front() { return this.selected; }
  get focusDistance() { return this.settings.focus || this.position.distanceTo(this.target); }

  private cell(x: number, z: number) {
    return Math.floor(x / this.obstacleCell) + ":" + Math.floor(z / this.obstacleCell);
  }

  private avoid(position: Vector3) {
    position.y = Math.max(position.y, 0.007);
    if (!this.settings.collisionAvoidance || position.y > this.bounds.top + 0.03) return;
    const cellX = Math.floor(position.x / this.obstacleCell), cellZ = Math.floor(position.z / this.obstacleCell);
    for (let x = cellX - 2; x <= cellX + 2; x++) {
      for (let z = cellZ - 2; z <= cellZ + 2; z++) {
        for (const piece of this.obstacles.get(x + ":" + z) ?? []) {
          const pad = Math.max(0.008, piece.style.height * 0.18);
          const radius = Math.hypot(piece.style.width, piece.style.thickness) / 2 + pad;
          const distance = Math.hypot(position.x - piece.x, position.z - piece.z);
          if (distance >= radius * 1.8) continue;
          // A soft shoulder keeps the camera above the conservative standing-piece envelope.
          const weight = 1 - MathUtils.smoothstep(distance, radius, radius * 1.8);
          const clearance = piece.elevation + piece.style.height + pad;
          position.y = Math.max(position.y, MathUtils.lerp(position.y, clearance, weight));
        }
      }
    }
  }

  private reset() {
    this.cursor = 0;
    this.tick = 0;
    this.selected = undefined;
    this.selectedAt = 0;
    this.direction = undefined;
    this.overviewMix = 0;
    this.settled = false;
    this.velocity.set(0, 0, 0);
    this.compose(0, undefined, 0);
    this.position.copy(this.desiredPosition);
    this.target.copy(this.desiredTarget);
    this.focalLength = this.wantedFov;
    this.orient();
    this.rotation.copy(this.desiredRotation);
  }

  private choose(frame: ChainFrame | undefined, time: number) {
    const setting = this.settings;
    const fronts = frame?.fronts ?? [];
    if (frame?.still || !fronts.length) return;
    const eligible = setting.tracking === "selected" && setting.trackId
      ? fronts.filter(front => front.trackId === setting.trackId) : fronts;
    const next = eligible.reduce<ChainFront | undefined>((best, front) =>
      !best || front.progression + front.score * 0.1 > best.progression + best.score * 0.1 ? front : best, undefined);
    if (!next) return;
    if (!this.selected || next.trackId === this.selected.trackId) {
      if (!this.selected) this.selectedAt = time;
      if (!this.selected || next.progression >= this.selected.progression - 0.006) this.selected = next;
      return;
    }
    const current = eligible.find(front => front.trackId === this.selected?.trackId);
    const gap = setting.tracking === "race" ? 0.045 : 0.08;
    if (time - this.selectedAt >= 0.65 && (current
      ? next.progression > current.progression + gap
      : time - this.selected.time > 0.32)) {
      this.selected = next;
      this.selectedAt = time;
    } else if (current && current.progression >= this.selected.progression - 0.006) {
      this.selected = current;
    }
  }

  private overview(bounds: Bounds, time: number, top: boolean, zoom = 0) {
    const tan = Math.tan(MathUtils.degToRad(this.wantedFov / 2));
    this.desiredTarget.set(bounds.x, bounds.y, bounds.z);
    if (top) {
      const fit = Math.max(bounds.width / this.aspect, bounds.depth) * (1 + this.settings.padding) / (2 * tan);
      this.desiredPosition.set(bounds.x, bounds.top + Math.max(0.18, fit * (1 - zoom)), bounds.z);
      return;
    }
    const distance = this.settings.orbitRadius || bounds.radius * (1 + this.settings.padding) /
      Math.sin(Math.atan(tan * Math.min(1, this.aspect)));
    const angle = 0.68 + time * this.settings.speed;
    const elevation = MathUtils.degToRad(this.settings.orbitElevation);
    this.desiredPosition.set(bounds.x + Math.sin(angle) * distance * Math.cos(elevation),
      bounds.y + Math.sin(elevation) * distance, bounds.z + Math.cos(angle) * distance * Math.cos(elevation));
  }

  private manual(time: number) {
    const first = this.keyframes[0];
    if (!first) {
      this.desiredPosition.fromArray(this.settings.position);
      this.desiredTarget.fromArray(this.settings.target);
      if (this.settings.mode === "orbit") this.desiredPosition.sub(this.desiredTarget).applyAxisAngle(up, time * this.settings.speed).add(this.desiredTarget);
      return;
    }
    const nextIndex = this.keyframes.findIndex(frame => frame.time >= time);
    const next = this.keyframes[nextIndex] ?? this.keyframes[this.keyframes.length - 1];
    const previous = this.keyframes[nextIndex - 1] ?? (nextIndex < 0 ? next : first);
    const mix = next.time === previous.time ? 0 : MathUtils.smoothstep(time, previous.time, next.time);
    this.desiredPosition.fromArray(previous.position).lerp(this.delta.fromArray(next.position), mix);
    this.desiredTarget.fromArray(previous.target).lerp(this.delta.fromArray(next.target), mix);
    this.wantedFov = MathUtils.lerp(previous.fov, next.fov, mix);
  }

  private compose(time: number, frame: ChainFrame | undefined, dt: number) {
    const s = this.settings;
    this.wantedFov = s.fov;
    const track = s.trackId ? this.tracks.get(s.trackId) : undefined;
    const index = this.selected?.index ?? track?.[0] ?? 0;
    const piece = this.pieces[index];
    const h = this.activeHeight = piece?.style.height ?? 0.06;
    if (s.mode === "manual" || (!s.autoFrame && ["static", "orbit", "top", "macro"].includes(s.mode))) {
      this.manual(time);
    } else if (s.mode === "top") {
      const zoom = s.overheadZoom * (1 - Math.exp(-time * 0.09));
      this.overview(this.targetBounds, 0, true, zoom);
      if (s.overheadTracking && piece && zoom > 0) {
        this.delta.set(piece.x - this.targetBounds.x, 0, piece.z - this.targetBounds.z).multiplyScalar(zoom);
        this.desiredTarget.add(this.delta);
        this.desiredPosition.add(this.delta);
      }
    } else if (!piece || s.mode === "static" || s.mode === "orbit" || s.mode === "macro") {
      this.overview(this.targetBounds, s.mode === "orbit" ? time : 0, false);
      if (s.mode === "macro") this.desiredPosition.lerp(this.desiredTarget, 0.21);
    } else {
      const lane = this.tracks.get(piece.trackId) ?? [index];
      const ordinal = this.ordinals[index];
      const ahead = this.pieces[lane[Math.min(lane.length - 1, ordinal + s.lookAhead)]];
      const bend = Math.abs(angleDelta(piece.pathYaw, ahead.pathYaw));
      if (this.direction === undefined) this.direction = piece.pathYaw;
      else this.direction += MathUtils.clamp(angleDelta(this.direction, piece.pathYaw) * decay(4.5, dt), -dt * 3.2, dt * 3.2);
      const fx = Math.sin(this.direction), fz = Math.cos(this.direction);
      const ground = s.mode === "ground-follow";
      const front = s.mode === "front-follow";
      const macro = s.mode === "macro-follow";
      const side = s.lateral * h * (macro ? 0.48 : front ? 0.42 : 1);
      const rise = s.height * h * (ground ? 0.32 : macro ? 0.56 : 1);
      const distance = s.distance * h * (macro ? 0.46 : 1);
      const offset = front ? distance : -distance * (ground ? 0.39 : 0.53);
      this.desiredTarget.set(MathUtils.lerp(piece.x, ahead.x, front ? 0.16 : macro ? 0.2 : 0.42),
        piece.elevation + h * (ground ? 0.47 : 0.55), MathUtils.lerp(piece.z, ahead.z, front ? 0.16 : macro ? 0.2 : 0.42));
      this.desiredPosition.set(piece.x + fx * offset + fz * side, piece.elevation + rise, piece.z + fz * offset - fx * side);
      if (front) this.desiredPosition.y = Math.max(this.desiredPosition.y, piece.elevation + h * 1.35);
      if (s.autoFrame) {
        const halfAngle = Math.atan(Math.tan(MathUtils.degToRad(s.fov / 2)) * Math.min(this.aspect, 1));
        const actionRadius = Math.min(Math.hypot(ahead.x - piece.x, ahead.z - piece.z) * (macro ? 0.22 : 0.58), h * 5) + h * 0.55;
        const required = actionRadius / Math.sin(halfAngle) * (1 + Math.min(bend, 1.5) * 0.21);
        const current = this.desiredPosition.distanceTo(this.desiredTarget);
        if (required > current && current > 0.001) this.desiredPosition.sub(this.desiredTarget).multiplyScalar(required / current).add(this.desiredTarget);
      }
      if ((s.tracking === "wide" || s.tracking === "race") && (frame?.fronts.length ?? 0) > 1) {
        const participating = frame!.fronts.filter(front => s.tracking === "wide" || Math.abs(front.progression - piece.pathProgress) < 0.16);
        if (participating.length > 1) {
          const fronts = sceneBounds(participating.map(front => this.pieces[front.index]));
          this.desiredPosition.add(this.delta.set(fronts.x - piece.x, 0, fronts.z - piece.z));
          this.desiredTarget.add(this.delta);
          const minDistance = (fronts.radius * 1.15 + h) /
            Math.sin(Math.atan(Math.tan(MathUtils.degToRad(s.fov / 2)) * Math.min(this.aspect, 1)));
          const current = this.desiredPosition.distanceTo(this.desiredTarget);
          if (minDistance > current && current > 0.001) this.desiredPosition.sub(this.desiredTarget).multiplyScalar(minDistance / current).add(this.desiredTarget);
        }
      }
      if (s.ending === "overview" && frame?.still) {
        this.overviewMix = MathUtils.lerp(this.overviewMix, 1, decay(1.4, dt));
        this.delta.copy(this.desiredPosition);
        this.change.copy(this.desiredTarget);
        this.overview(this.bounds, 0, false);
        this.desiredPosition.lerp(this.delta, 1 - this.overviewMix);
        this.desiredTarget.lerp(this.change, 1 - this.overviewMix);
      }
    }
    this.avoid(this.desiredPosition);
  }

  private orient() {
    const vertical = Math.abs(this.position.x - this.target.x) + Math.abs(this.position.z - this.target.z) < 0.00001;
    this.matrix.lookAt(this.position, this.target, vertical ? overhead : up);
    this.desiredRotation.setFromRotationMatrix(this.matrix);
    if (this.settings.roll) this.desiredRotation.multiply(this.roll.setFromAxisAngle(forward, MathUtils.degToRad(this.settings.roll)));
  }

  sample(time: number, history: readonly ChainFrame[], camera: PerspectiveCamera) {
    const targetTick = Math.max(0, Math.floor(time * 60 + 1e-6));
    if (this.history !== history || targetTick < this.tick) {
      this.history = history;
      this.reset();
    }
    let frame = history[this.cursor - 1];
    while (this.tick < targetTick) {
      const now = ++this.tick * fixedStep;
      while (this.cursor < history.length && history[this.cursor].time <= now + 1e-7) frame = history[this.cursor++];
      this.choose(frame, now);
      if (frame?.still && this.settings.ending === "hold" && this.selected && this.settings.mode.endsWith("-follow")) {
        if (!this.settled) this.velocity.set(0, 0, 0);
        this.settled = true;
        continue;
      }
      this.settled = false;
      this.compose(now, frame, fixedStep);
      this.target.lerp(this.desiredTarget, decay(this.settings.positionDamping, fixedStep));
      this.delta.subVectors(this.desiredPosition, this.position).multiplyScalar(decay(this.settings.positionDamping, fixedStep) / fixedStep)
        .clampLength(0, Math.max(0.2, this.activeHeight * this.settings.movementSpeed));
      this.change.subVectors(this.delta, this.velocity).clampLength(0, Math.max(0.5, this.activeHeight * this.settings.acceleration) * fixedStep);
      this.velocity.add(this.change);
      this.position.addScaledVector(this.velocity, fixedStep);
      this.avoid(this.position);
      this.orient();
      this.rotation.slerp(this.desiredRotation, decay(this.settings.rotationDamping, fixedStep));
      this.focalLength = MathUtils.lerp(this.focalLength, this.wantedFov, decay(this.settings.rotationDamping, fixedStep));
    }
    camera.position.copy(this.position);
    camera.quaternion.copy(this.rotation);
    camera.fov = this.focalLength;
    camera.aspect = this.aspect;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}

const noEvents: readonly ChainFrame[] = [];

export class DirectedCamera {
  private readonly rigs = new Map<string, ProductionCamera>();
  private readonly blendCamera = new PerspectiveCamera();

  constructor(private readonly pieces: readonly Domino[], private readonly settings: CameraSettings, private readonly aspect: number) {}

  private rig(shot?: ScheduledShot) {
    const key = shot ? shot.id + ":" + shot.mode : "continuous";
    let rig = this.rigs.get(key);
    if (!rig) {
      const settings = { ...this.settings };
      if (shot) {
        settings.mode = shot.mode;
        if (shot.id === "establish" || shot.id === "final") settings.speed = 0.13;
        if (shot.id !== "follow" || settings.mode !== "manual") settings.autoFrame = settings.mode !== "manual";
        if (shot.id === "establish" || shot.id === "final" || shot.id === "reveal") settings.trackId = null;
      }
      this.rigs.set(key, rig = new ProductionCamera(this.pieces, settings, this.aspect));
    }
    return rig;
  }

  sample(time: number, history: readonly ChainFrame[], camera: PerspectiveCamera, plan?: ProductionPlan) {
    const shots = plan?.shots ?? [];
    let index = shots.length - 1;
    while (index >= 0 && time < shots[index].start) index--;
    const shot = shots[index];
    const rig = this.rig(shot);
    const establish = shot?.id === "establish" && time < 0;
    const freeze = plan && !shot && this.settings.ending === "hold" ? Math.min(time, plan.finish) : time;
    rig.sample(establish ? time - shot.start : freeze, establish ? noEvents : history, camera);
    camera.focus = rig.focusDistance;
    if (shot?.blend && time < shot.start + shot.blend) {
      const previous = this.rig(shots[index - 1]);
      previous.sample(time, history, this.blendCamera);
      const mix = MathUtils.smoothstep(time, shot.start, shot.start + shot.blend);
      camera.position.lerp(this.blendCamera.position, 1 - mix);
      camera.quaternion.slerp(this.blendCamera.quaternion, 1 - mix);
      camera.fov = MathUtils.lerp(this.blendCamera.fov, camera.fov, mix);
      camera.focus = MathUtils.lerp(previous.focusDistance, camera.focus, mix);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
    camera.userData.productionMode = shot?.mode ?? this.settings.mode;
    camera.userData.productionTime = time;
  }
}

export function cameraMarker(keyframe: CameraSettings["keyframes"][number]) {
  const marker = new PerspectiveCamera(keyframe.fov, 9 / 16, 0.008, 0.08);
  marker.position.fromArray(keyframe.position);
  marker.lookAt(new Vector3().fromArray(keyframe.target));
  marker.updateMatrixWorld();
  return marker;
}
