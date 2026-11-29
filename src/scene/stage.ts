// The picture: a storm at dusk drawn as its own airflow, lit from underneath by the low evening sun,
// over Calgary; one hailstone and its path through it, and a street for it to land on. three.js.
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { CLOUD_BASE, CLOUD_TOP, DAMAGE, SITE, coreX, flow, levelOfTemp, terminalVelocity, type Stone } from '../lib/physics';
import { seeded } from '../lib/util';

export type Chapter = 'intro' | 'run' | 'impact' | 'cost';

export interface Frame {
  dt: number; // real seconds since the last frame
  flowDt: number; // storm seconds since the last frame (0 while paused)
  simDt: number; // seconds the stone's own clock moved this frame (real seconds once it has landed)
  stone: Stone;
  wPeak: number;
  chapter: Chapter;
  impactT: number; // real seconds since the stone landed
  still: boolean; // reduced motion
  shift: number; // css px to move the picture right, so the subject sits clear of the words
}

// vertical velocity: sinking air cold blue, rising air glowing hotter the faster it goes, level air a
// dim slate that sinks back into the storm
const RAMP: [number, string][] = [
  [0, '#bfe6ff'],
  [0.16, '#6fb6ec'],
  [0.34, '#2f6d9c'],
  [0.5, '#3a4a4f'],
  [0.64, '#a8452f'],
  [0.78, '#ec6a35'],
  [0.9, '#ffa45a'],
  [1, '#ffe7bd'],
];
const rampStops = RAMP.map(([t, h]) => [t, new THREE.Color(h)] as const);
const W_RANGE = 50; // m/s at either end of the ramp
function rampColor(w: number, out: THREE.Color): THREE.Color {
  const t = Math.min(1, Math.max(0, 0.5 + w / (2 * W_RANGE)));
  let i = 1;
  while (i < rampStops.length - 1 && rampStops[i][0] < t) i++;
  const [t0, c0] = rampStops[i - 1];
  const [t1, c1] = rampStops[i];
  return out.copy(c0).lerp(c1, (t - t0) / (t1 - t0 || 1));
}
export const rampCss = `linear-gradient(to right, ${RAMP.map(([t, h]) => `${h} ${t * 100}%`).join(', ')})`;

// the storm's palette
export const SKY = {
  zenith: '#0b1418',
  mid: '#1a282b',
  horizon: '#45534c', // the green-grey of a hail sky; fog fades everything to this
  sun: '#f0a85a', // the low sun in the west, under the anvil
};
const HAZE = new THREE.Color('#1e2b2e'); // what faint streamlines fade toward
const SUN_DIR = new THREE.Vector3(-1, 0.09, -0.35).normalize(); // west and a little north, low
const M = 0.001; // one metre, in km
const STORM_TARGET = new THREE.Vector3(-1.6, 4.9, 0);
const GROUND_TARGET = new THREE.Vector3(SITE.x - 0.6 * M, 1.3 * M, SITE.z + 0.2 * M);
const GROUND_DIST = 30 * M; // with the tilt below, this looks down from above the roofs across the street
const FOV = 32;
const STORM_EL = 0.15; // radians above the horizon, enough to read the map under the storm
export const LABEL_X = -7.2; // where the temperature lines start, and their labels sit

export function createStage(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setClearColor(SKY.horizon, 1);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(SKY.horizon, 20, 80);
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
  // storm light: a dim, cool sky above and a low warm sun from the west, under the anvil
  scene.add(new THREE.HemisphereLight('#a7babd', '#2c322e', 1.7));
  const sun = new THREE.DirectionalLight('#ffc58a', 2.5);
  sun.position.copy(SUN_DIR);
  scene.add(sun);

  // --- the sky: a dome that follows the camera ------------------------------------------------------
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uZenith: { value: new THREE.Color(SKY.zenith) },
      uMid: { value: new THREE.Color(SKY.mid) },
      uHorizon: { value: new THREE.Color(SKY.horizon) },
      uSun: { value: new THREE.Color(SKY.sun) },
      uSunDir: { value: SUN_DIR },
      uFlash: { value: 0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uZenith, uMid, uHorizon, uSun, uSunDir; uniform float uFlash;
      varying vec3 vDir;
      void main() {
        float e = vDir.y;
        vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.07, e));
        c = mix(c, uZenith, smoothstep(0.05, 0.32, e));
        // the low sun's glow: a thin band just above the horizon, brightest toward the sun, nothing at the
        // horizon itself so the fogged ground meets the sky cleanly
        float toward = max(0.0, dot(normalize(vec3(vDir.x, 0.0, vDir.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))));
        float band = smoothstep(0.0, 0.01, e) * exp(-e / 0.03);
        c = mix(c, uSun, band * (0.04 + 0.6 * pow(toward, 4.0)));
        c += vec3(0.45, 0.5, 0.65) * uFlash * 0.05 * smoothstep(-0.05, 0.3, e);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  let width = 1;
  let height = 1;
  let dpr = 1;
  const rnd = seeded(7);
  const tmpC = new THREE.Color();
  const tmpC2 = new THREE.Color();
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v3 = new THREE.Vector3();
  const s3 = new THREE.Vector3();

  // --- ground and city -----------------------------------------------------------------------------
  // The prairie round Calgary as it looks from the air in early August: the Dominion Land Survey grid of
  // mile-square sections split into quarters, each a field of its own crop, gravel section roads along
  // the grid, shelterbelts of trees; the city itself where the city's buildings are (a density map baked
  // from its data in loadCity). The low sun lights it from the west; the storm shades it to the east.
  const URBAN_N = 1024;
  const URBAN_R = 32.768; // km either side of the landing spot that the density map covers
  // r: how built-up the neighbourhood is; g: whether it is inside the city at all (a much wider blur)
  const urbanTex = new THREE.DataTexture(new Uint8Array(URBAN_N * URBAN_N * 2), URBAN_N, URBAN_N, THREE.RGFormat, THREE.UnsignedByteType);
  urbanTex.magFilter = THREE.LinearFilter;
  urbanTex.minFilter = THREE.LinearFilter;
  urbanTex.needsUpdate = true;
  const groundMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uUrban: { value: null },
        uSite: { value: new THREE.Vector2(SITE.x, SITE.z) },
        uR: { value: URBAN_R },
        uSun: { value: new THREE.Color('#ffc58a') },
        uSky: { value: new THREE.Color('#7f9498') },
      },
    ]),
    vertexShader: `
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D uUrban; uniform vec2 uSite; uniform float uR; uniform vec3 uSun; uniform vec3 uSky;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
      // a line of half-width w at distance d, antialiased
      float line(float d, float w) { float aa = fwidth(d) * 1.2 + 1e-5; return 1.0 - smoothstep(w - aa, w + aa, d); }
      vec3 crop(float r) {
        if (r < 0.16) return vec3(0.83, 0.70, 0.20);   // canola, the last of its flower
        if (r < 0.26) return vec3(0.55, 0.60, 0.27);   // canola gone to pod
        if (r < 0.50) return vec3(0.74, 0.63, 0.38);   // wheat, ripening
        if (r < 0.64) return vec3(0.62, 0.62, 0.35);   // barley
        if (r < 0.76) return vec3(0.44, 0.52, 0.28);   // pasture
        if (r < 0.86) return vec3(0.58, 0.55, 0.37);   // hay, cut and baled
        return vec3(0.46, 0.38, 0.27);                 // summer fallow
      }
      void main() {
        vec2 p = vWorld.xz; // km; x east, z south
        const float Q = 0.8047; // a quarter section: half a mile
        vec2 cell = floor(p / Q);
        vec2 f = fract(p / Q);
        float r = h21(cell);
        float r2 = h21(cell + 17.3);
        // some quarters are farmed as two halves
        float halves = r2 < 0.35 ? step(0.5, r2 < 0.17 ? f.x : f.y) : 0.0;
        vec3 c = crop(fract(r + halves * 0.37));
        // rows of seeding or swaths, running with the field
        float along = (fract(r2 * 7.0) < 0.5 ? p.x : p.y) / 0.009;
        float rows = 0.5 + 0.5 * sin(along * 6.2831);
        rows = mix(rows, 0.5, clamp(fwidth(along) * 1.4, 0.0, 1.0));
        c *= 0.92 + 0.12 * rows;
        // soil and moisture showing through, low spots darker
        c *= 0.7 + 0.45 * fbm(p * 2.4 + r * 11.0);
        c = mix(vec3(dot(c, vec3(0.33))), c, 0.82) * 0.86; // the storm light takes the edge off the colour
        c = mix(c, c * vec3(0.86, 0.9, 0.78), smoothstep(0.55, 0.75, fbm(p * 0.35)));
        // field edges, a little darker
        float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)) * Q;
        c *= 0.9 + 0.1 * smoothstep(0.0, 0.012, edge);
        // shelterbelts and farmyards
        vec3 trees = vec3(0.20, 0.27, 0.15) * (0.8 + 0.4 * vnoise(p * 300.0));
        float belt = step(0.72, h21(cell + 3.1)) * line(abs((1.0 - f.y) * Q - 0.02), 0.011);
        belt += step(0.8, h21(cell + 5.7)) * line(abs(f.x * Q - 0.025), 0.01) * step(f.y, 0.45);
        float yard = step(0.86, h21(cell + 9.2)) * (1.0 - smoothstep(0.05, 0.07, length((f - vec2(0.08, 0.1)) * Q)));
        c = mix(c, trees, clamp(belt + yard * (0.6 + 0.4 * vnoise(p * 200.0)), 0.0, 1.0));
        // gravel section roads every mile, and the half-mile ones on some lines
        vec2 sec = abs(fract(p / (2.0 * Q) + 0.5) - 0.5) * 2.0 * Q;
        vec2 qtr = abs(fract(p / Q + 0.5) - 0.5) * Q;
        float road = max(line(min(sec.x, sec.y), 0.006), 0.5 * step(0.6, h21(floor(p / (2.0 * Q)))) * line(min(qtr.x, qtr.y), 0.004));
        c = mix(c, vec3(0.62, 0.58, 0.5), road);

        // the city: lawns, trees and roofs where the buildings are
        vec2 uv = (p - uSite) / (2.0 * uR) + 0.5;
        vec2 um = texture2D(uUrban, uv).rg;
        float u = um.r;
        float inside = smoothstep(0.12, 0.3, um.g); // within the city's built-up area, however sparse
        float city = max(smoothstep(0.04, 0.22, u), inside);
        // August lawns, a little tired; street trees and older neighbourhoods' canopy; dark streets between
        float n1 = fbm(p * 22.0 + 1.7);
        vec3 town = mix(vec3(0.46, 0.49, 0.31), vec3(0.38, 0.44, 0.25), n1);
        float canopy = smoothstep(0.48, 0.72, fbm(p * 14.0 + 5.0) + 0.25 * (1.0 - smoothstep(0.2, 0.7, u)));
        town = mix(town, vec3(0.16, 0.23, 0.13) * (0.8 + 0.4 * vnoise(p * 160.0)), canopy * 0.75);
        float paved = smoothstep(0.35, 0.9, u) * (0.35 + 0.3 * vnoise(p * 70.0));
        town = mix(town, vec3(0.36, 0.36, 0.34), paved); // streets, driveways and lots where it is densest
        // inside the city, the gaps between neighbourhoods: parks and grass, and the paved yards of
        // industrial land and the airport
        vec3 park = vec3(0.36, 0.43, 0.24) * (0.85 + 0.3 * fbm(p * 6.0));
        park = mix(park, vec3(0.38, 0.38, 0.35) * (0.85 + 0.3 * vnoise(p * 40.0)), smoothstep(0.45, 0.65, fbm(p * 3.0 + 9.0)));
        town = mix(park, town, smoothstep(0.08, 0.3, u));
        c = mix(c, town, city);

        c = pow(c, vec3(2.2)); // to linear
        // light: the low sun from the west, and the storm's long shadow thrown east and a little south
        float shade = smoothstep(-4.0, 0.5, p.x) * (1.0 - smoothstep(4.5 + 0.22 * max(p.x, 0.0), 9.0 + 0.3 * max(p.x, 0.0), abs(p.y - 0.35 * p.x)));
        float sunlit = 1.0 - 0.85 * shade;
        vec3 light = uSky * 0.3 + uSun * 0.8 * sunlit;
        gl_FragColor = vec4(c * light, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    fog: true,
  });
  groundMat.uniforms.uUrban.value = urbanTex;
  const ground = new THREE.Mesh(new THREE.CircleGeometry(70, 96), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.0005 * M;
  scene.add(ground);
  // --- the cloud: soft billows, cool in shadow and warm where the low sun reaches them ---------------------
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 1 }, uFade: { value: 1 }, uFlash: { value: 0 }, uFlashAt: { value: new THREE.Vector3() } },
    vertexShader: `
      attribute float size; attribute float shade; attribute float warm; attribute float seed;
      uniform float uScale; uniform float uFlash; uniform vec3 uFlashAt;
      varying float vShade; varying float vWarm; varying float vSeed; varying float vFlash;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = min(760.0, size * uScale / -mv.z);
        vShade = shade; vWarm = warm; vSeed = seed;
        vFlash = uFlash * exp(-pow(distance(position, uFlashAt) / 2.6, 2.0));
      }`,
    fragmentShader: `
      uniform float uFade; varying float vShade; varying float vWarm; varying float vSeed; varying float vFlash;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        // a ragged edge, different for every billow
        float n = noise(p * 5.0 + vSeed * 17.0) * 0.6 + noise(p * 11.0 - vSeed * 9.0) * 0.4;
        float d = length(p) * 2.0 + (n - 0.5) * 0.55;
        float a = smoothstep(1.0, 0.15, d);
        // lit from above and shaded underneath; the sun catches the side that faces it
        float lit = clamp(vShade + (0.12 - p.y) * 0.8 + (n - 0.5) * 0.25, 0.0, 1.0);
        vec3 shadow = vec3(0.07, 0.11, 0.13);
        vec3 top = vec3(0.56, 0.63, 0.66);
        vec3 c = mix(shadow, top, lit);
        c = mix(c, vec3(0.98, 0.62, 0.32), vWarm * (0.35 + 0.65 * lit));
        c += vec3(0.75, 0.8, 1.0) * vFlash * (0.6 + 0.4 * n);
        gl_FragColor = vec4(c, a * 0.13 * uFade);
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  {
    const pos: number[] = [];
    const size: number[] = [];
    const shade: number[] = [];
    const warm: number[] = [];
    const seed: number[] = [];
    // how much of the low western sun reaches a billow: the west face of the tower, and the underside of
    // the anvil, which the sun lights from below
    const sunOn = (x: number, y: number, z: number) => {
      const west = Math.max(0, Math.min(1, (coreX(y) + 0.6 - x) / 3.2)) * Math.max(0, 1 - Math.max(0, -z) / 4);
      const under = y > CLOUD_TOP - 2.6 ? Math.max(0, Math.min(1, (CLOUD_TOP - 0.9 - y) / 1.2)) * Math.max(0, 1 - Math.abs(x - 2) / 16) : 0;
      return Math.min(1, west * 0.85 + under * 0.9) * (0.35 + 0.65 * Math.min(1, y / 7));
    };
    const add = (x: number, y: number, z: number, s: number, sh: number) => {
      pos.push(x, y, z);
      size.push(s);
      shade.push(sh);
      warm.push(sunOn(x, y, z) * (0.55 + 0.45 * rnd()));
      seed.push(rnd());
    };
    const g = () => (rnd() + rnd() + rnd()) / 1.5 - 1; // roughly bell-shaped, -1…1
    // the tower: billows stacked round the updraft, wider with height
    for (let i = 0; i < 1500; i++) {
      const y = CLOUD_BASE + 0.3 + Math.pow(rnd(), 0.8) * (CLOUD_TOP - CLOUD_BASE - 1.2);
      const w = 1.5 + 0.2 * y + 0.5 * Math.sin(y * 2.1);
      add(coreX(y) + 0.9 + g() * w * 1.25, y, g() * w, 0.55 + rnd() * 0.9, 0.15 + (0.5 * y) / CLOUD_TOP + rnd() * 0.15);
    }
    // the anvil, swept downshear and thinning toward its edge
    for (let i = 0; i < 1300; i++) {
      const t = Math.pow(rnd(), 1.4);
      const thick = 1.1 * (1 - 0.65 * t);
      add(-4.5 + t * 23, CLOUD_TOP - 1.2 + g() * thick + 0.4 * t, g() * (4 + 4 * t), 0.7 + rnd() * 1.0 * (1 - 0.4 * t), 0.5 + rnd() * 0.25);
    }
    // the dark base, and rain and hail falling ahead of the updraft
    for (let i = 0; i < 500; i++) add(2.2 + g() * 5, CLOUD_BASE + 0.3 + rnd() * rnd() * 1.6, g() * 3.6, 0.6 + rnd() * 0.8, rnd() * 0.12);
    for (let i = 0; i < 450; i++) {
      const y = 2.2 + rnd() * 6.5;
      add(5.2 + g() * (1.6 + 0.2 * y), y, g() * 2.8, 0.6 + rnd() * 0.9, 0.15 + rnd() * 0.3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('size', new THREE.Float32BufferAttribute(size, 1));
    geo.setAttribute('shade', new THREE.Float32BufferAttribute(shade, 1));
    geo.setAttribute('warm', new THREE.Float32BufferAttribute(warm, 1));
    geo.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 1));
    const cloud = new THREE.Points(geo, cloudMat);
    cloud.frustumCulled = false;
    cloud.renderOrder = -2;
    scene.add(cloud);
  }

  // --- temperature levels ------------------------------------------------------------------------------
  const levels = [0, -20, -40].map((c) => ({ c, y: levelOfTemp(c) }));
  const levelMat = new THREE.LineDashedMaterial({ color: '#8fa6ad', dashSize: 0.22, gapSize: 0.2, fog: false, transparent: true, opacity: 0.4, depthWrite: false });
  let levelLines: THREE.LineSegments;
  {
    const pts: number[] = [];
    for (const l of levels) pts.push(LABEL_X, l.y, 0, 19, l.y, 0);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(geo, levelMat);
    lines.computeLineDistances();
    lines.renderOrder = -1;
    scene.add(lines);
    levelLines = lines;
  }

  // --- the airflow: streamlines, and glints that run along them ------------------------------------------
  const lineMat = new LineMaterial({ vertexColors: true, linewidth: 1.5, fog: true, transparent: true });
  let streams: LineSegments2 | null = null;
  let wDrawn = -1;
  function buildStreams(wPeak: number) {
    if (streams) {
      scene.remove(streams);
      streams.geometry.dispose();
    }
    const r = seeded(3);
    const pos: number[] = [];
    const col: number[] = [];
    const H = 0.16;
    for (let n = 0; n < 150; n++) {
      // seeded in the air the storm draws in near the ground, and a few in the sinking air ahead of it
      let x: number, y: number, z: number;
      if (n < 120) {
        const a = r() * Math.PI * 2;
        const rad = 4.5 + r() * 5;
        x = coreX(1) + rad * Math.cos(a);
        z = rad * Math.sin(a) * 0.85;
        y = 0.25 + r() * 2.6;
      } else {
        x = 4.3 + r() * 2.6;
        z = (r() - 0.5) * 3.6;
        y = 4 + r() * 1.8;
      }
      let px = x;
      let py = y;
      let pz = z;
      const fade = 0.05 + 0.25 * r();
      for (let k = 0; k < 190; k++) {
        const f = flow(wPeak, x, y, z);
        const sp = Math.hypot(f[0], f[1], f[2]);
        if (sp < 0.4) break;
        // midpoint step, a fixed distance along the flow
        const g = flow(wPeak, x + (f[0] / sp) * H * 0.5, y + (f[1] / sp) * H * 0.5, z + (f[2] / sp) * H * 0.5);
        const sg = Math.hypot(g[0], g[1], g[2]) || 1;
        x += (g[0] / sg) * H;
        y += (g[1] / sg) * H;
        z += (g[2] / sg) * H;
        if (y < 0.04 || y > CLOUD_TOP + 0.5 || x > 19 || x < -13 || Math.abs(z) > 11) break;
        rampColor(g[1], tmpC).lerp(HAZE, fade * (1 - Math.min(1, Math.abs(g[1]) / 25)));
        pos.push(px, py, pz, x, y, z);
        col.push(tmpC.r, tmpC.g, tmpC.b, tmpC.r, tmpC.g, tmpC.b);
        px = x;
        py = y;
        pz = z;
      }
    }
    const geo = new LineSegmentsGeometry();
    geo.setPositions(pos);
    geo.setColors(col);
    streams = new LineSegments2(geo, lineMat);
    streams.frustumCulled = false;
    streams.renderOrder = -3; // under the cloud, which veils them
    scene.add(streams);
    wDrawn = wPeak;
  }

  const GLINTS = 520;
  const gPos = new Float32Array(GLINTS * 3);
  const gCol = new Float32Array(GLINTS * 3);
  const gLife = new Float32Array(GLINTS);
  const gRnd = seeded(11);
  function spawnGlint(i: number, anywhere: boolean) {
    const a = gRnd() * Math.PI * 2;
    const rad = anywhere ? gRnd() * 7 : 3.5 + gRnd() * 5;
    gPos[i * 3] = coreX(1) + rad * Math.cos(a);
    gPos[i * 3 + 1] = anywhere ? 0.3 + gRnd() * 10 : 0.25 + gRnd() * 2.8;
    gPos[i * 3 + 2] = rad * Math.sin(a) * 0.85;
    gLife[i] = 500 + gRnd() * 900; // storm seconds
  }
  for (let i = 0; i < GLINTS; i++) spawnGlint(i, true);
  const glintGeo = new THREE.BufferGeometry();
  glintGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
  glintGeo.setAttribute('color', new THREE.BufferAttribute(gCol, 3));
  const glintMat = new THREE.ShaderMaterial({
    uniforms: { uSize: { value: 4 }, uFade: { value: 1 } },
    vertexShader: `
      attribute vec3 color; uniform float uSize; varying vec3 vCol;
      void main() { vCol = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uSize; }`,
    fragmentShader: `
      uniform float uFade; varying vec3 vCol;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float core = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(vCol * (0.55 + 0.9 * core), smoothstep(1.0, 0.2, d) * uFade);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
  const glints = new THREE.Points(glintGeo, glintMat);
  glints.frustumCulled = false;
  scene.add(glints);
  function moveGlints(wPeak: number, dt: number) {
    for (let i = 0; i < GLINTS; i++) {
      const j = i * 3;
      const f = flow(wPeak, gPos[j], gPos[j + 1], gPos[j + 2]);
      gPos[j] += f[0] * dt * M;
      gPos[j + 1] += f[1] * dt * M;
      gPos[j + 2] += f[2] * dt * M;
      gLife[i] -= dt;
      const y = gPos[j + 1];
      if (gLife[i] < 0 || y < 0.03 || y > CLOUD_TOP + 0.4 || gPos[j] > 18 || gPos[j] < -12 || Math.hypot(f[0], f[1], f[2]) < 0.6) spawnGlint(i, false);
      rampColor(f[1] * 1.15, tmpC);
      gCol[j] = tmpC.r;
      gCol[j + 1] = tmpC.g;
      gCol[j + 2] = tmpC.b;
    }
    glintGeo.attributes.position.needsUpdate = true;
    glintGeo.attributes.color.needsUpdate = true;
  }

  // --- the stone and the path it has taken ------------------------------------------------------------
  const stoneGeo = new THREE.IcosahedronGeometry(1, 3);
  {
    // not quite round
    const p = stoneGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v3.fromBufferAttribute(p, i);
      const k = 1 + 0.06 * Math.sin(v3.x * 4.1 + 1) * Math.sin(v3.y * 3.7) + 0.05 * Math.sin(v3.z * 5.3 + v3.x * 2);
      p.setXYZ(i, v3.x * k, v3.y * k, v3.z * k);
    }
    stoneGeo.computeVertexNormals();
  }
  const stoneMesh = new THREE.Mesh(
    stoneGeo,
    new THREE.MeshStandardMaterial({ color: '#dcecf6', emissive: '#4d6878', roughness: 0.3, metalness: 0, fog: false }),
  );
  const stoneRim = new THREE.Mesh(stoneGeo, new THREE.MeshBasicMaterial({ color: '#0b1418', side: THREE.BackSide, fog: false }));
  stoneRim.scale.setScalar(1.16);
  const stoneObj = new THREE.Group();
  stoneObj.add(stoneRim, stoneMesh);
  stoneObj.renderOrder = 5;
  scene.add(stoneObj);
  // a soft glow round the stone, so it reads in the storm
  const halo = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.18, 'rgba(220,240,255,0.45)');
    grad.addColorStop(0.5, 'rgba(160,205,240,0.1)');
    grad.addColorStop(1, 'rgba(160,205,240,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, fog: false }));
    sp.renderOrder = 6;
    scene.add(sp);
    return sp;
  })();

  const TRAIL_MAX = 6000;
  const trailGeo = new LineSegmentsGeometry();
  trailGeo.setPositions(new Float32Array(TRAIL_MAX * 6));
  trailGeo.setColors(new Float32Array(TRAIL_MAX * 6));
  const trailPos = (trailGeo.attributes.instanceStart as THREE.InterleavedBufferAttribute).data;
  const trailCol = (trailGeo.attributes.instanceColorStart as THREE.InterleavedBufferAttribute).data;
  trailGeo.instanceCount = 0;
  const trailMat = new LineMaterial({ vertexColors: true, linewidth: 2.6, fog: false, depthTest: false, transparent: true });
  const trail = new LineSegments2(trailGeo, trailMat);
  trail.frustumCulled = false;
  trail.renderOrder = 4;
  scene.add(trail);
  let trailN = 0;
  let trailT = -1;
  const trailLast = new THREE.Vector3();
  function resetTrail() {
    trailN = 0;
    trailT = -1;
    trailGeo.instanceCount = 0;
  }
  function trailTo(s: Stone) {
    if (trailT < 0) {
      trailLast.set(s.x, s.y, s.z);
      trailT = s.t;
      return;
    }
    if (s.t - trailT < 2.5 || trailN >= TRAIL_MAX || s.y < CLOUD_BASE - 0.4) return;
    const a = trailPos.array as Float32Array;
    const c = trailCol.array as Float32Array;
    const j = trailN * 6;
    a[j] = trailLast.x;
    a[j + 1] = trailLast.y;
    a[j + 2] = trailLast.z;
    a[j + 3] = s.x;
    a[j + 4] = s.y;
    a[j + 5] = s.z;
    // the path is drawn in ice: bright on the way up, cooler on the way down
    if (s.phase === 'falling') tmpC.set('#4f7895');
    else tmpC.set(s.vy >= 0 ? '#f4fbff' : '#8fc7ee').lerp(rampColor(s.vy * 2.2, tmpC2), 0.35);
    for (let k = 0; k < 6; k += 3) {
      c[j + k] = tmpC.r;
      c[j + k + 1] = tmpC.g;
      c[j + k + 2] = tmpC.b;
    }
    trailPos.needsUpdate = true;
    trailCol.needsUpdate = true;
    trailGeo.instanceCount = ++trailN;
    trailLast.set(s.x, s.y, s.z);
    trailT = s.t;
  }

  // --- the street it lands on (built in metres) -------------------------------------------------------------
  const street = new THREE.Group();
  street.position.set(SITE.x, 0, SITE.z);
  street.scale.setScalar(M);
  scene.add(street);
  const lam = (c: string) => new THREE.MeshLambertMaterial({ color: c });
  const addBox = (parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const CAR = { x: 4.6, z: 2.3 };
  const roofGeometry = (w: number, dp: number, y0: number, rise: number) => {
    // gable roof: two slopes and two ends
    const ew = w / 2 + 0.4;
    const ed = dp / 2 + 0.45;
    const y1 = y0 + rise;
    const P = [
      [-ew, y0, ed], [ew, y0, ed], [ew, y1, 0], [-ew, y0, ed], [ew, y1, 0], [-ew, y1, 0],
      [ew, y0, -ed], [-ew, y0, -ed], [-ew, y1, 0], [ew, y0, -ed], [-ew, y1, 0], [ew, y1, 0],
      [-ew, y0, -ed], [-ew, y0, ed], [-ew, y1, 0], [ew, y0, ed], [ew, y0, -ed], [ew, y1, 0],
    ].flat();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.computeVertexNormals();
    return g;
  };
  {
    addBox(street, 7.6, 0.06, 4.6, -8.5, 0.05, -2.3, lam('#5b4532')); // the garden bed
    // the lot: grass, a path to the door, two trees (added; the city's data has buildings, not gardens)
    addBox(street, 27, 0.03, 13.6, -2.6, 0.015, -6.8, lam('#4d6a40'));
    addBox(street, 1.2, 0.035, 3.2, 1, 0.02, -1.55, lam('#9a958c'));
    for (const [x, z, sz] of [
      [-10.5, -9.5, 2.4],
      [8.6, -1.6, 1.7],
    ]) {
      addBox(street, 0.32, 2.6, 0.32, x, 1.3, z, lam('#5a4636'));
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(sz, 1), new THREE.MeshLambertMaterial({ color: '#4f7a3d', flatShading: true }));
      crown.position.set(x, 2.4 + sz * 0.8, z);
      crown.scale.y = 1.15;
      street.add(crown);
    }
  }

  // --- Calgary: the city's own building footprints, heights, streets and rivers (scripts/build-calgary.ts) ---
  // Everything is in metres east and north of the landing spot; north is -z.
  let cityDots: THREE.Points | null = null;
  // every building the city has as a point: a roof drawn at its true size; when that is under a pixel,
  // a pixel faded by how much of it the roof really covers, so lawns and trees show between the houses
  const roofMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uPx: { value: 1 } }]),
    vertexShader: `
      attribute vec3 roof; attribute float span; uniform float uPx; varying vec3 vRoof; varying float vCover;
      #include <fog_pars_vertex>
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float s = span * uPx / max(1e-4, -mvPosition.z);
        gl_PointSize = clamp(s, 1.0, 9.0);
        vCover = min(1.0, (s * s) / (gl_PointSize * gl_PointSize));
        vRoof = roof;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      varying vec3 vRoof; varying float vCover;
      #include <fog_pars_fragment>
      void main() {
        gl_FragColor = vec4(vRoof, vCover * 0.95);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    fog: true,
    transparent: true,
    depthWrite: false,
  });
  async function loadCity(base: string) {
    const meta = await (await fetch(`${base}calgary.json`)).json();
    const buf = await (await fetch(`${base}calgary.bin`)).arrayBuffer();
    const part = (name: string) => new Float32Array(buf, meta.sections[name][0] * 4, meta.sections[name][1]);
    const r = seeded(91);
    const col = new THREE.Color();
    const top = new THREE.Color();

    // footprints raised to their real heights
    const extrude = (data: Float32Array, wall: string[], roof: string[]) => {
      const pos: number[] = [];
      const rgb: number[] = [];
      const ring: THREE.Vector2[] = [];
      for (let i = 0; i < data.length; ) {
        const n = data[i];
        const h = data[i + 1];
        ring.length = 0;
        for (let k = 0; k < n; k++) ring.push(new THREE.Vector2(data[i + 2 + k * 2], -data[i + 3 + k * 2]));
        i += 2 + n * 2;
        col.set(wall[Math.floor(r() * wall.length)]);
        top.set(roof[Math.floor(r() * roof.length)]);
        for (let k = 0; k < n; k++) {
          const a = ring[k];
          const b = ring[(k + 1) % n];
          pos.push(a.x, 0, a.y, b.x, 0, b.y, b.x, h, b.y, a.x, 0, a.y, b.x, h, b.y, a.x, h, a.y);
          for (let v = 0; v < 6; v++) rgb.push(col.r, col.g, col.b);
        }
        for (const t of THREE.ShapeUtils.triangulateShape(ring, []))
          for (const v of t) {
            pos.push(ring[v].x, h, ring[v].y);
            rgb.push(top.r, top.g, top.b);
          }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
      m.frustumCulled = false;
      return m;
    };
    street.add(extrude(part('near'), ['#cfc6b6', '#c2b9a8', '#b6bcbe', '#cbbdb0', '#b9c0b0'], ['#3a3836', '#433d38', '#363a3d', '#4a4039', '#2f3335']));
    street.add(extrude(part('tall'), ['#8f8c86', '#86847f', '#97938b'], ['#6b6862', '#76736c', '#5f5d59']));

    // every other building in the city, as a point
    const d = new Int16Array(buf, meta.dots[0], meta.dots[1]);
    const dp = new Float32Array((d.length / 2) * 3);
    const dc = new Float32Array((d.length / 2) * 3);
    const ds = new Float32Array(d.length / 2);
    // roofs as they look from the air: mostly asphalt shingle in charcoal, grey and brown, some tan and red
    const ROOFS = ['#3b3d40', '#46484b', '#55524d', '#5e554c', '#4c4540', '#6d6559', '#6a4b3f', '#7c7a74'].map((h) => new THREE.Color(h));
    for (let i = 0, j = 0; i < d.length; i += 2, j += 3) {
      dp[j] = d[i];
      dp[j + 1] = 3;
      dp[j + 2] = -d[i + 1];
      const c = ROOFS[Math.floor(r() * ROOFS.length)];
      dc[j] = c.r;
      dc[j + 1] = c.g;
      dc[j + 2] = c.b;
      ds[j / 3] = 0.009 + r() * 0.007; // a house's roof, 9 to 16 m across (km)
    }
    {
      // how built-up each 64 m of the city is, blurred into a soft map for the ground
      const N = URBAN_N;
      const grid = new Float32Array(N * N);
      const k = N / (2 * URBAN_R * 1000);
      for (let i = 0; i < d.length; i += 2) {
        const gx = Math.floor((d[i] / 1000 + URBAN_R) * k * 1000);
        const gz = Math.floor((-d[i + 1] / 1000 + URBAN_R) * k * 1000);
        if (gx >= 0 && gx < N && gz >= 0 && gz < N) grid[gz * N + gx] += 1;
      }
      // buildings drawn as footprints count too
      for (const name of ['near', 'tall']) {
        const data = part(name);
        for (let i = 0; i < data.length; ) {
          const n = data[i];
          const gx = Math.floor((data[i + 2] / 1000 + URBAN_R) * k * 1000);
          const gz = Math.floor((-data[i + 3] / 1000 + URBAN_R) * k * 1000);
          // tall buildings are mostly big ones: warehouses, malls, towers
          if (gx >= 0 && gx < N && gz >= 0 && gz < N) grid[gz * N + gx] += name === 'tall' ? 6 : 1;
          i += 2 + n * 2;
        }
      }
      const tmp = new Float32Array(N * N);
      const blur = (src: Float32Array, dst: Float32Array, R: number, dx: number, dy: number) => {
        for (let y = 0; y < N; y++)
          for (let x = 0; x < N; x++) {
            let sum = 0;
            for (let t = -R; t <= R; t++) {
              const xx = x + t * dx;
              const yy = y + t * dy;
              if (xx >= 0 && xx < N && yy >= 0 && yy < N) sum += src[yy * N + xx];
            }
            dst[y * N + x] = sum / (2 * R + 1);
          }
      };
      const wide = new Float32Array(N * N);
      const tmp2 = new Float32Array(N * N);
      for (let i = 0; i < N * N; i++) wide[i] = grid[i] > 0 ? 1 : 0;
      blur(wide, tmp2, 9, 1, 0);
      blur(tmp2, wide, 9, 0, 1);
      blur(grid, tmp, 2, 1, 0);
      blur(tmp, grid, 2, 0, 1);
      const px = urbanTex.image.data as Uint8Array;
      for (let i = 0; i < N * N; i++) {
        px[i * 2] = Math.min(255, Math.round(grid[i] * 60));
        px[i * 2 + 1] = Math.min(255, Math.round(wide[i] * 255));
      }
      urbanTex.needsUpdate = true;
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    dg.setAttribute('roof', new THREE.BufferAttribute(dc, 3));
    dg.setAttribute('span', new THREE.BufferAttribute(ds, 1));
    cityDots = new THREE.Points(dg, roofMat);
    cityDots.frustumCulled = false;
    street.add(cityDots);

    // the main streets of the whole city as lines; the streets round the landing spot at their real widths
    {
      const data = part('majorRoads');
      const pos: number[] = [];
      const rgb: number[] = [];
      const shade = ['', '#5b5d58', '#6d6f69', '#86867f'];
      for (let i = 0; i < data.length; ) {
        const n = data[i];
        col.set(shade[data[i + 1]] ?? shade[1]);
        for (let k = 0; k + 1 < n; k++) {
          pos.push(data[i + 2 + k * 2], 1, -data[i + 3 + k * 2], data[i + 4 + k * 2], 1, -data[i + 5 + k * 2]);
          rgb.push(col.r, col.g, col.b, col.r, col.g, col.b);
        }
        i += 2 + n * 2;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
      const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, fog: true }));
      lines.frustumCulled = false;
      street.add(lines);
    }
    {
      const data = part('nearRoads');
      const pos: number[] = [];
      for (let i = 0; i < data.length; ) {
        const n = data[i];
        const half = data[i + 1] / 2;
        for (let k = 0; k + 1 < n; k++) {
          const ax = data[i + 2 + k * 2];
          const az = -data[i + 3 + k * 2];
          const bx = data[i + 4 + k * 2];
          const bz = -data[i + 5 + k * 2];
          const len = Math.hypot(bx - ax, bz - az) || 1;
          const ux = (bx - ax) / len;
          const uz = (bz - az) / len;
          // a strip, run on by half its width at each end so that bends close up
          const x0 = ax - ux * half * 0.5;
          const z0 = az - uz * half * 0.5;
          const x1 = bx + ux * half * 0.5;
          const z1 = bz + uz * half * 0.5;
          const nx = -uz * half;
          const nz = ux * half;
          pos.push(x0 + nx, 0.03, z0 + nz, x0 - nx, 0.03, z0 - nz, x1 - nx, 0.03, z1 - nz, x0 + nx, 0.03, z0 + nz, x1 - nx, 0.03, z1 - nz, x1 + nx, 0.03, z1 + nz);
        }
        i += 2 + n * 2;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#3f4241', side: THREE.DoubleSide }));
      m.frustumCulled = false;
      street.add(m);
    }
    // rivers, creeks and lakes
    {
      const data = part('water');
      const pos: number[] = [];
      const ring: THREE.Vector2[] = [];
      for (let i = 0; i < data.length; ) {
        const n = data[i];
        ring.length = 0;
        for (let k = 0; k < n; k++) ring.push(new THREE.Vector2(data[i + 2 + k * 2], -data[i + 3 + k * 2]));
        i += 2 + n * 2;
        for (const t of THREE.ShapeUtils.triangulateShape(ring, [])) for (const v of t) pos.push(ring[v].x, 0.5, ring[v].y);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      // water under a storm sky: dark, holding a little of the cloud's light
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#3b4b4f', side: THREE.DoubleSide }));
      m.frustumCulled = false;
      street.add(m);
    }
    return meta.site as { lat: number; lon: number; street: string };
  }

  // house
  const HOUSE = { x: 0.8, z: -6.2, w: 9, d: 6, wall: 2.9, ridge: 2.3 };
  const roofMarks: THREE.InstancedMesh = (() => {
    const h = new THREE.Group();
    h.position.set(HOUSE.x, 0, HOUSE.z);
    street.add(h);
    addBox(h, HOUSE.w, HOUSE.wall, HOUSE.d, 0, HOUSE.wall / 2, 0, lam('#d8cfbf'));
    const ew = HOUSE.w / 2 + 0.4;
    const ed = HOUSE.d / 2 + 0.45;
    const y0 = HOUSE.wall;
    h.add(new THREE.Mesh(roofGeometry(HOUSE.w, HOUSE.d, HOUSE.wall, HOUSE.ridge), new THREE.MeshLambertMaterial({ color: '#3b3937', side: THREE.DoubleSide })));
    const fz = HOUSE.d / 2 + 0.02;
    addBox(h, 1, 2.1, 0.06, 0.2, 1.05, fz, lam('#2a2421'));
    // the lights are on: it is dark under the storm
    for (const x of [-2.9, 2.9]) addBox(h, 1.6, 1.2, 0.06, x, 1.65, fz, new THREE.MeshBasicMaterial({ color: '#f6c676' }));
    // bruises on the slope that faces the street, shown once the hail is big enough
    const n = 90;
    const marks = new THREE.InstancedMesh(new THREE.CircleGeometry(0.5, 10), new THREE.MeshBasicMaterial({ color: '#9a958b' }), n);
    const slope = new THREE.Vector3(0, ed, HOUSE.ridge).normalize(); // normal of the front slope
    q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), slope);
    const r = seeded(21);
    for (let i = 0; i < n; i++) {
      const t = 0.06 + r() * 0.88;
      v3.set((r() * 2 - 1) * (ew - 0.3), y0 + t * HOUSE.ridge, ed * (1 - t)).addScaledVector(slope, 0.015);
      marks.setMatrixAt(i, m4.compose(v3, q, s3.setScalar(0.07 + r() * 0.06)));
    }
    marks.count = 0;
    h.add(marks);
    return marks;
  })();
  // car, nose toward +x
  const car = new THREE.Group();
  car.position.set(CAR.x, 0, CAR.z);
  street.add(car);
  const paint = lam('#d0213c');
  addBox(car, 4.4, 0.62, 1.8, 0, 0.63, 0, paint);
  addBox(car, 2.3, 0.52, 1.62, -0.25, 1.2, 0, new THREE.MeshStandardMaterial({ color: '#1c262c', roughness: 0.15, metalness: 0.3 }));
  addBox(car, 2.36, 0.07, 1.68, -0.25, 1.495, 0, paint);
  for (const x of [-1.4, 1.4])
    for (const z of [-0.86, 0.86]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.22, 20), lam('#2c2a29'));
      w.rotation.x = Math.PI / 2;
      w.position.set(x, 0.33, z);
      car.add(w);
    }
  const carDents = (() => {
    const n = 70;
    const dents = new THREE.InstancedMesh(new THREE.CircleGeometry(0.5, 12), new THREE.MeshBasicMaterial({ color: '#4a0813' }), n);
    const r = seeded(31);
    q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    for (let i = 0; i < n; i++) {
      const x = -2.1 + r() * 4.2;
      const onRoof = x > -1.4 && x < 0.9;
      v3.set(x, onRoof ? 1.535 : 0.945, (r() * 2 - 1) * (onRoof ? 0.74 : 0.82));
      dents.setMatrixAt(i, m4.compose(v3, q, s3.setScalar(0.06 + r() * 0.05)));
    }
    dents.count = 0;
    car.add(dents);
    return dents;
  })();
  const cracks = (() => {
    // two starbursts on the windshield (the front face of the cabin)
    const r = seeded(41);
    const pts: number[] = [];
    const X = 0.905;
    for (const [cy, cz] of [
      [1.25, -0.3],
      [1.14, 0.42],
    ]) {
      for (let k = 0; k < 11; k++) {
        let a = (k / 11) * Math.PI * 2 + r() * 0.4;
        let y = cy;
        let z = cz;
        for (let seg = 0; seg < 4; seg++) {
          const len = 0.07 + r() * 0.1;
          const ny = Math.min(1.45, Math.max(0.96, y + Math.sin(a) * len));
          const nz = Math.min(0.8, Math.max(-0.8, z + Math.cos(a) * len));
          pts.push(X, y, z, X, ny, nz);
          y = ny;
          z = nz;
          a += (r() - 0.5) * 0.9;
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#e9f4f7' }));
    l.visible = false;
    car.add(l);
    return l;
  })();
  // a garden of canola
  const CROPS = 15 * 8;
  const stems = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 1, 0.05).translate(0, 0.5, 0), lam('#5f9a46'), CROPS);
  const blooms = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.15, 0), lam('#f5c21f'), CROPS);
  const crop = Array.from({ length: CROPS }, (_, i) => {
    const r = seeded(51 + i);
    return {
      x: -11.8 + (i % 15) * 0.47 + (r() - 0.5) * 0.14,
      z: -4.1 + Math.floor(i / 15) * 0.52 + (r() - 0.5) * 0.14,
      h: 0.8 + r() * 0.35,
      at: r(), // when in the shower it goes down
      lean: r() * Math.PI * 2,
    };
  });
  street.add(stems, blooms);
  const up = new THREE.Vector3(0, 1, 0);
  const e = new THREE.Euler();
  function drawCrops(hit: number) {
    for (let i = 0; i < CROPS; i++) {
      const c = crop[i];
      const k = Math.min(1, Math.max(0, (hit - c.at * 0.8) / 0.2));
      const tilt = k * 1.25;
      q.setFromEuler(e.set(Math.cos(c.lean) * tilt, 0, Math.sin(c.lean) * tilt));
      const h = c.h * (1 - 0.25 * k);
      stems.setMatrixAt(i, m4.compose(v3.set(c.x, 0.04, c.z), q, s3.set(1, h, 1)));
      v3.copy(up).applyQuaternion(q).multiplyScalar(h).add(s3.set(c.x, 0.04, c.z));
      blooms.setMatrixAt(i, m4.compose(v3, q, s3.setScalar(1 - 0.75 * k)));
    }
    stems.instanceMatrix.needsUpdate = true;
    blooms.instanceMatrix.needsUpdate = true;
  }
  drawCrops(0);

  // the shower that arrives with the stone
  const HAIL = 640;
  const hailMesh = new THREE.InstancedMesh(stoneGeo, new THREE.MeshStandardMaterial({ color: '#eef6fb', emissive: '#3a4e5a', roughness: 0.25 }), HAIL);
  hailMesh.count = 0;
  hailMesh.frustumCulled = false;
  street.add(hailMesh);
  const hail = Array.from({ length: HAIL }, (_, i) => {
    const r = seeded(77 + i);
    let x = 0;
    let z = 0;
    do {
      x = -13 + r() * 26;
      z = -3.4 + r() * 12;
    } while (Math.abs(x - CAR.x) < 2.5 && Math.abs(z - CAR.z) < 1.2);
    return { x, z, at: 0.5 + r() * 7, size: 0.55 + r() * 0.45, hop: 0.5 + r() * 0.8, dir: r() * Math.PI * 2 };
  });
  const SLANT = 0.3; // sideways drift per metre of fall: wind-driven hail
  function drawHail(t: number, dMm: number) {
    const rad = dMm / 2000;
    const v = terminalVelocity(dMm, 0);
    let n = 0;
    for (const h of hail) {
      const dtHit = t - h.at;
      const fallen = dtHit * v; // metres past the ground if nothing stopped it
      if (fallen < -30) continue;
      const r = rad * h.size;
      let x = h.x;
      let y = r;
      let z = h.z;
      if (fallen < 0) {
        y = r - fallen;
        x = h.x + fallen * SLANT;
      } else {
        // one small bounce, then it lies where it fell
        const b = Math.min(1, dtHit / 0.45);
        const hop = h.hop * Math.min(0.9, dMm / 40);
        y = r + 4 * hop * 0.5 * b * (1 - b);
        x = h.x + Math.cos(h.dir) * hop * b + SLANT * hop * b;
        z = h.z + Math.sin(h.dir) * hop * 0.6 * b;
      }
      hailMesh.setMatrixAt(n++, m4.compose(v3.set(x, y + 0.04, z), q.identity(), s3.setScalar(r)));
    }
    hailMesh.count = n;
    hailMesh.instanceMatrix.needsUpdate = true;
  }

  // rain and smaller hail, which the big stone overtakes on the way down and which keep falling on the street
  const STREAKS = 900;
  const streak = Array.from({ length: STREAKS }, (_, i) => {
    const r = seeded(131 + i);
    return { x: r() * 2 - 1, y: r() * 2 - 1, z: r() * 2 - 1, v: 7 + r() * r() * 20 };
  });
  const streakGeo = new THREE.BufferGeometry();
  const streakPos = new Float32Array(STREAKS * 6);
  streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
  const streakMat = new THREE.LineBasicMaterial({ color: '#b4c8d2', transparent: true, opacity: 0, fog: false, depthWrite: false });
  const streaks = new THREE.LineSegments(streakGeo, streakMat);
  streaks.frustumCulled = false;
  streaks.renderOrder = 3;
  scene.add(streaks);
  function drawStreaks(centre: THREE.Vector3, box: number, centreVy: number, dt: number) {
    const boxM = box / M;
    for (let i = 0; i < STREAKS; i++) {
      const p = streak[i];
      // each one falls at its own speed; what shows is its speed relative to the view
      p.y += ((-p.v - centreVy) * dt) / boxM;
      p.y = ((((p.y + 1) % 2) + 2) % 2) - 1;
      const len = box * (0.025 + (0.05 * p.v) / 27);
      const x = centre.x + p.x * box;
      const y = Math.max(0, centre.y + p.y * box);
      const z = centre.z + p.z * box;
      const j = i * 6;
      streakPos[j] = x;
      streakPos[j + 1] = y;
      streakPos[j + 2] = z;
      streakPos[j + 3] = x - len * SLANT;
      streakPos[j + 4] = y + len;
      streakPos[j + 5] = z;
    }
    streakGeo.attributes.position.needsUpdate = true;
  }
  const splash = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), new THREE.MeshBasicMaterial({ color: '#e9f4f7', transparent: true, opacity: 0, depthWrite: false }));
  splash.rotation.x = -Math.PI / 2;
  splash.position.y = 0.07;
  street.add(splash);

  // --- camera ----------------------------------------------------------------------------------------
  const cam = { target: STORM_TARGET.clone(), logDist: Math.log(40), az: 0, el: STORM_EL };
  let yaw = 0;
  let pitch = 0;
  let clock = 0;
  let first = true;
  let shift = 0;
  const want = new THREE.Vector3();
  // lightning: now and then a flash somewhere in the core
  const flashAt = cloudMat.uniforms.uFlashAt.value as THREE.Vector3;
  let flashT = -1;
  let nextFlash = 3;
  const flashRnd = seeded(5);
  const stormDist = () => 36 * Math.max(1, 1.55 / (width / height));

  function frame(f: Frame) {
    const s = f.stone;
    if (f.wPeak !== wDrawn) buildStreams(f.wPeak);
    if (f.flowDt > 0) moveGlints(f.wPeak, f.flowDt);
    clock += f.dt;

    // where the camera wants to be
    let dist = stormDist();
    let az = 0;
    let el = STORM_EL;
    const inRun = f.chapter !== 'intro' && f.chapter !== 'cost';
    if (f.chapter === 'intro') want.copy(STORM_TARGET);
    else if (f.chapter === 'cost') {
      // pulled back over north-east Calgary, the storm moving off above it
      want.set(SITE.x - 3, 1.2, SITE.z - 2);
      dist *= 0.62;
      az = -0.35;
      el = 0.42;
    } else if (s.phase === 'growing') {
      want.set(s.x, s.y, s.z).lerp(STORM_TARGET, 0.72);
      dist *= 0.92;
    } else {
      const k = Math.min(1, s.y / 4.5);
      const near = Math.min(1, s.y / 0.25);
      v3.set(s.x, s.y, s.z);
      want.copy(GROUND_TARGET).lerp(v3, near);
      if (k > 0.6) want.lerp(STORM_TARGET, (k - 0.6) * 1.2);
      dist = Math.exp(Math.log(GROUND_DIST) + (Math.log(dist * 0.85) - Math.log(GROUND_DIST)) * Math.pow(k, 0.7));
      az = 0.42 * (1 - k);
      el = STORM_EL + (0.7 - STORM_EL) * (1 - k) + 0.2 * Math.sin(Math.PI * Math.min(1, s.y / 3)) * (1 - k * 0.6);
    }
    const ease = first || f.still ? 1 : 1 - Math.exp(-f.dt * (f.chapter === 'cost' ? 1.1 : s.phase === 'falling' ? 5 : 2.2));
    shift += (f.shift - shift) * (first || f.still ? 1 : 1 - Math.exp(-f.dt * 2.4));
    first = false;
    cam.target.lerp(want, ease);
    cam.logDist += (Math.log(dist) - cam.logDist) * ease;
    cam.az += (az - cam.az) * ease;
    cam.el += (el - cam.el) * ease;
    const d = Math.exp(cam.logDist);
    const close = Math.min(1, Math.max(0, (Math.log(d) - Math.log(0.5)) / (Math.log(12) - Math.log(0.5)))); // 0 at the street, 1 at the storm
    const a = cam.az + (yaw * Math.PI) / 180 + (f.still ? 0 : Math.sin(clock * 0.16) * 0.05 * close);
    const b = Math.min(1.2, Math.max(0.02, cam.el + (pitch * Math.PI) / 180));
    camera.position.set(cam.target.x + d * Math.cos(b) * Math.sin(a), cam.target.y + d * Math.sin(b), cam.target.z + d * Math.cos(b) * Math.cos(a));
    camera.lookAt(cam.target);
    camera.near = d * 0.03;
    camera.far = d * 4 + 70;
    camera.setViewOffset(width, height, -shift, 0, width, height);
    camera.updateProjectionMatrix();
    sky.position.copy(camera.position);
    sky.scale.setScalar(camera.far * 0.9);
    camera.updateMatrixWorld();
    const fog = scene.fog as THREE.Fog;
    fog.near = d * 0.75;
    fog.far = d * 2.2 + 0.9 + camera.position.y * (1.2 + 4 * (1 - close));

    const pxPerKmAt1 = height / (2 * Math.tan((FOV * Math.PI) / 360)); // css px per km at 1 km away
    cloudMat.uniforms.uScale.value = pxPerKmAt1 * dpr;
    cloudMat.uniforms.uFade.value = 0.35 + 0.65 * close;
    glintMat.uniforms.uSize.value = 3.4 * dpr;
    roofMat.uniforms.uPx.value = pxPerKmAt1 * dpr;
    glintMat.uniforms.uFade.value = close;
    // the airflow belongs to the storm: it goes as the view closes in on the ground
    lineMat.opacity = Math.min(1, Math.max(0, (close - 0.3) / 0.35));
    if (streams) streams.visible = lineMat.opacity > 0.01;
    levelMat.opacity = 0.4 * close * (f.chapter === 'intro' ? 0.5 : 1);
    levelLines.visible = levelMat.opacity > 0.01;

    // lightning
    let flash = 0;
    if (!f.still && close > 0.3) {
      nextFlash -= f.dt;
      if (nextFlash < 0) {
        flashT = 0;
        nextFlash = 4 + flashRnd() * 9;
        const y = 3.5 + flashRnd() * 6.5;
        flashAt.set(coreX(y) + (flashRnd() - 0.3) * 4, y, (flashRnd() - 0.5) * 3);
      }
      if (flashT >= 0) {
        flashT += f.dt;
        // a stroke and its return, flickering
        flash = Math.max(0, 1 - flashT / 0.09) + 0.75 * Math.max(0, 1 - Math.abs(flashT - 0.2) / 0.07) + 0.4 * Math.max(0, 1 - Math.abs(flashT - 0.34) / 0.1);
        if (flashT > 0.6) flashT = -1;
      }
    }
    cloudMat.uniforms.uFlash.value = flash * close;
    skyMat.uniforms.uFlash.value = flash * close;

    // the stone: drawn far larger than life in the storm, at its true size on the street
    const showStone = inRun;
    stoneObj.visible = showStone;
    halo.visible = showStone && close > 0.05;
    if (showStone) {
      const trueR = (s.d / 2) * M * M;
      const toCam = v3.set(s.x, s.y, s.z).distanceTo(camera.position);
      const markerPx = 3 + (2 + s.d * 0.2) * close;
      const r = Math.max(trueR, (markerPx * toCam) / pxPerKmAt1);
      // a short bounce where it lands
      const hop = s.phase === 'landed' ? Math.min(1, f.impactT / 0.55) : 1;
      stoneObj.position.set(s.x, Math.max(s.y, r * 0.9) + 0.5 * M * Math.min(1, s.d / 35) * 4 * hop * (1 - hop), s.z);
      stoneObj.scale.setScalar(r);
      stoneObj.rotation.set(s.t * 0.011, s.t * 0.017, 0);
      stoneRim.scale.setScalar(1 + Math.max(1.2, markerPx * 0.11) / markerPx);
      halo.position.copy(stoneObj.position);
      halo.scale.setScalar(((markerPx * 4.5 + 22) * toCam) / pxPerKmAt1);
      halo.material.opacity = 0.85 * close;
      if (s.phase !== 'landed') trailTo(s);
    }
    trailMat.opacity = Math.min(1, Math.max(0, (close - 0.15) / 0.45));
    trail.visible = showStone && trailMat.opacity > 0.01;

    // what the shower does, by size
    const t = s.phase === 'landed' ? f.impactT : 0;
    const hit = Math.min(1, Math.max(0, (t - 0.7) / 6.5));
    const does = (key: string) => s.d >= DAMAGE.find((x) => x.key === key)!.mm;
    drawHail(s.phase === 'landed' ? t : -1e3, Math.max(4, s.d));
    drawCrops(does('crops') ? hit * Math.min(1, 0.35 + s.d / 40) : 0);
    carDents.count = does('cars') ? Math.floor(hit * 70 * Math.min(1, s.d / 45)) : 0;
    roofMarks.count = does('roofs') ? Math.floor(hit * 90 * Math.min(1, s.d / 50)) : 0;
    cracks.visible = does('glass') && hit > 0.45;

    const ring = s.phase === 'landed' ? f.impactT / 0.7 : 2;
    splash.visible = ring < 1;
    splash.scale.setScalar(0.15 + ring * 2.6);
    (splash.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.7 * (1 - ring));

    // rain and small hail: under the cloud on the way down, and on the street afterwards
    const wet = inRun && (s.phase === 'landed' || (s.phase === 'falling' && s.y < CLOUD_BASE + 0.8)) ? 1 : 0;
    streakMat.opacity += (wet * 0.6 - streakMat.opacity) * Math.min(1, f.dt * 3);
    streaks.visible = streakMat.opacity > 0.01;
    if (streaks.visible) drawStreaks(cam.target, Math.max(d * 0.8, 14 * M), s.phase === 'landed' ? 0 : s.vy, f.simDt);

    renderer.render(scene, camera);
  }

  return {
    levels,
    loadCity,
    resize(w: number, h: number, ratio: number) {
      width = w;
      height = h;
      dpr = ratio;
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      lineMat.resolution.set(w, h);
      trailMat.resolution.set(w, h);
    },
    frame,
    restart() {
      resetTrail();
      yaw = 0;
      pitch = 0;
    },
    drag(dx: number, dy: number) {
      yaw -= dx * 0.25;
      pitch = Math.max(-3, Math.min(35, pitch + dy * 0.18));
    },
    // scene point → css px in the canvas; z > 1 means behind the camera
    project(x: number, y: number, z: number, out: { x: number; y: number; ok: boolean }) {
      v3.set(x, y, z).project(camera);
      out.x = (v3.x * 0.5 + 0.5) * width;
      out.y = (-v3.y * 0.5 + 0.5) * height;
      out.ok = v3.z < 1 && v3.z > -1;
    },
    // 0 at the street, 1 out at the storm
    get wide() {
      return Math.min(1, Math.max(0, (cam.logDist - Math.log(0.5)) / (Math.log(12) - Math.log(0.5))));
    },
    dispose() {
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

export type Stage = ReturnType<typeof createStage>;
