"use client";
import { PerspectiveCamera, View } from "@react-three/drei";
import { type RefObject, useMemo } from "react";
import * as THREE from "three";
import type { BirthSky } from "@/lib/zodiac/sky";
import { COLORS, DARK, LIGHT } from "../sky";
import { Drawn } from "./motifs";

// The sky at birth in Page mode (design 5 §5.2, T4.4): the geocentric ecliptic ring, tilted towards the viewer, with
// the Sun, Moon and seven planets at their stored longitudes (zero at the right, anticlockwise, as the 2D wheel). No
// latitude and no horizon line; bodies below the horizon on a timed sky are dimmed. The Sun is the only light, so the
// planets are lit from the Sun's side. Nothing moves: it draws once per change (frameloop "demand"). No text in WebGL.
const R = 1.5;
const TILT = -0.5;
const LINE = "#8fa0ff"; // the night panel's --line (theme B's) in every theme (theme system §6)
const SIZE: Partial<Record<string, number>> = { sun: 0.11, moon: 0.09 };
const at = (lon: number) => {
  const a = (lon * Math.PI) / 180;
  return new THREE.Vector3(R * Math.cos(a), R * Math.sin(a), 0);
};

// A sphere lit by the Sun would show the phase seen from the camera, not from Earth (the ring's centre): seen from the
// tilted view a full Moon would look half lit. So the Moon is a disc facing the camera, its lit part the stored
// fraction as in the 2D Moon (a half disc plus or minus half an ellipse of x radius |1 - 2k| r), turned to the Sun.
function litShape(r: number, illumination: number) {
  const k = illumination / 100;
  const shape = new THREE.Shape().moveTo(0, r);
  if (k >= 1) return shape.absarc(0, 0, r, Math.PI / 2, (5 * Math.PI) / 2, false);
  return shape.absarc(0, 0, r, Math.PI / 2, -Math.PI / 2, true).absellipse(0, 0, Math.abs(2 * k - 1) * r, r, -Math.PI / 2, Math.PI / 2, k > 0.5);
}

export default function LiveSky({ sky, box }: { sky: BirthSky; box: RefObject<HTMLDivElement | null> }) {
  const sun = at(sky.bodies.find((b) => b.body === "sun")?.lon ?? 0);
  const ticks = useMemo(() => {
    const points = Array.from({ length: 12 }, (_, i) => [at(i * 30).multiplyScalar(0.95), at(i * 30).multiplyScalar(1.05)]).flat();
    return new THREE.BufferGeometry().setFromPoints(points);
  }, []);
  return (
    <View data-view="" style={{ position: "absolute", inset: 0 }}>
      <PerspectiveCamera makeDefault position={[0, 0, 6]} fov={35} />
      <ambientLight intensity={0.15} />
      <Drawn box={box} />
      <group rotation={[TILT, 0, 0]}>
        <mesh>
          <torusGeometry args={[R, 0.008, 6, 160]} />
          <meshBasicMaterial color={LINE} transparent opacity={0.6} />
        </mesh>
        <lineSegments geometry={ticks}>
          <lineBasicMaterial color={LINE} transparent opacity={0.6} />
        </lineSegments>
        <pointLight position={sun} intensity={4} decay={0} />
        {sky.bodies.map((b) => {
          const opacity = !sky.approximate && b.above === false ? 0.36 : 1;
          if (b.body === "moon") {
            const to = sun.clone().sub(at(b.lon));
            const r = SIZE.moon!;
            // Undo the ring's tilt so the disc faces the camera, then turn its lit side to the Sun as seen on screen.
            return (
              <mesh key="moon" position={at(b.lon)} rotation={[-TILT, 0, Math.atan2(to.y * Math.cos(TILT), to.x)]} userData={{ body: "moon" }}>
                <circleGeometry args={[r, 48]} />
                <meshBasicMaterial color={DARK} transparent opacity={opacity} />
                {sky.moon.illumination > 0 && (
                  <mesh position={[0, 0, 0.001]} userData={{ lit: true }}>
                    <shapeGeometry args={[litShape(r, sky.moon.illumination), 48]} />
                    <meshBasicMaterial color={LIGHT} transparent opacity={opacity} />
                  </mesh>
                )}
              </mesh>
            );
          }
          return (
            <mesh key={b.body} position={at(b.lon)} userData={{ body: b.body }}>
              <sphereGeometry args={[SIZE[b.body] ?? 0.06, 24, 16]} />
              {b.body === "sun" ? (
                <meshBasicMaterial color={COLORS.sun} transparent opacity={opacity} />
              ) : (
                <meshStandardMaterial color={COLORS[b.body]} roughness={1} transparent opacity={opacity} />
              )}
            </mesh>
          );
        })}
      </group>
    </View>
  );
}
