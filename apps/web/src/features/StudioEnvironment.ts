import * as THREE from "three";
import type { Project, Studio } from "../../../../packages/shared-types/src/project";

type OptionalDesign = "gradient" | "shadows" | "bloom" | "ambientOcclusion" | "backgroundImage" | "textureImage" | "hdri";
type SetDesign = Required<Omit<Studio, OptionalDesign>> & Pick<Studio, OptionalDesign>;

const white: SetDesign = {
  background: "#F4F5F7", floor: "#E7E9ED", floorTexture: "none", roughness: 0.78, reflection: 0.18,
  ambient: 0.42, environmentLight: 0.35, key: 2.38, fill: 0.62, rim: 0.82,
  keyColor: "#FFF7EC", fillColor: "#DDEAFF", rimColor: "#FFFFFF", lightAngle: -39, fog: 0.1, toneMapping: "neutral",
};

const designs: Record<Project["look"]["environment"], SetDesign> = {
  white,
  wood: { ...white, background: "#EAE1D4", gradient: "#F8F1E8", floor: "#F6E3C7", floorTexture: "oak",
    roughness: 0.63, keyColor: "#FFF1D8", fillColor: "#E8DBCC", rimColor: "#FFF2DC", key: 2.15 },
  pastel: { ...white, background: "#DCD6F4", gradient: "#FAE8ED", floor: "#EAD6E6",
    keyColor: "#FFF0F4", fillColor: "#D7F8F0", rimColor: "#DAE7FF", roughness: 0.84, key: 2.05 },
  neon: { ...white, background: "#13192E", gradient: "#1C1335", floor: "#252846", roughness: 0.27, reflection: 0.48,
    ambient: 0.32, environmentLight: 0.48, key: 1.65, keyColor: "#E4CCFD", rim: 2.7, rimColor: "#AC69FF", fillColor: "#67DFFF", fill: 1.25, toneMapping: "aces", bloom: 0.2 },
  industrial: { ...white, background: "#A5AEB0", gradient: "#DDE2E0", floor: "#BDC1BA", floorTexture: "concrete",
    keyColor: "#F4FCFF", fillColor: "#CBDEDF", rimColor: "#F9F4DF", roughness: 0.85, key: 2.8 },
  garden: { ...white, background: "#9CCDEA", gradient: "#DFEEF0", floor: "#ABB191", floorTexture: "concrete",
    key: 3.25, ambient: 0.45, keyColor: "#FFF4D9", fillColor: "#D9F2FF", lightAngle: -58, fog: 0.28 },
  dark: { ...white, background: "#22262C", floor: "#252930", keyColor: "#FFE4CA", fillColor: "#83A6E7", roughness: 0.55, toneMapping: "aces" },
  black: { ...white, background: "#111317", floor: "#161719", keyColor: "#EDEDFF", fillColor: "#A7B4E3", roughness: 0.22, reflection: 0.5, toneMapping: "aces" },
  custom: white,
};

export const environmentOptions = [
  ["white", "Clean White Studio"], ["wood", "Natural Wooden ASMR"], ["pastel", "Pastel Satisfying"],
  ["neon", "Neon Cinematic"], ["industrial", "Industrial Physics Lab"], ["garden", "Outdoor Garden"],
  ["custom", "Custom Environment"], ["dark", "Classic Dark"], ["black", "Black Floor"],
] as const;

export function studioDesign(look: Project["look"]) {
  return { ...designs[look.environment], ...look.studio };
}

export function pixelPipeline(quality: Project["look"]["quality"], preserveDrawingBuffer = false) {
  return { antialias: quality !== "low", preserveDrawingBuffer, alpha: false };
}

export function toneMapping(tone: SetDesign["toneMapping"]) {
  return { neutral: THREE.NeutralToneMapping, aces: THREE.ACESFilmicToneMapping, linear: THREE.LinearToneMapping }[tone];
}

function texture(width: number, height: number, color: (x: number, y: number) => readonly number[]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rgb = color(x / width, y / height);
      const index = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) data[index + channel] = Math.round(THREE.MathUtils.clamp(rgb[channel], 0, 255));
      data[index + 3] = 255;
    }
  }
  const image = new THREE.DataTexture(data, width, height);
  image.colorSpace = THREE.SRGBColorSpace;
  image.magFilter = THREE.LinearFilter;
  image.needsUpdate = true;
  return image;
}

export function backdrop(top: string, bottom: string) {
  const first = new THREE.Color(top).convertLinearToSRGB();
  const last = new THREE.Color(bottom).convertLinearToSRGB();
  const color = new THREE.Color();
  return texture(1, 256, (_, y) => color.copy(last).lerp(first, y).toArray().map(value => value * 255));
}

export function reflectionDome() {
  const map = texture(128, 64, (x, y) => {
    const softbox = (center: number, elevation: number, width: number) =>
      Math.exp(-(((x - center) / width) ** 6 + ((y - elevation) / 0.095) ** 6));
    const value = 42 + y * 45 + softbox(0.24, 0.72, 0.119) * 156 + softbox(0.68, 0.62, 0.08) * 104;
    return [value, value * 0.98, value * 0.95];
  });
  map.mapping = THREE.EquirectangularReflectionMapping;
  return map;
}

export function surfaceTexture(kind: NonNullable<Studio["floorTexture"]>, repeat = 1) {
  if (kind === "none") return null;
  const map = texture(256, 256, (x, y) => {
    const wave = (n: number) => Math.sin(n * Math.PI * 2);
    const grain = wave(x * 49 + 0.42 * wave(y * 2) + 0.07 * wave(y * 5 + x * 3));
    const fleck = wave(x * 127 + y * 91) * wave(x * 79 - y * 117);
    if (kind === "oak") {
      const grainField = wave(x * 23 + 0.48 * wave(y * 2)) * 13 + grain * 10 + fleck * 2;
      const seam = (x * 7) % 1 < 0.025 ? 24 : 0;
      const plank = wave(Math.floor(x * 7) / 7) * 8;
      return [240 + grainField + plank - seam, 211 + grainField + plank - seam, 170 + grainField + plank - seam];
    }
    const noise = grain * 3 + fleck * 14 + wave(x * 8 + y * 13) * 6 + wave(x * 3 - y * 4) * 7;
    return kind === "grass" ? [148 + noise, 172 + noise, 115 + noise] : [222 + noise, 222 + noise, 219 + noise];
  });
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.repeat.setScalar(repeat);
  return map;
}
