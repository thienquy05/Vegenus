import * as THREE from "three";
import { v } from "./kit";

export const noise = `
  float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }`;

export const planetSurface = () => new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    c0: { value: new THREE.Color() }, c1: { value: new THREE.Color() }, c2: { value: new THREE.Color() }, atmo: { value: new THREE.Color() },
    light: { value: v(0, 1, 0) }, kind: { value: 0 }, seed: { value: 0 }, spin: { value: 0 },
  }]),
  fog: true,
  vertexShader: `
    #include <fog_pars_vertex>
    varying vec3 normalV, localV, viewV;
    void main() {
      localV = normalize(position);
      normalV = normalMatrix * normal;
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
      viewV = -mvPosition.xyz;
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    #include <fog_pars_fragment>
    uniform vec3 c0, c1, c2, atmo, light;
    uniform float kind, seed, spin;
    varying vec3 normalV, localV, viewV;
    ${noise}
    void main() {
      vec3 p = normalize(localV);
      float cs = cos(spin), sn = sin(spin);
      p.xz = mat2(cs, -sn, sn, cs) * p.xz;
      vec3 s = p + seed;
      float warp = fbm(s * 2.2);
      vec3 col;
      if (kind < .5) {
        float lat = p.y + (warp - .5) * .105;
        float jets = noise(vec3(lat * 93., s.x * 4., s.z * 4.));
        float band = .5 + .5 * sin(lat * 29. + fbm(vec3(lat * 5., s.xz)) * 4.5);
        float fine = fbm(vec3(lat * 34., s.x * 2., s.z * 2.));
        col = mix(c2, c1, .16 + .55 * band + .22 * jets);
        col = mix(col, c0, smoothstep(.5, .85, fine) * .75);
        float storm = length((p - normalize(vec3(.62, -.3, .72))) * vec3(1., 2.3, 1.));
        col = mix(col, mix(c0, c1, .35), (1. - smoothstep(.06, .24, storm)) * (.6 + .3 * sin(78. * storm + warp * 9.)));
      } else if (kind < 1.5) {
        float m = fbm(s * 2.8 + warp * 2.6);
        col = mix(c2, c1, smoothstep(.28, .64, m));
        col = mix(col, c0, smoothstep(.6, .78, m));
      } else {
        float m = fbm(s * 3.6);
        col = mix(c1, c2, smoothstep(.32, .74, m) * .7);
        col = mix(col, c0, smoothstep(.68, .84, abs(p.y) + (m - .5) * .3));
      }
      vec3 n = normalize(normalV), l = normalize((viewMatrix * vec4(light, 0.)).xyz), e = normalize(viewV);
      float ndl = dot(n, l);
      // Broad reflected light keeps the bands visible across the terminator.
      float day = smoothstep(-.22, .48, ndl);
      float fresnel = pow(1. - max(dot(n, e), 0.), 2.4);
      float diffuse = pow(max(ndl, 0.), .78);
      vec3 shade = col * (.052 + .15 * day + .95 * diffuse);
      float clouds = noise(s * 48. + warp * 7.);
      shade *= .87 + .26 * clouds;
      shade += atmo * .18 * pow(max(dot(reflect(-l, n), e), 0.), 24.) * day;
      shade += atmo * fresnel * (.06 + .75 * smoothstep(-.3, .45, ndl));
      gl_FragColor = vec4(shade, 1.);
      #include <colorspace_fragment>
      #include <fog_fragment>
    }`,
});
