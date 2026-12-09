import type { ImpactEvent } from "../../physics/src/simulation";
import type { Project } from "../../shared-types/src/project";

export const sampleRate = 48000;
const tones = {
  plastic: { frequency: 1550, decay: 49, ring: 0.27, blend: 0.48 },
  wood: { frequency: 590, decay: 59, ring: 0.12, blend: 0.65 },
  ceramic: { frequency: 2240, decay: 33, ring: 0.38, blend: 0.33 },
  metal: { frequency: 2490, decay: 23, ring: 0.47, blend: 0.32 },
  glass: { frequency: 3120, decay: 28, ring: 0.55, blend: 0.25 },
};

export function impactSamples(event: ImpactEvent, rate = sampleRate) {
  const config = tones[event.material];
  const frequency = config.frequency * (0.88 + (event.seed % 71) / 240 + event.intensity * 0.12);
  const samples = new Float32Array(Math.ceil((6 / config.decay) * rate));
  let seed = event.seed || 1;
  for (let i = 0; i < samples.length; i++) {
    const time = i / rate;
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const noise = (seed >>> 0) / 0x80000000 - 1;
    const angle = Math.PI * 2 * frequency * time;
    const knock = noise * Math.exp(-time * 290) * config.blend + Math.sin(angle) * Math.exp(-time * config.decay);
    const overtones = Math.sin(angle * 2.49) * Math.exp(-time * config.decay * 1.3) * config.ring;
    samples[i] = (knock + overtones) * Math.min(1, time * 2400) * (1 - i / samples.length);
  }
  return samples;
}

export function impactGain(event: ImpactEvent, audio: Project["audio"]) {
  return audio.muted ? 0 : audio.master * audio.collision * event.intensity * 0.72;
}

export function stereoPan(event: ImpactEvent, audio: Project["audio"]) {
  const angle = ((audio.stereo ? event.pan : 0) + 1) * Math.PI / 4;
  return [Math.cos(angle), Math.sin(angle)];
}
