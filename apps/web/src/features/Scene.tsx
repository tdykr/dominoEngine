import { Line, OrbitControls } from "@react-three/drei";
import { useFrame, useLoader, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import type { Domino } from "../../../../packages/core/src/placement";
import { initialPose, type DominoSimulation } from "../../../../packages/physics/src/simulation";
import type { Project } from "../../../../packages/shared-types/src/project";
import { cameraMarker, sceneBounds } from "./ProductionCamera";
import { backdrop, reflectionDome, studioDesign, surfaceTexture, toneMapping } from "./StudioEnvironment";

export type ViewMode = "perspective" | "ortho" | "top" | "front" | "side";
type SceneBounds = ReturnType<typeof sceneBounds>;

function frameEditor(camera: THREE.Camera, bounds: SceneBounds, aspect: number, mode: ViewMode) {
  const { x, y, z, radius } = bounds;
  if (camera instanceof THREE.PerspectiveCamera) {
    camera.fov = 43;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }
  const target = new THREE.Vector3(x, y, z);
  const vertical = THREE.MathUtils.degToRad(43 * 0.5);
  const horizontal = Math.atan(Math.tan(vertical) * aspect);
  const distance = (radius * 1.17) / Math.sin(Math.min(horizontal, vertical));
  camera.up.set(0, 1, 0);
  if (camera instanceof THREE.OrthographicCamera) {
    const half = radius * 1.14 / Math.min(1, aspect);
    camera.left = -half * aspect; camera.right = half * aspect;
    camera.top = half; camera.bottom = -half;
    camera.updateProjectionMatrix();
  }
  if (mode === "top") {
    camera.up.set(0, 0, -1);
    camera.position.set(x, y + distance, z);
  } else if (mode === "front") {
    camera.position.set(x, y, z + distance);
  } else if (mode === "side") {
    camera.position.set(x + distance, y, z);
  } else {
    camera.position.set(x + Math.sin(0.68) * distance * Math.cos(0.66), y + Math.sin(0.66) * distance,
      z + Math.cos(0.68) * distance * Math.cos(0.66));
  }
  camera.lookAt(target);
}

function DominoMesh({ pieces, runtime, pose, onClick, shadows, wood }: {
  pieces: { domino: Domino; index: number }[];
  runtime: RefObject<DominoSimulation | null>;
  pose?: RefObject<Float32Array | null>;
  onClick?: (index: number) => void;
  shadows: boolean;
  wood: THREE.Texture | null;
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
    if (!pose && prior.current?.data === data && prior.current.time === time && prior.current.initial === initial) return;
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
    if (onClick) instance.computeBoundingSphere();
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
    <meshPhysicalMaterial roughness={style.roughness} metalness={style.metalness} opacity={style.opacity} transparent={style.opacity < 1}
      map={style.texture === "oak" || (style.material === "wood" && style.texture !== "none") ? wood : null}
      clearcoat={style.clearcoat ?? (style.material === "glossy" || style.material === "ceramic" ? 0.65 : style.material === "plastic" ? 0.19 : 0)}
      clearcoatRoughness={Math.max(0.12, style.roughness * 0.65)}
      emissive={style.material === "neon" ? "#58416f" : "#000000"} emissiveIntensity={0.23} />
  </instancedMesh>;
}

export function Scene({ project, dominoes, runtime, pose, mode = "perspective", onClick, production = false }: {
  project: Project; dominoes: readonly Domino[]; runtime: RefObject<DominoSimulation | null>; pose?: RefObject<Float32Array | null>;
  mode?: ViewMode; onClick?: (index: number) => void; production?: boolean;
}) {
  const bounds = useMemo(() => sceneBounds(dominoes), [dominoes]);
  const scene = useThree(state => state.scene);
  const camera = useThree(state => state.camera);
  const gl = useThree(state => state.gl);
  const aspect = useThree(state => state.size.width / Math.max(1, state.size.height));
  const studio = studioDesign(project.look);
  const shadowQuality = studio.shadows ? { off: 0, soft: 1024, high: 2048, cinematic: 4096 }[studio.shadows] :
    { low: 512, medium: 1024, high: 2048, cinematic: 4096 }[project.look.quality];
  const shadows = shadowQuality > 0;
  const localShadows = production && project.camera.mode.endsWith("-follow") && bounds.radius > 1.5;
  const shadowSpan = localShadows ? Math.max(0.9, bounds.top * 12) : bounds.radius * 1.26 + 0.15;
  const lightReach = Math.max(0.4, localShadows ? shadowSpan * 1.5 : bounds.span * 1.15);
  const angle = THREE.MathUtils.degToRad(studio.lightAngle);
  const offsetX = Math.sin(angle) * lightReach, offsetZ = Math.cos(angle) * lightReach;
  const key = useRef<THREE.DirectionalLight>(null);
  const lightTarget = useMemo(() => new THREE.Object3D(), []);
  const lookDirection = useMemo(() => new THREE.Vector3(), []);
  const groundSize = Math.max(40, bounds.span * 24);
  const images = useLoader(THREE.TextureLoader, [studio.backgroundImage, studio.textureImage].filter((uri): uri is string => !!uri));
  const sourceBackground = studio.backgroundImage ? images[0] : null;
  const sourceFloor = studio.textureImage ? images[studio.backgroundImage ? 1 : 0] : null;
  const [hdr] = useLoader(HDRLoader, studio.hdri ? [studio.hdri] : []);
  const background = useMemo(() => {
    if (!sourceBackground) return studio.gradient ? backdrop(studio.background, studio.gradient) : new THREE.Color(studio.background);
    const image = sourceBackground.clone();
    image.colorSpace = THREE.SRGBColorSpace;
    image.needsUpdate = true;
    return image;
  }, [sourceBackground, studio.background, studio.gradient]);
  const environment = useMemo(reflectionDome, []);
  const floor = useMemo(() => {
    if (!sourceFloor) return surfaceTexture(studio.floorTexture, groundSize / (studio.floorTexture === "oak" ? 1.16 : 0.78));
    const image = sourceFloor.clone();
    image.colorSpace = THREE.SRGBColorSpace;
    image.wrapS = image.wrapT = THREE.RepeatWrapping;
    image.repeat.setScalar(groundSize / 0.75);
    image.anisotropy = 4;
    image.needsUpdate = true;
    return image;
  }, [groundSize, studio.floorTexture, sourceFloor]);
  const hasWood = dominoes.some(({ style }) => style.texture === "oak" || (style.material === "wood" && style.texture !== "none"));
  const wood = useMemo(() => hasWood ? surfaceTexture("oak", 0.45) : null, [hasWood]);
  const boundsKey = [bounds.x, bounds.y, bounds.z, bounds.radius, bounds.span, bounds.width, bounds.depth, bounds.top].join(":");
  const frameBounds = useMemo(() => {
    const [x, y, z, radius, span, width, depth, top] = boundsKey.split(":").map(Number);
    return { x, y, z, radius, span, width, depth, top };
  }, [boundsKey]);
  const editorTarget = useMemo(() => [frameBounds.x, frameBounds.y, frameBounds.z] as [number, number, number], [frameBounds]);
  const groups = useMemo(() => {
    const buckets = new Map<string, { domino: Domino; index: number }[]>();
    dominoes.forEach((domino, index) => {
      const { width, height, thickness, bevel, roughness, opacity, metalness, material, clearcoat, texture } = domino.style;
      const key = [width, height, thickness, bevel, roughness, opacity, metalness, material, clearcoat, texture].join(":");
      const pieces = buckets.get(key) ?? [];
      pieces.push({ domino, index });
      buckets.set(key, pieces);
    });
    return [...buckets];
  }, [dominoes]);

  useEffect(() => {
    scene.background = background;
    if (hdr) hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = hdr ?? environment;
    scene.environmentIntensity = studio.environmentLight;
    const fogDistance = Math.max(2, frameBounds.span) / Math.max(0.06, studio.fog);
    scene.fog = studio.fog ? new THREE.Fog(studio.background, fogDistance * 0.4, fogDistance * 1.6) : null;
    gl.toneMappingExposure = project.look.exposure;
    gl.toneMapping = toneMapping(studio.toneMapping);
    gl.outputColorSpace = THREE.SRGBColorSpace;
    lightTarget.position.set(frameBounds.x, 0, frameBounds.z);
    lightTarget.updateMatrixWorld();
  }, [scene, background, environment, hdr, studio.background, studio.environmentLight, studio.fog, studio.toneMapping, frameBounds, gl, project.look.exposure, lightTarget]);
  useEffect(() => () => { if (background instanceof THREE.Texture) background.dispose(); }, [background]);
  useEffect(() => () => environment.dispose(), [environment]);
  useEffect(() => () => floor?.dispose(), [floor]);
  useEffect(() => () => wood?.dispose(), [wood]);

  useEffect(() => {
    if (!production) frameEditor(camera, frameBounds, aspect, mode);
  }, [production, camera, frameBounds, aspect, mode]);

  useFrame(() => {
    if (!production || !key.current) return;
    const focus = camera.userData.productionMode as string | undefined;
    const close = focus?.endsWith("-follow") && bounds.radius > 1.5;
    const extent = close ? Math.max(0.9, bounds.top * 12) : bounds.radius * 1.26 + 0.15;
    const reach = Math.max(0.4, close ? extent * 1.5 : bounds.span * 1.15);
    let x = bounds.x, z = bounds.z;
    if (close) {
      camera.getWorldDirection(lookDirection);
      const distance = THREE.MathUtils.clamp(camera.position.y / Math.max(0.15, -lookDirection.y), 0.18, extent);
      x = camera.position.x + lookDirection.x * distance;
      z = camera.position.z + lookDirection.z * distance;
    }
    const shadowCamera = key.current.shadow.camera;
    if (shadowCamera.right !== extent) {
      shadowCamera.left = shadowCamera.bottom = -extent;
      shadowCamera.right = shadowCamera.top = extent;
      shadowCamera.far = reach * 5;
      shadowCamera.updateProjectionMatrix();
    }
    lightTarget.position.set(x, 0, z);
    lightTarget.updateMatrixWorld();
    key.current.position.set(x + Math.sin(angle) * reach, reach * 1.35, z + Math.cos(angle) * reach);
  }, -0.5);

  const keyframes = project.camera.mode === "manual" && !production
    ? [...project.camera.keyframes].sort((a, b) => a.time - b.time) : [];

  return <>
    <primitive object={lightTarget} />
    <ambientLight intensity={studio.ambient} />
    <hemisphereLight args={[studio.fillColor, "#978C83", studio.environmentLight * 1.15]} />
    <directionalLight key={shadowQuality} ref={key} position={[frameBounds.x + offsetX, lightReach * 1.35, frameBounds.z + offsetZ]}
      target={lightTarget} color={studio.keyColor} intensity={studio.key} castShadow={shadows}
      shadow-mapSize={[shadowQuality || 512, shadowQuality || 512]} shadow-camera-left={-shadowSpan} shadow-camera-right={shadowSpan}
      shadow-camera-top={shadowSpan} shadow-camera-bottom={-shadowSpan} shadow-camera-near={0.03} shadow-camera-far={lightReach * 5}
      shadow-bias={-0.0001} shadow-normalBias={0.00065} shadow-radius={3} />
    <directionalLight position={[frameBounds.x + lightReach, lightReach * 0.5, frameBounds.z - lightReach]} intensity={studio.fill} color={studio.fillColor} />
    <directionalLight position={[frameBounds.x + lightReach * 0.25, lightReach * 0.8, frameBounds.z + lightReach]} intensity={studio.rim} color={studio.rimColor} />
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[frameBounds.x, -0.0001, frameBounds.z]} receiveShadow={shadows}>
      <planeGeometry args={[groundSize, groundSize]} />
      <meshStandardMaterial color={studio.floor} map={floor} bumpMap={floor} bumpScale={0.0005}
        envMapIntensity={studio.reflection * 2} roughness={studio.roughness} metalness={studio.reflection * 0.3} />
    </mesh>
    {groups.map(([key, pieces]) => <DominoMesh key={key + ":" + pieces.length} pieces={pieces} runtime={runtime} pose={pose} onClick={onClick} shadows={shadows} wood={wood} />)}
    {keyframes.length > 1 && <Line points={keyframes.map(frame => frame.position)} color="#ff9c36" lineWidth={2} />}
    {keyframes.map((frame, index) => <cameraHelper key={index} args={[cameraMarker(frame)]} />)}
    {!production && <OrbitControls key={mode + boundsKey} target={editorTarget} enableRotate={mode === "perspective" || mode === "ortho"}
      maxDistance={frameBounds.radius * 55} minDistance={0.03} enableDamping dampingFactor={0.14} makeDefault />}
  </>;
}
