// The numbers behind the piece, and the model that moves the hailstone.
//
// Every constant is tagged:
//   [observed]  reported for the 5 August 2024 Calgary hailstorm (source in SOURCES below)
//   [physical]  a physical constant or a standard textbook value
//   [modelled]  chosen for this piece; plausible, but not a measurement of that storm
//
// Distances are km in the scene (x downshear, y up from the ground, z toward the viewer) and SI
// inside the formulas.

export const SOURCES = {
  nhp: 'https://news.westernu.ca/2024/08/northern-hail-project-calgary-2024/',
  ecss87: 'https://meetingorganizer.copernicus.org/ECSS2025/ECSS2025-87.html',
  ecss242: 'https://meetingorganizer.copernicus.org/ECSS2025/ECSS2025-242.html',
  city: 'https://data.calgary.ca/Base-Maps/3D-Buildings-Citywide/cchr-krqg',
  twn: 'https://www.theweathernetwork.com/en/news/weather/severe/august-5-2024-calgary-hailstorm-was-one-of-canadas-costliest-disasters',
};

// --- The storm, as reported -------------------------------------------------------------------------
export const CALGARY = {
  date: 'August 5, 2024',
  maxHailMm: 52, // [observed] largest stone found along the track (ecss87)
  capeJkg: 1200, // [observed] surface-based CAPE, ERA5 (ecss87)
  shearMs: 20, // [observed] 0-6 km bulk shear, ERA5 (ecss87)
  swathKm: [120, 12] as const, // [observed] damage swath, more than 120 km long and 12 km wide (nhp)
  insuredLossCad: 3.25e9, // [observed] insured loss (ecss87, ecss242)
  claims: 130_000, // [observed] "more than 130,000 claims", IBC a month on (twn)
  buildings: 35_000, // [observed] NHP initial survey estimate (twn)
  overCalgary: '7:45 to 8:30 pm MT', // [observed] (nhp)
};

// --- Physics ---------------------------------------------------------------------------------------
export const G = 9.81; // [physical] m/s²
export const RHO_ICE = 900; // [physical] kg/m³, solid hail ice
export const CD = 0.6; // [physical] drag coefficient of a rough sphere, the usual textbook value for hail
export const RHO_AIR_SFC = 1.07; // [physical] kg/m³ at Calgary's elevation (about 1,080 m above sea level)
export const SCALE_HEIGHT = 8.5; // [physical] km, density falls by e over this height

export const T_SFC = 24; // [modelled] °C at the ground
export const LAPSE = 7; // [modelled] °C per km
export const CLOUD_BASE = 1.8; // [modelled] km above ground
export const CLOUD_TOP = 12.2; // [modelled] km above ground
export const PEAK_LEVEL = 6.5; // [modelled] km, where the updraft is strongest

// The parcel-theory ceiling on updraft speed: all of the CAPE turned into motion, w = √(2·CAPE).
export const W_CEILING = Math.sqrt(2 * CALGARY.capeJkg); // 49 m/s

// [modelled] The peak updraft for the Calgary run. No source reports one; this is the speed that holds
// a stone until it is about as large as the largest one found (52 mm). scripts/tune.ts checks it.
export const W_CALGARY = 43;
export const W_MIN = 19; // below this the model's updraft cannot lift the embryo from where it starts
export const W_MAX = 55;

export const EMBRYO_MM = 5; // [modelled] a graupel embryo
const LWC0 = 0.003; // [modelled] kg/m³ of supercooled cloud water in the core (3 g/m³)
const COLLECT = 0.85; // [modelled] collection efficiency
const CORE_R = 2.0; // [modelled] km, e-folding radius of the updraft
const WET_ABOVE_C = -20; // [modelled] warmer than this the stone grows wet (clear ice), colder dry (white ice)

export const airDensity = (yKm: number) => RHO_AIR_SFC * Math.exp(-Math.max(0, yKm) / SCALE_HEIGHT);
export const tempC = (yKm: number) => T_SFC - LAPSE * yKm;
export const levelOfTemp = (c: number) => (T_SFC - c) / LAPSE;

// Terminal velocity of a sphere of ice: weight = drag  →  v = √(4·g·D·ρice / (3·Cd·ρair)).
export function terminalVelocity(dMm: number, yKm: number): number {
  return Math.sqrt((4 * G * (dMm / 1000) * RHO_ICE) / (3 * CD * airDensity(yKm)));
}
export const massKg = (dMm: number) => (RHO_ICE * Math.PI * (dMm / 1000) ** 3) / 6;
// Kinetic energy on reaching the ground, joules.
export const impactEnergy = (dMm: number) => 0.5 * massKg(dMm) * terminalVelocity(dMm, 0) ** 2;
// The largest stone a given peak updraft can hold at the level where it peaks.
export const heldDiameterMm = (w: number) => ((3 * CD * airDensity(PEAK_LEVEL) * w * w) / (4 * G * RHO_ICE)) * 1000;

// Size classes: the reference objects forecasters and spotters use, at the objects' real diameters
// (Royal Canadian Mint coin specifications; regulation balls).
export const CLASSES: { mm: number; name: string }[] = [
  { mm: 0, name: 'graupel' },
  { mm: 6, name: 'pea' },
  { mm: 18, name: 'dime' },
  { mm: 21, name: 'nickel' },
  { mm: 24, name: 'quarter' },
  { mm: 26.5, name: 'loonie' },
  { mm: 28, name: 'toonie' },
  { mm: 40, name: 'ping-pong ball' },
  { mm: 43, name: 'golf ball' },
  { mm: 50, name: 'hen egg' },
  { mm: 65, name: 'tennis ball' },
  { mm: 73, name: 'baseball' },
];
export function sizeClass(dMm: number): string {
  let name = CLASSES[0].name;
  for (const c of CLASSES) if (dMm >= c.mm) name = c.name;
  return name;
}
export const SEVERE_MM = 20; // Environment Canada calls a storm severe at nickel-size hail, about 2 cm

// What a stone of a given size typically damages. These are rule-of-thumb thresholds from insurance
// and roofing practice, not sharp limits: wind-driven hail, as in Calgary, does damage at smaller sizes.
export const DAMAGE: { mm: number; key: 'crops' | 'cars' | 'roofs' | 'glass'; what: string }[] = [
  { mm: 6, key: 'crops', what: 'Crops and gardens shredded' },
  { mm: 25, key: 'cars', what: 'Car panels dented, siding cracked' },
  { mm: 32, key: 'roofs', what: 'Roof shingles bruised or punctured' },
  { mm: 45, key: 'glass', what: 'Windshields and skylights broken' },
];

// --- The storm's air -----------------------------------------------------------------------------------

// The updraft leans downshear with height.
export const coreX = (y: number) => 0.14 * (y - 4);

// Shape of the updraft with height: nothing at the ground, 1 at PEAK_LEVEL, nothing at the top.
export function updraftProfile(y: number): number {
  if (y <= 0 || y >= CLOUD_TOP + 0.6) return 0;
  const s = y < PEAK_LEVEL ? (0.5 * y) / PEAK_LEVEL : 0.5 + (0.5 * (y - PEAK_LEVEL)) / (CLOUD_TOP + 0.6 - PEAK_LEVEL);
  return Math.sin(Math.PI * s);
}
// Vertical air speed (m/s) at distance r (km) from the core axis and height y (km).
export function updraft(wPeak: number, r: number, y: number): number {
  return wPeak * updraftProfile(y) * Math.exp(-((r / CORE_R) ** 2));
}
// Radial air speed (m/s, + outward): the storm draws air in below mid-levels and throws it out aloft.
const TURN_LEVEL = 6.2;
const DRAWN_TURN = 8.4;
const RAD_A = 8; // [modelled] m/s
const RAD_B = 0.6; // [modelled] and this much more per m/s of updraft
export function radial(wPeak: number, r: number, y: number, turn = TURN_LEVEL): number {
  const u = RAD_A + wPeak * RAD_B;
  const k = Math.tanh((y - turn) / 1.1);
  if (k < 0) return k * u * Math.min(1, r / 1.2); // inflow, steady out to the edge
  const q = r / 2.2;
  return k * u * q * Math.exp(1 - q) * (r > 4.2 ? Math.max(0, 1 - (r - 4.2) / 1.2) : 1);
}
// How fast the air turns about the core (rad/s): a mesocyclone.
export const swirl = (r: number) => 0.0042 * Math.exp(-r / 5);

// A flow field for drawing the storm's streamlines (km-ish units per unit time; only its direction
// and sign matter). Same pieces as above, written in x, y, z.
export function flow(wPeak: number, x: number, y: number, z: number): [number, number, number] {
  const dx = x - coreX(y);
  const r = Math.hypot(dx, z) || 1e-6;
  const w = updraft(wPeak, r, y);
  // past the edge of the updraft the outflow keeps spreading (the stone never gets out there)
  // drawn a little taller than the stone feels it, so the lines carry on up into the anvil
  const ur = radial(wPeak, r, y, DRAWN_TURN) + (y > DRAWN_TURN && r > 2.4 ? 5 + wPeak * 0.12 : 0);
  const om = swirl(r) * 1000 * 0.6;
  // aloft the outflow is swept downshear into the anvil
  const anvil = y > 9 ? (wPeak * 0.6 * (y - 9)) / 3 : 0;
  // rain-cooled air sinks on the forward flank
  const down = -9 * Math.exp(-(((x - 5.5) / 1.8) ** 2) - (z / 2.5) ** 2) * Math.max(0, 1 - y / 6);
  return [(ur * dx) / r - om * z + anvil, w + down, (ur * z) / r + om * dx];
}

// --- The hailstone -------------------------------------------------------------------------------------

export interface Ring {
  r0: number; // mm from the centre
  r1: number;
  clear: boolean; // wet growth (clear ice) or dry growth (white, bubbly ice)
}
export type Phase = 'growing' | 'falling' | 'landed';

export interface Stone {
  t: number; // seconds since the embryo entered the updraft
  r: number; // km from the core axis
  th: number; // angle about it
  x: number;
  y: number;
  z: number;
  d: number; // mm
  vy: number; // m/s, + up
  w: number; // air's vertical speed where the stone is, m/s
  phase: Phase;
  passes: number; // trips up through the cloud so far
  rings: Ring[];
  releasedAt: { t: number; d: number; y: number } | null;
  top: number; // highest point reached, km
}

// Where the stone comes down: the foreground street.
export const SITE = { x: 1.9, z: 1.3 };

export function newStone(): Stone {
  const s: Stone = {
    t: 0,
    r: 2.4,
    th: 2.5,
    x: 0,
    y: 3.7,
    z: 0,
    d: EMBRYO_MM,
    vy: 0,
    w: 0,
    phase: 'growing',
    passes: 0,
    rings: [{ r0: 0, r1: EMBRYO_MM / 2, clear: false }],
    releasedAt: null,
    top: 3.7,
  };
  place(s);
  return s;
}
function place(s: Stone) {
  s.x = coreX(s.y) + s.r * Math.cos(s.th);
  s.z = s.r * Math.sin(s.th);
}

const MAX_T = 3600;
const EXIT_MS = 18; // [modelled] m/s, how fast a released stone leaves the core sideways

// Advance the stone by dt seconds (use a fixed dt: the run is then identical every time).
export function step(s: Stone, wPeak: number, dt: number) {
  if (s.phase === 'landed') return;
  const vt = terminalVelocity(s.d, s.y);
  const w = updraft(wPeak, s.r, s.y);
  const vyPrev = s.vy;
  s.w = w;
  s.vy = w - vt;

  // The rule: the stone is let go once its terminal velocity, at the level where the updraft is
  // strongest, exceeds that strongest updraft. Nothing in the storm can lift it after that.
  if (s.phase === 'growing' && (terminalVelocity(s.d, PEAK_LEVEL) > wPeak || s.t > MAX_T || s.y < CLOUD_BASE * 0.6)) {
    s.phase = 'falling';
    s.releasedAt = { t: s.t, d: s.d, y: s.y };
  }

  if (s.phase === 'growing') {
    if (vyPrev <= 0 && s.vy > 0) s.passes++;
    s.r = Math.min(5.2, Math.max(0.12, s.r + (radial(wPeak, s.r, s.y) * dt) / 1000));
    s.th += swirl(s.r) * dt;
    s.y += (s.vy * dt) / 1000;
    place(s);
  } else {
    // falling: it leaves the core and comes down over the street
    s.vy = Math.min(s.vy, -0.3 * vt);
    const fall = (-s.vy * dt) / 1000;
    const gap = Math.hypot(SITE.x - s.x, SITE.z - s.z);
    const k = gap < 1e-4 ? 1 : Math.min(1, Math.max((EXIT_MS * dt) / 1000 / gap, (fall / Math.max(s.y, 0.05)) * 1.6));
    s.x += (SITE.x - s.x) * k;
    s.z += (SITE.z - s.z) * k;
    s.r = Math.hypot(s.x - coreX(s.y), s.z);
    s.y -= fall;
  }
  s.top = Math.max(s.top, s.y);

  // growth: sweeping up supercooled cloud water. dD/dt = E·LWC·v / (2·ρice)
  const T = tempC(s.y);
  if (s.y > CLOUD_BASE && s.y < CLOUD_TOP && T < 0) {
    const cold = Math.min(1, Math.max(0, (T + 40) / 18));
    const lwc = LWC0 * cold * Math.exp(-((s.r / 2.6) ** 2));
    const grow = ((COLLECT * lwc * vt) / (2 * RHO_ICE)) * dt * 1000; // mm
    if (grow > 0) {
      s.d += grow;
      const clear = T > WET_ABOVE_C;
      let last = s.rings[s.rings.length - 1];
      if (last.clear !== clear && s.rings.length > 1 && last.r1 - last.r0 < 0.5) {
        // too thin to count as a layer: fold it into the one beneath
        s.rings.pop();
        s.rings[s.rings.length - 1].r1 = last.r1;
        last = s.rings[s.rings.length - 1];
      }
      if (last.clear === clear) last.r1 = s.d / 2;
      else s.rings.push({ r0: last.r1, r1: s.d / 2, clear });
    }
  }

  s.t += dt;
  if (s.y <= 0) {
    s.y = 0;
    s.phase = 'landed';
  }
}

export const DT = 0.25; // s, the fixed model step
