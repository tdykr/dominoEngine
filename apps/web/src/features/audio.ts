import { impactGain, impactSamples } from "../../../../packages/core/src/sound";
import type { ImpactEvent } from "../../../../packages/physics/src/simulation";
import type { Project } from "../../../../packages/shared-types/src/project";
import { MathUtils, Vector3, type Camera } from "three";

export class CameraMicrophone {
  private readonly right = new Vector3();
  private readonly offset = new Vector3();

  impact(event: ImpactEvent, camera: Camera, height: number) {
    if (!event.position) return event;
    this.offset.fromArray(event.position).sub(camera.position);
    this.right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const distance = this.offset.length();
    const pan = MathUtils.clamp(this.offset.dot(this.right) / Math.max(0.16, distance) * 1.25, -0.92, 0.92);
    const attenuation = Math.max(0.18, 1 / (1 + (distance / Math.max(0.9, height * 16)) ** 2));
    return { ...event, pan, intensity: event.intensity * attenuation };
  }
}

export class ImpactAudio {
  private context: AudioContext | undefined;
  private limiter: DynamicsCompressorNode | undefined;
  private sources = new Set<AudioBufferSourceNode>();

  enable() {
    this.context ??= new AudioContext();
    if (!this.limiter) {
      this.limiter = this.context.createDynamicsCompressor();
      this.limiter.threshold.value = -12;
      this.limiter.knee.value = 8;
      this.limiter.ratio.value = 5;
      this.limiter.attack.value = 0.004;
      this.limiter.release.value = 0.12;
      this.limiter.connect(this.context.destination);
    }
    if (this.context.state === "suspended") void this.context.resume().catch(() => undefined);
  }

  play(event: ImpactEvent, audio: Project["audio"]) {
    const context = this.context;
    if (!context || context.state !== "running" || this.sources.size >= audio.voices) return;
    const volume = impactGain(event, audio);
    if (volume <= 0) return;
    const samples = impactSamples(event, context.sampleRate);
    const buffer = context.createBuffer(1, samples.length, context.sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    const gain = context.createGain();
    const pan = context.createStereoPanner();
    source.buffer = buffer;
    gain.gain.value = volume * 0.65;
    pan.pan.value = audio.stereo ? event.pan : 0;
    source.connect(gain).connect(pan).connect(this.limiter ?? context.destination);
    this.sources.add(source);
    source.onended = () => { this.sources.delete(source); source.disconnect(); gain.disconnect(); pan.disconnect(); };
    source.start();
  }

  stop() {
    for (const source of this.sources) source.stop();
    this.sources.clear();
  }
}
