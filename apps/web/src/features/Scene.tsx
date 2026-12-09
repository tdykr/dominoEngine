import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Domino } from "../../../../packages/core/src/placement";
import { initialPose, type DominoSimulation } from "../../../../packages/physics/src/simulation";
import type { Project } from "../../../../packages/shared-types/src/project";

export type ViewMode = "perspective" | "ortho" | "top" | "front" | "side" | "shot";
export type SceneBounds = ReturnType<typeof sceneBounds>;

const studios = {
  dark: { wall: "#22262c", floor: "#252930", key: "#ffe4ca", fill: "#83a6e7", roughness: 0.55 },
  white: { wall: "#e3e7eb", floor: "#e7e6e2", key: "#fff4d9", fill: "#b8d3ff", roughness: 0.61 },
  wood: { wall: "#302620", floor: "#684029", key: "#ffe5c0", fill: "#dec6af", roughness: 0.52 },
  neon: { wall: "#171024", floor: "#24143d", key: "#f17dfd", fill: "#64cfff", roughness: 0.27 },
  black: { wall: "#111317", floor: "#161719", key: "#ededff", fill: "#a7b4e3", roughness: 0.25 },
  pastel: { wall: "#bcaee3", floor: "#e3bacd", key: "#fff1eb", fill: "#a9e0eb", roughness: 0.75 },
  industrial: { wall: "#485653", floor: "#5a615d", key: "#ececde", fill: "#9db2aa", roughness: 0.72 },
};

export function sceneBounds(dominoes: readonly Domino[]) {
  if (!dominoes.length) return { x: 0, y: 0, z: 0, radius: 0.55, span: 1 };
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity, top = 0;
  for (const domino of dominoes) {
    const padding = Math.max(0.025, domino.style.width / 2);
    minX = Math.min(minX, domino.x - padding);
    maxX = Math.max(maxX, domino.x + padding);
    minZ = Math.min(minZ, domino.z - padding);
    maxZ = Math.max(maxZ, domino.z + padding);
    top = Math.max(top, domino.elevation + domino.style.height);
  }
  const span = Math.max(0.24, maxX - minX, maxZ - minZ);
  return { x: (maxX + minX) / 2, y: top * 0.12, z: (maxZ + minZ) / 2, radius: Math.max(0.14, Math.hypot(maxX - minX, maxZ - minZ) / 2), span };
}

export function frameCamera(camera: THREE.Camera, settings: Project["camera"], bounds: SceneBounds, time: number, aspect: number, mode: ViewMode) {
  const { x, y, z, radius } = bounds;
  if (camera instanceof THREE.PerspectiveCamera) {
    camera.fov = settings.fov;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }
  const target = new THREE.Vector3(x, y, z);
  const vertical = THREE.MathUtils.degToRad(settings.fov * 0.5);
  const horizontal = Math.atan(Math.tan(vertical) * aspect);
  const distance = (radius * 1.17) / Math.sin(Math.min(horizontal, vertical));
  camera.up.set(0, 1, 0);
  if (camera instanceof THREE.OrthographicCamera) {
    const half = radius * 1.14 / Math.min(1, aspect);
    camera.left = -half * aspect; camera.right = half * aspect;
    camera.top = half; camera.bottom = -half;
    camera.updateProjectionMatrix();
  }
  if (mode === "shot" && !settings.autoFrame) {
    target.set(...settings.target);
    camera.position.set(...settings.position);
    if (settings.mode === "orbit") {
      camera.position.sub(target).applyAxisAngle(camera.up, settings.speed * time).add(target);
    }
  } else if (mode === "top" || (mode === "shot" && settings.mode === "top")) {
    camera.up.set(0, 0, -1);
    camera.position.set(x, y + distance, z);
  } else if (mode === "front") {
    camera.position.set(x, y, z + distance);
  } else if (mode === "side") {
    camera.position.set(x + distance, y, z);
  } else {
    const shot = mode === "shot";
    const macro = shot && settings.mode === "macro";
    const angle = 0.68 + (shot && settings.mode === "orbit" ? settings.speed * time : 0);
    const elevation = macro ? 0.29 : 0.66;
    const radius = distance * (macro ? 0.79 : 1);
    camera.position.set(x + Math.sin(angle) * radius * Math.cos(elevation), y + Math.sin(elevation) * radius,
      z + Math.cos(angle) * radius * Math.cos(elevation));
  }
  camera.lookAt(target);
}

function DominoMesh({ pieces, runtime, pose, onClick, shadows }: {
  pieces: { domino: Domino; index: number }[];
  runtime: RefObject<DominoSimulation | null>;
  pose?: RefObject<Float32Array | null>;
  onClick?: (index: number) => void;
  shadows: boolean;
}) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const style = pieces[0].domino.style;
  const geometry = useMemo(() => {
    const radius = Math.min(style.bevel, style.thickness * 0.48, style.width * 0.48, style.height * 0.48);
    return radius > 0.00005
      ? new RoundedBoxGeometry(style.width, style.height, style.thickness, 2, radius)
      : new THREE.BoxGeometry(style.width, style.height, style.thickness);
  }, [style.height, style.width, style.thickness, style.bevel]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const initial = useMemo(() => pieces.map(piece => initialPose(piece.domino)), [pieces]);
  const prior = useRef<{ data: Float32Array | null; time: number; initial: typeof initial }>(null);

  useFrame(() => {
    const instance = mesh.current;
    if (!instance) return;
    const data = pose?.current ?? runtime.current?.transforms ?? null;
    const time = runtime.current?.stats.time ?? 0;
    if (prior.current?.data === data && prior.current.time === time && prior.current.initial === initial) return;
    prior.current = { data, time, initial };
    pieces.forEach(({ index }, i) => {
      const offset = index * 7;
      if (data) {
        dummy.position.fromArray(data, offset);
        dummy.quaternion.fromArray(data, offset + 3);
      } else {
        const { position, rotation } = initial[i];
        dummy.position.set(position.x, position.y, position.z);
        dummy.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
      }
      dummy.updateMatrix();
      instance.setMatrixAt(i, dummy.matrix);
    });
    instance.instanceMatrix.needsUpdate = true;
    instance.computeBoundingSphere();
  }, -1);

  useEffect(() => {
    const instance = mesh.current;
    if (!instance) return;
    const color = new THREE.Color();
    pieces.forEach(({ domino }, i) => instance.setColorAt(i, color.set(domino.color)));
    if (instance.instanceColor) instance.instanceColor.needsUpdate = true;
  }, [pieces]);

  function click(event: ThreeEvent<MouseEvent>) {
    if (event.instanceId === undefined || !onClick || event.delta > 5) return;
    event.stopPropagation();
    onClick(pieces[event.instanceId].index);
  }

  return <instancedMesh ref={mesh} args={[geometry, undefined, pieces.length]} onClick={click} castShadow={shadows} receiveShadow={shadows} frustumCulled={false}>
    <meshStandardMaterial roughness={style.roughness} metalness={style.metalness} opacity={style.opacity} transparent={style.opacity < 1}
      emissive={style.material === "neon" ? "#58416f" : "#000000"} emissiveIntensity={0.27} />
  </instancedMesh>;
}

export function Scene({ project, dominoes, runtime, pose, mode = "perspective", onClick, offline = false }: {
  project: Project; dominoes: readonly Domino[]; runtime: RefObject<DominoSimulation | null>; pose?: RefObject<Float32Array | null>;
  mode?: ViewMode; onClick?: (index: number) => void; offline?: boolean;
}) {
  const bounds = useMemo(() => sceneBounds(dominoes), [dominoes]);
  const scene = useThree(state => state.scene);
  const camera = useThree(state => state.camera);
  const gl = useThree(state => state.gl);
  const aspect = useThree(state => state.size.width / Math.max(1, state.size.height));
  const studio = studios[project.look.environment];
  const shadowQuality = { low: 0, medium: 1024, high: 2048, cinematic: 4096 }[project.look.quality];
  const shadows = shadowQuality > 0;
  const shadowSpan = bounds.radius * 1.26 + 0.15;
  const keyPosition: [number, number, number] = [bounds.x - bounds.span * 0.48, bounds.span * 1.7, bounds.z + bounds.span * 0.62];
  const lightTarget = useMemo(() => new THREE.Object3D(), []);
  const groups = useMemo(() => {
    const buckets = new Map<string, { domino: Domino; index: number }[]>();
    dominoes.forEach((domino, index) => {
      const { width, height, thickness, bevel, roughness, opacity, metalness, material } = domino.style;
      const key = [width, height, thickness, bevel, roughness, opacity, metalness, material].join(":");
      const pieces = buckets.get(key) ?? [];
      pieces.push({ domino, index });
      buckets.set(key, pieces);
    });
    return [...buckets];
  }, [dominoes]);

  useEffect(() => {
    scene.background = new THREE.Color(studio.wall);
    scene.fog = new THREE.Fog(studio.wall, bounds.span * 6, bounds.span * 16);
    gl.toneMappingExposure = project.look.exposure;
    lightTarget.position.set(bounds.x, 0, bounds.z);
    lightTarget.updateMatrixWorld();
  }, [scene, studio, bounds, gl, project.look.exposure, lightTarget]);

  useEffect(() => {
    if (!offline) frameCamera(camera, project.camera, bounds, 0, aspect, mode);
  }, [offline, camera, project.camera, bounds, aspect, mode]);

  useFrame(() => {
    if (!offline && mode === "shot") frameCamera(camera, project.camera, bounds, runtime.current?.stats.time ?? 0, aspect, mode);
  }, -2);

  return <>
    <primitive object={lightTarget} />
    <ambientLight intensity={0.59} />
    <hemisphereLight args={[studio.fill, "#524039", 1.05]} />
    <directionalLight position={keyPosition} target={lightTarget} color={studio.key} intensity={2.6} castShadow={shadows}
      shadow-mapSize={[shadowQuality || 512, shadowQuality || 512]} shadow-camera-left={-shadowSpan} shadow-camera-right={shadowSpan}
      shadow-camera-top={shadowSpan} shadow-camera-bottom={-shadowSpan} shadow-camera-near={0.03} shadow-camera-far={bounds.span * 5}
      shadow-bias={-0.00018} shadow-normalBias={0.001} shadow-radius={2.5} />
    <directionalLight position={[bounds.x + bounds.span, bounds.span * 0.5, bounds.z - bounds.span]} intensity={1.03} color={studio.fill} />
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[bounds.x, -0.0001, bounds.z]} receiveShadow={shadows}>
      <planeGeometry args={[Math.max(40, bounds.span * 24), Math.max(40, bounds.span * 24)]} />
      <meshStandardMaterial color={studio.floor} roughness={studio.roughness} metalness={project.look.environment === "black" ? 0.36 : 0.06} />
    </mesh>
    {groups.map(([key, pieces]) => <DominoMesh key={key + ":" + pieces.length} pieces={pieces} runtime={runtime} pose={pose} onClick={onClick} shadows={shadows} />)}
    {!offline && mode !== "shot" && <OrbitControls key={mode} target={[bounds.x, bounds.y, bounds.z]} enableRotate={mode === "perspective" || mode === "ortho"}
      maxDistance={bounds.radius * 55} minDistance={0.03} enableDamping dampingFactor={0.14} makeDefault />}
  </>;
}
