import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, type RefObject } from "react";
import * as THREE from "three";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { DominoSimulation } from "../../../../packages/physics/src/simulation";
import { videoSize, type Project } from "../../../../packages/shared-types/src/project";
import { studioDesign } from "./StudioEnvironment";

function textOverlay(aspect: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = Math.round(canvas.width / aspect);
  const context = canvas.getContext("2d");
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const geometry = new THREE.PlaneGeometry(2, 2);
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  const layer = new THREE.Scene();
  layer.add(new THREE.Mesh(geometry, material));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  camera.position.z = 1;
  let previous = "";
  return {
    scene: layer, camera,
    draw(top: string, bottom: string) {
      if (!context || previous === top + "\n" + bottom) return;
      previous = top + "\n" + bottom;
      const { width, height } = canvas;
      const short = Math.min(width, height);
      context.clearRect(0, 0, width, height);
      context.textAlign = "center";
      context.textBaseline = "middle";
      function badge(label: string, y: number, size: number) {
        if (!context || !label) return;
        context.font = "700 " + size + "px system-ui, sans-serif";
        const max = width * 0.68;
        const lines: string[] = [];
        let line = "";
        for (const word of label.split(/\s+/)) {
          if (line && context.measureText(line + " " + word).width > max) {
            lines.push(line);
            line = word;
          } else line += (line ? " " : "") + word;
        }
        if (line) lines.push(line);
        const lineHeight = size * 1.22;
        const w = Math.min(max, Math.max(...lines.map(text => context.measureText(text).width)));
        const h = lineHeight * lines.length + size * 0.62;
        const x = width * 0.47;
        context.fillStyle = "rgba(19, 22, 27, .82)";
        context.beginPath();
        context.roundRect(x - w / 2 - 17, y - h / 2, w + 34, h, 13);
        context.fill();
        context.fillStyle = "#FFFFFF";
        lines.forEach((text, index) => context.fillText(text, x, y + (index - (lines.length - 1) / 2) * lineHeight, max));
      }
      badge(top, height * 0.18, Math.round(short * 0.047));
      badge(bottom, height * 0.71, Math.round(short * 0.031));
      texture.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); texture.dispose(); },
  };
}

export function ProductionEffects({
  project, runtime, finish,
}: {
  project: Project; runtime: RefObject<DominoSimulation | null>; finish?: RefObject<number>;
}) {
  const { gl, scene, camera, size, invalidate } = useThree();
  const canvasSize = videoSize(project.export);
  const ratio = canvasSize.width / canvasSize.height;
  const quality = project.look.quality;
  const dof = quality !== "low" ? project.camera.depthOfField : 0;
  const bloom = quality !== "low" ? studioDesign(project.look).bloom ?? 0 : 0;
  const ao = quality !== "low" && !!project.look.studio.ambientOcclusion;
  const content = project.content;
  const hasText = !content.asmr && Boolean(content.hook || content.count || content.progress || content.result);
  const overlay = useMemo(() => hasText ? textOverlay(ratio) : null, [hasText, ratio]);
  const pipeline = useMemo(() => {
    if (!dof && !bloom && !ao) return null;
    const composer = new EffectComposer(gl);
    const render = new RenderPass(scene, camera);
    const focus = dof ? new BokehPass(scene, camera, { focus: 0.3, aperture: 0.035 * dof, maxblur: 0.0065 * dof }) : null;
    const ambient = ao ? new GTAOPass(scene, camera, 1, 1) : null;
    const glow = bloom ? new UnrealBloomPass(new THREE.Vector2(1, 1), bloom * 0.34, 0.5, 0.88) : null;
    const output = new OutputPass();
    composer.renderTarget1.samples = composer.renderTarget2.samples = 4;
    composer.addPass(render);
    if (ambient) {
      ambient.blendIntensity = 0.28;
      ambient.updateGtaoMaterial({ radius: 0.075, samples: 8, thickness: 0.025, distanceFallOff: 0.72 });
      composer.addPass(ambient);
    }
    if (focus) composer.addPass(focus);
    if (glow) composer.addPass(glow);
    composer.addPass(output);
    return { composer, focus, dispose() {
      for (const pass of composer.passes) pass.dispose();
      composer.dispose();
    } };
  }, [gl, scene, camera, dof, bloom, ao]);
  useEffect(() => () => overlay?.dispose(), [overlay]);
  useEffect(() => () => pipeline?.dispose(), [pipeline]);
  useEffect(() => {
    pipeline?.composer.setSize(Math.max(1, size.width), Math.max(1, size.height));
    invalidate();
  }, [pipeline, size.width, size.height, invalidate, overlay, content]);
  useFrame(() => {
    if (pipeline) {
      if (pipeline.focus && camera instanceof THREE.PerspectiveCamera) {
        const uniforms = pipeline.focus.uniforms as Record<string, { value: number }>;
        uniforms.focus.value = camera.focus;
      }
      pipeline.composer.render();
    } else gl.render(scene, camera);
    if (!overlay) return;
    const stats = runtime.current?.stats;
    const total = stats?.total ?? 0, fallen = stats?.fallen ?? 0;
    const time = Number(camera.userData.productionTime ?? 0);
    const ended = !!stats?.still || (finish?.current !== undefined && time >= finish.current - 1e-6);
    const top = ended && content.result ? `${fallen} of ${total} toppled` : time < 0.9 ? content.hook : "";
    const indicators = [content.count && total ? `${total} dominoes` : "",
      content.progress && total && !ended ? `${Math.round(100 * fallen / total)}% toppled` : ""].filter(Boolean);
    overlay.draw(top, indicators.join("  ·  "));
    const autoClear = gl.autoClear;
    gl.autoClear = false;
    gl.render(overlay.scene, overlay.camera);
    gl.autoClear = autoClear;
  }, 1);
  return null;
}
