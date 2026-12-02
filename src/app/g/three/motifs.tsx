"use client";
import { PerspectiveCamera, RoundedBox, View } from "@react-three/drei";
import { addAfterEffect, useFrame, useThree } from "@react-three/fiber";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import a from "../../../../themes/a_dreamy/scene.json";
import b from "../../../../themes/b_cosmic/scene.json";
import c from "../../../../themes/c_cozy/scene.json";
import d from "../../../../themes/d_elegant/scene.json";
import { paint, sceneColors } from "./scene";
import { useAwake } from "./stage";

// The basic set's live motifs (3D approach §4.2, §4.4, T4.3), procedural (no textures, no models): A a glass heart with
// soft orbs, B two planets on a dashed orbit with stars, C stacked toy blocks with a heart and flat circles, D a wire
// sphere with one accent dot; the header band shows the same family small (A two orbs, B a planet arc, C a block row,
// D a wire ring). Colours are the theme's tokens read on the box when the motif mounts and when the theme changes (a
// new key remounts it), so a preview container colours its own scene. Motion follows the scene contract (§4.4).
const SCENES = { a_dreamy: a, b_cosmic: b, c_cozy: c, d_elegant: d } as Record<string, typeof a>;
type Paint = { color: string; opacity: number };
type Kind = "hero" | "band";
type Props = { p: Paint[]; kind: Kind; speed: number; count: number };

export default function LiveMotif({ theme, kind, box }: { theme: string; kind: Kind; box: RefObject<HTMLDivElement | null> }) {
  const scene = SCENES[theme] ?? a;
  const [colors, setColors] = useState<{ p: Paint[]; fog: Paint } | null>(null);
  useLayoutEffect(() => {
    if (!box.current) return;
    const raw = sceneColors(box.current, scene);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the tokens can only be read from the committed DOM
    setColors({ p: raw.palette.map(paint), fog: paint(raw.fog) });
  }, [box, scene]);
  const Motif = { glass_heart: Heart, twin_planets: Planets, toy_blocks: Blocks, wire_sphere: Sphere }[scene.motif] ?? Heart;
  return (
    <View data-view="" style={{ position: "absolute", inset: 0 }}>
      <PerspectiveCamera makeDefault position={[0, 0, 4.6]} fov={35} />
      {colors && (
        <>
          <fogExp2 attach="fog" args={[colors.fog.color, scene.fog.density]} />
          <ambientLight intensity={scene.ambient} />
          <directionalLight position={[3, 4, 5]} intensity={1.4} />
          <Drawn box={box} />
          <Fit kind={kind}>
            <Motif p={colors.p} kind={kind} speed={scene.idle.speed} count={kind === "hero" ? scene.particles.count : Math.round(scene.particles.count / 3)} />
          </Fit>
        </>
      )}
    </View>
  );
}

// Marks the box once a frame has drawn this motif, so the 2D art stays until then (first load, a theme switch).
export function Drawn({ box }: { box: RefObject<HTMLDivElement | null> }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const off = addAfterEffect(() => {
      el.dataset.drawn = "";
      off();
    });
    invalidate();
    return () => {
      off();
      delete el.dataset.drawn;
    };
  }, [box, invalidate]);
  return null;
}

// The band is wide and short: its arrangement (about 5.6 units across) is scaled down to fit narrow columns (laptop
// header, 280 px). From the View's own size, which drei injects; its `viewport` is not measured with the View's camera.
const BAND_ASPECT = 5.6 / (2 * 4.6 * Math.tan((35 / 2) * (Math.PI / 180))); // the band's width over the visible height
function Fit({ kind, children }: { kind: Kind; children: ReactNode }) {
  const aspect = useThree((state) => state.size.width / state.size.height);
  return <group scale={kind === "band" ? Math.min(1, aspect / BAND_ASPECT) : 1}>{children}</group>;
}

// The idle motion (§4.4): own time from `delta` while awake; after rest it eases to a stop, then asks for no frames.
function useIdle(speed: number, apply: (t: number) => void) {
  const awake = useAwake();
  const time = useRef(0);
  const ease = useRef(1);
  useFrame((state, delta) => {
    ease.current += ((awake.current ? 1 : 0) - ease.current) * Math.min(1, delta * 3);
    if (!awake.current && ease.current < 0.01) {
      ease.current = 0;
      return;
    }
    time.current += delta * speed * ease.current;
    apply(time.current);
    state.invalidate();
  });
}

const color = (x: Paint) => new THREE.Color(x.color);
// A seeded random sequence, so a scene looks the same on every visit and in every test.
function seeded(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

const OUT = "\n#include <colorspace_fragment>\n"; // a preprocessor line: on its own line
const GLASS_V = `varying vec3 vNormal; varying vec3 vView;
void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vNormal = normalize(normalMatrix * normal); vView = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`;
const GLASS_F = `uniform vec3 uColor; uniform vec3 uRim; uniform float uOpacity; varying vec3 vNormal; varying vec3 vView;
void main() { float f = pow(1.0 - max(dot(normalize(vNormal), normalize(vView)), 0.0), 2.0); gl_FragColor = vec4(mix(uColor * 0.7, uRim, f), (0.55 + 0.45 * f) * uOpacity); ${OUT} }`;
const GLOW_V = `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const GLOW_F = `uniform vec3 uColor; uniform float uOpacity; varying vec2 vUv;
void main() { float a = smoothstep(0.5, 0.0, length(vUv - 0.5)); gl_FragColor = vec4(uColor, a * a * uOpacity); ${OUT} }`;
const DOT_V = `attribute vec3 aColor; uniform float uSize; uniform float uDpr; varying vec3 vColor;
void main() { vColor = aColor; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = uSize * uDpr * 4.6 / -mv.z; gl_Position = projectionMatrix * mv; }`;
const DOT_F = `uniform float uOpacity; uniform float uHard; varying vec3 vColor;
void main() { float d = length(gl_PointCoord - 0.5); float a = mix(smoothstep(0.5, 0.05, d), step(d, 0.5), uHard); if (a < 0.01) discard; gl_FragColor = vec4(vColor, a * uOpacity); ${OUT} }`;

// A glassy body: a rim-lit (fresnel) shader instead of real transmission (§4.4).
function Glass({ base, rim, children }: { base: Paint; rim: Paint; children: ReactNode }) {
  const uniforms = useMemo(() => ({ uColor: { value: color(base) }, uRim: { value: color(rim) }, uOpacity: { value: base.opacity } }), [base, rim]);
  return (
    <mesh>
      {children}
      <shaderMaterial transparent depthWrite={false} uniforms={uniforms} vertexShader={GLASS_V} fragmentShader={GLASS_F} />
    </mesh>
  );
}
// A soft additive glow behind a body.
function Glow({ tint, size, z = -0.6 }: { tint: Paint; size: number; z?: number }) {
  const uniforms = useMemo(() => ({ uColor: { value: color(tint) }, uOpacity: { value: 0.55 * tint.opacity } }), [tint]);
  return (
    <mesh position={[0, 0, z]}>
      <planeGeometry args={[size, size]} />
      <shaderMaterial transparent depthWrite={false} blending={THREE.AdditiveBlending} uniforms={uniforms} vertexShader={GLOW_V} fragmentShader={GLOW_F} />
    </mesh>
  );
}
// Orbs, stars or flat circles as one draw call of round points.
function Dots({ kinds, count, tints, spread, size }: { kinds: "orbs" | "stars" | "circles"; count: number; tints: Paint[]; spread: [number, number]; size: number }) {
  const dpr = useThree((state) => state.viewport.dpr);
  const { position, aColor } = useMemo(() => {
    const random = seeded(7);
    const position = new Float32Array(count * 3);
    const aColor = new Float32Array(count * 3);
    for (let n = 0; n < count; n++) {
      position.set([(random() * 2 - 1) * spread[0], (random() * 2 - 1) * spread[1], -0.4 - random() * 1.6], n * 3);
      color(tints[n % tints.length]).toArray(aColor, n * 3);
    }
    return { position, aColor };
  }, [count, tints, spread]);
  const uniforms = useMemo(
    () => ({ uSize: { value: size }, uDpr: { value: dpr }, uOpacity: { value: kinds === "circles" ? 0.75 : 0.8 }, uHard: { value: kinds === "orbs" ? 0 : 1 } }),
    [size, dpr, kinds],
  );
  if (count === 0) return null;
  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[position, 3]} />
        <bufferAttribute attach="attributes-aColor" args={[aColor, 3]} />
      </bufferGeometry>
      <shaderMaterial transparent depthWrite={false} blending={kinds === "circles" ? THREE.NormalBlending : THREE.AdditiveBlending} uniforms={uniforms} vertexShader={DOT_V} fragmentShader={DOT_F} />
    </points>
  );
}
// Line segments from a closed or open path, dashed when asked (a dashed material needs each vertex's distance along it).
function Path({ points, closed, tint, dashed }: { points: THREE.Vector3[]; closed?: boolean; tint: Paint; dashed?: boolean }) {
  const { position, distance } = useMemo(() => {
    const ends = closed ? [...points, points[0]] : points;
    const position = new Float32Array((ends.length - 1) * 6);
    const distance = new Float32Array((ends.length - 1) * 2);
    let along = 0;
    for (let n = 0; n < ends.length - 1; n++) {
      position.set([...ends[n].toArray(), ...ends[n + 1].toArray()], n * 6);
      distance[n * 2] = along;
      along += ends[n].distanceTo(ends[n + 1]);
      distance[n * 2 + 1] = along;
    }
    return { position, distance };
  }, [points, closed]);
  return (
    <lineSegments>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[position, 3]} />
        <bufferAttribute attach="attributes-lineDistance" args={[distance, 1]} />
      </bufferGeometry>
      {dashed ? (
        <lineDashedMaterial color={tint.color} transparent opacity={tint.opacity} dashSize={0.09} gapSize={0.07} />
      ) : (
        <lineBasicMaterial color={tint.color} transparent opacity={0.85 * tint.opacity} />
      )}
    </lineSegments>
  );
}
const ring = (rx: number, ry: number, steps = 64, from = 0, to = Math.PI * 2) =>
  Array.from({ length: steps + 1 }, (_, n) => {
    const angle = from + ((to - from) * n) / steps;
    return new THREE.Vector3(Math.cos(angle) * rx, 0, Math.sin(angle) * ry);
  });

function heartShape() {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.75);
  shape.bezierCurveTo(-0.6, -0.25, -1, 0.15, -1, 0.5);
  shape.bezierCurveTo(-1, 0.85, -0.7, 1.05, -0.45, 1.05);
  shape.bezierCurveTo(-0.2, 1.05, -0.05, 0.9, 0, 0.75);
  shape.bezierCurveTo(0.05, 0.9, 0.2, 1.05, 0.45, 1.05);
  shape.bezierCurveTo(0.7, 1.05, 1, 0.85, 1, 0.5);
  shape.bezierCurveTo(1, 0.15, 0.6, -0.25, 0, -0.75);
  return shape;
}
const HEART = heartShape();
const HEART_DEPTH = { depth: 0.3, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 4, curveSegments: 24 };

// A: the glowing glass heart floats (§4.4 "float"); the band's two orbs drift.
function Heart({ p, kind, speed, count }: Props) {
  const group = useRef<THREE.Group>(null);
  const orbs = useRef<THREE.Group[]>([]);
  useIdle(speed, (t) => {
    if (group.current) {
      group.current.position.y = Math.sin(t * 1.2) * 0.12;
      group.current.rotation.y = Math.sin(t * 0.6) * 0.35;
    }
    orbs.current.forEach((orb, n) => orb && (orb.position.y = Math.sin(t * 0.9 + n * 2) * 0.12));
  });
  const tints = useMemo(() => [p[0], p[1]], [p]);
  if (kind === "band")
    return (
      <>
        {[[-0.9, 0.42, p[0]], [0.9, 0.3, p[1]]].map(([x, r, tint], n) => (
          <group key={n} position={[x as number, 0, 0]} ref={(el) => void (el && (orbs.current[n] = el))}>
            <Glow tint={tint as Paint} size={(r as number) * 4} z={-0.3} />
            <Glass base={tint as Paint} rim={p[2]}>
              <sphereGeometry args={[r as number, 32, 16]} />
            </Glass>
          </group>
        ))}
        <Dots kinds="orbs" count={count} tints={tints} spread={[2.6, 0.7]} size={10} />
      </>
    );
  return (
    <>
      <group ref={group}>
        <Glow tint={p[0]} size={3.4} />
        <Glass base={p[0]} rim={p[2]}>
          <extrudeGeometry args={[HEART, HEART_DEPTH]} onUpdate={(geometry) => geometry.center()} />
        </Glass>
      </group>
      <Dots kinds="orbs" count={count} tints={tints} spread={[1.8, 1.4]} size={14} />
    </>
  );
}

// B: two planets travel a dashed orbit ("orbit"); the band shows one planet on an arc.
const ORBIT = [1, 0.5];
function Planets({ p, kind, speed, count }: Props) {
  const first = useRef<THREE.Mesh>(null);
  const second = useRef<THREE.Mesh>(null);
  const hero = kind === "hero";
  // the hero orbit keeps both planets inside a square box (tablet and laptop) at every point of their travel
  const [rx, ry] = ORBIT;
  const orbit = useMemo(() => (hero ? ring(ORBIT[0], ORBIT[1]) : ring(2.6, 1.1, 48, Math.PI * 1.05, Math.PI * 1.95)), [hero]);
  useIdle(speed, (t) => {
    const angle = t * 0.8;
    if (hero) {
      first.current?.position.set(Math.cos(angle) * rx, 0, Math.sin(angle) * ry);
      second.current?.position.set(Math.cos(angle + Math.PI) * rx, 0, Math.sin(angle + Math.PI) * ry);
    } else {
      const along = Math.PI * 1.5 + Math.sin(angle * 0.5) * 0.35;
      first.current?.position.set(Math.cos(along) * 2.6, 0, Math.sin(along) * 1.1);
    }
  });
  const tints = useMemo(() => [p[2]], [p]);
  return (
    <>
      <group rotation={hero ? [0.35, 0, -0.2] : [1.25, 0, 0]} position={hero ? [0, 0, 0] : [0, -0.9, 0]}>
        <Path points={orbit} closed={hero} tint={p[1]} dashed />
        <mesh ref={first}>
          <sphereGeometry args={[hero ? 0.38 : 0.3, 32, 16]} />
          {/* Lambert, not standard: cheaper on phones, and no lighting lookup texture */}
          <meshLambertMaterial color={p[0].color} />
        </mesh>
        {hero && (
          <mesh ref={second}>
            <sphereGeometry args={[0.24, 32, 16]} />
            <meshLambertMaterial color={p[2].color} />
          </mesh>
        )}
      </group>
      <Dots kinds="stars" count={count} tints={tints} spread={hero ? [2, 1.6] : [2.8, 0.8]} size={3} />
    </>
  );
}

// C: toy blocks with a heart bob ("bob"); the band is a row of blocks bobbing in turn.
function Blocks({ p, kind, speed, count }: Props) {
  const group = useRef<THREE.Group>(null);
  const row = useRef<THREE.Mesh[]>([]);
  useIdle(speed, (t) => {
    if (group.current) group.current.position.y = Math.abs(Math.sin(t * 2.2)) * 0.12 - 0.1;
    row.current.forEach((block, n) => block && (block.position.y = Math.abs(Math.sin(t * 2.2 + n * 0.8)) * 0.15));
  });
  const tints = useMemo(() => [p[1], p[2]], [p]);
  if (kind === "band")
    return (
      <>
        <group rotation={[0.35, -0.5, 0]}>
          {[-1.5, -0.5, 0.5, 1.5].map((x, n) => (
            <RoundedBox key={x} args={[0.6, 0.6, 0.6]} radius={0.08} smoothness={3} position={[x, 0, 0]} ref={(el: THREE.Mesh | null) => void (el && (row.current[n] = el))}>
              <meshToonMaterial color={p[n % 3].color} />
            </RoundedBox>
          ))}
        </group>
        <Dots kinds="circles" count={count} tints={tints} spread={[2.6, 0.7]} size={12} />
      </>
    );
  return (
    <>
      <group ref={group} rotation={[0.35, -0.6, 0]}>
        {([[-0.45, -0.55, 0, p[2]], [0.45, -0.55, 0, p[1]], [0, 0.27, 0, p[0]]] as const).map(([x, y, z, tint]) => (
          <RoundedBox key={`${x}${y}`} args={[0.8, 0.8, 0.8]} radius={0.1} smoothness={3} position={[x, y, z]}>
            <meshToonMaterial color={tint.color} />
          </RoundedBox>
        ))}
        <mesh position={[0, 0.98, 0]} scale={0.28}>
          <extrudeGeometry args={[HEART, HEART_DEPTH]} onUpdate={(geometry) => geometry.center()} />
          <meshToonMaterial color={p[0].color} />
        </mesh>
      </group>
      <Dots kinds="circles" count={count} tints={tints} spread={[1.9, 1.5]} size={18} />
    </>
  );
}

// D: a thin wire sphere with one accent dot turns slowly ("rotate"); the band is a wire ring with the dot on it.
function Sphere({ p, kind, speed }: Props) {
  const group = useRef<THREE.Group>(null);
  const dot = useRef<THREE.Mesh>(null);
  const hero = kind === "hero";
  const lines = useMemo(() => {
    if (!hero) return [ring(2.4, 2.4), ring(1.9, 1.9)];
    const meridians = Array.from({ length: 6 }, (_, n) => ring(1.2, 1.2).map((v) => v.clone().applyAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2).applyAxisAngle(new THREE.Vector3(0, 1, 0), (n * Math.PI) / 6)));
    const parallels = [-0.6, -0.3, 0, 0.3, 0.6].map((y) => ring(1.2 * Math.cos(Math.asin(y)), 1.2 * Math.cos(Math.asin(y))).map((v) => v.setY(1.2 * y)));
    return [...meridians, ...parallels];
  }, [hero]);
  useIdle(speed, (t) => {
    if (hero && group.current) group.current.rotation.y = t * 0.6;
    if (!hero) dot.current?.position.set(Math.cos(t * 0.8) * 2.4, 0, Math.sin(t * 0.8) * 2.4);
  });
  return (
    // the band's ring lies nearly flat (a wide ellipse) so it fits the short band
    <group ref={group} rotation={hero ? [0.3, 0, 0] : [0.28, 0, 0.05]}>
      {lines.map((points, n) => (
        <Path key={n} points={points} tint={n === lines.length - 1 && !hero ? { ...p[0], opacity: p[0].opacity * 0.5 } : p[0]} />
      ))}
      <mesh ref={dot} position={hero ? new THREE.Vector3().setFromSphericalCoords(1.2, Math.PI * 0.36, 0.7) : [2.4, 0, 0]}>
        <sphereGeometry args={[hero ? 0.07 : 0.1, 16, 8]} />
        <meshBasicMaterial color={p[1].color} />
      </mesh>
    </group>
  );
}
