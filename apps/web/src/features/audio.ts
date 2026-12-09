import { impactGain, impactSamples } from "../../../../packages/core/src/sound";
import type { ImpactEvent } from "../../../../packages/physics/src/simulation";
import type { Project } from "../../../../packages/shared-types/src/project";

export class ImpactAudio {
  private context: AudioContext | undefined;
  private sources = new Set<AudioBufferSourceNode>();

  enable() {
    this.context ??= new AudioContext();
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
    source.connect(gain).connect(pan).connect(context.destination);
    this.sources.add(source);
    source.onended = () => { this.sources.delete(source); source.disconnect(); gain.disconnect(); pan.disconnect(); };
    source.start();
  }

  stop() {
    for (const source of this.sources) source.stop();
    this.sources.clear();
  }
}
