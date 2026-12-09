import { writeFile } from "node:fs/promises";
import { impactGain, impactSamples, sampleRate, stereoPan } from "../../../packages/core/src/sound";
import type { ImpactEvent } from "../../../packages/physics/src/simulation";
import type { Project } from "../../../packages/shared-types/src/project";

export async function writeCollisionWave(path: string, events: readonly ImpactEvent[], audio: Project["audio"], start: number, end: number, duration: number) {
  const frames = Math.ceil(sampleRate * duration);
  const mix = new Float32Array(frames * 2);
  const activeVoices: number[] = [];
  for (const event of events) {
    if (event.time < start - 0.3 || event.time > end || audio.muted) continue;
    for (let i = activeVoices.length - 1; i >= 0; i--) {
      if (activeVoices[i] <= event.time) activeVoices.splice(i, 1);
    }
    if (activeVoices.length >= audio.voices) continue;
    const samples = impactSamples(event);
    const gain = impactGain(event, audio);
    const [left, right] = stereoPan(event, audio);
    const offset = Math.round((event.time - start) * sampleRate);
    for (let i = Math.max(0, -offset); i < samples.length && i + offset < frames; i++) {
      const index = 2 * (i + offset);
      const sample = samples[i] * gain;
      mix[index] += sample * left;
      mix[index + 1] += sample * right;
    }
    activeVoices.push(event.time + samples.length / sampleRate);
  }
  const header = Buffer.alloc(44);
  const bytes = frames * 4;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + bytes, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(bytes, 40);
  const pcm = new Int16Array(mix.length);
  for (let i = 0; i < mix.length; i++) {
    const value = mix[i];
    pcm[i] = Math.round(value / (1 + Math.abs(value)) * 32767);
  }
  await writeFile(path, Buffer.concat([header, Buffer.from(pcm.buffer)]));
}
