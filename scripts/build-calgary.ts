// Bakes the ground under the storm from the City of Calgary's open data (data.calgary.ca):
//   3D Buildings - Citywide (cchr-krqg): every footprint, with ground and rooftop elevations
//   Street Centreline (4dx8-rtm5), Hydrology (47bt-eefd)
// into public/data/calgary.json + calgary.bin, in metres east and north of the street the stone
// lands on. Downloads are cached in scripts/.cache/.
//   bun scripts/build-calgary.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const API = 'https://data.calgary.ca/resource';
const CACHE = new URL('./.cache/', import.meta.url).pathname;
const OUT = new URL('../public/data/', import.meta.url).pathname;
mkdirSync(CACHE, { recursive: true });
mkdirSync(OUT, { recursive: true });

// Where to look for a street: Skyview Ranch, in the north-east of the city, under the storm's track.
const AROUND = { lat: 51.158, lon: -113.955 };
const NEAR_M = 900; // every building inside this radius is kept, footprint and height
const TALL_M = 12; // beyond it, only buildings at least this tall keep their footprint
const REACH_M = 21000; // nothing farther than this from the street is kept
const MAX_H = 260; // the tallest building in Calgary is 247 m; anything above this is a bad record
// where the house in the picture stands, relative to the landing spot (east, north), and how far
// north of the street's centreline it should be
const HERO = { e: 0.8, n: 6.2, back: 10.6 };

async function get(name: string, url: string, params: Record<string, string>): Promise<string> {
  const file = `${CACHE}${name}`;
  if (existsSync(file)) return readFileSync(file, 'utf8');
  const q = new URLSearchParams(params).toString();
  for (let tries = 0; ; tries++) {
    const res = await fetch(`${url}?${q}`);
    if (res.ok) {
      const text = await res.text();
      writeFileSync(file, text);
      return text;
    }
    if (tries > 3) throw new Error(`${res.status} ${url}?${q}`);
    await new Promise((r) => setTimeout(r, 2000 * (tries + 1)));
  }
}
async function pages<T>(name: string, id: string, params: Record<string, string>, size = 20000): Promise<T[]> {
  const all: T[] = [];
  for (let off = 0; ; off += size) {
    const rows = JSON.parse(await get(`${name}-${off}.json`, `${API}/${id}.json`, { ...params, $limit: String(size), $offset: String(off) })) as T[];
    all.push(...rows);
    process.stdout.write(`\r${name}: ${all.length}   `);
    if (rows.length < size) break;
  }
  process.stdout.write('\n');
  return all;
}

// The city's own grid: NAD83 3TM, central meridian 114°W (transverse Mercator, scale 0.9999).
function tm(lon: number, lat: number): [number, number] {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const k0 = 0.9999;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const p = (lat * Math.PI) / 180;
  const sp = Math.sin(p);
  const cp = Math.cos(p);
  const N = a / Math.sqrt(1 - e2 * sp * sp);
  const T = (sp / cp) ** 2;
  const C = ep2 * cp * cp;
  const A = (((lon + 114) * Math.PI) / 180) * cp;
  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * p -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * p) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * p) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * p));
  const x = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120);
  const y = k0 * (M + N * (sp / cp) * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));
  return [x, y];
}

type Pt = [number, number];
// Douglas-Peucker, tolerance in metres
function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [ax, ay] = pts[i];
    const [bx, by] = pts[j];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    let worst = 0;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((bx - ax) * (ay - pts[k][1]) - (ax - pts[k][0]) * (by - ay)) / len;
      if (d > worst) {
        worst = d;
        at = k;
      }
    }
    if (worst > tol && at > 0) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}
const centroid = (r: Pt[]): Pt => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];

interface Building {
  polygon: { type: string; coordinates: number[][][] };
  grd_elev_min_z: string;
  rooftop_elev_z: string;
  struct_id: string;
}
interface Road {
  line: { coordinates: number[][][] };
  ctp_class: string;
  full_name?: string;
  built_status?: string;
}
const height = (b: { grd_elev_min_z: string; rooftop_elev_z: string }) => +b.rooftop_elev_z - +b.grd_elev_min_z;
const outer = (b: Building): Pt[] => b.polygon.coordinates[0].slice(0, -1).map(([lon, lat]) => tm(lon, lat));

// --- 1. find the street -------------------------------------------------------------------------------
const circle = (field: string, m: number) => `within_circle(${field}, ${AROUND.lat}, ${AROUND.lon}, ${m})`;
const scout = await pages<Building>('scout-buildings', 'cchr-krqg', { $where: circle('polygon', 450), $order: 'struct_id' });
const scoutRoads = await pages<Road>('scout-roads', '4dx8-rtm5', { $where: circle('line', 500), $order: 'segment_id' });
let best: { score: number; site: Pt; id: string; street: string } | null = null;
const [ax, ay] = tm(AROUND.lon, AROUND.lat);
for (const b of scout) {
  const h = height(b);
  if (!(h > 5 && h < 11)) continue; // a house
  const [cx, cy] = centroid(outer(b));
  for (const r of scoutRoads) {
    if (r.ctp_class !== 'Residential Street') continue;
    for (const part of r.line.coordinates) {
      const pts = part.map(([lon, lat]) => tm(lon, lat));
      for (let i = 0; i + 1 < pts.length; i++) {
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[i + 1];
        const slope = Math.abs(Math.atan2(y1 - y0, x1 - x0));
        const offEW = Math.min(slope, Math.PI - slope);
        if (offEW > 0.07 || cx < Math.min(x0, x1) || cx > Math.max(x0, x1)) continue;
        const yRoad = y0 + ((cx - x0) / (x1 - x0)) * (y1 - y0);
        const back = cy - yRoad; // the house must be north of the street, facing it
        const score = Math.abs(back - HERO.back) * 3 + offEW * 60 + Math.hypot(cx - ax, cy - ay) / 200;
        if (back > 0 && (!best || score < best.score)) best = { score, site: [cx - HERO.e, yRoad + HERO.back - HERO.n], id: b.struct_id, street: r.full_name ?? '' };
      }
    }
  }
}
if (!best) throw new Error('no east-west residential street with a house on its north side near the search point');
const [sx, sy] = best.site;
// back to latitude and longitude, by stepping from the search point (the grid is square to well under a metre here)
const siteLat = AROUND.lat + (sy - ay) / 111_250;
const siteLon = AROUND.lon + (sx - ax) / (111_320 * Math.cos((AROUND.lat * Math.PI) / 180));
console.log(`street: ${best.street}  (${siteLat.toFixed(5)}, ${siteLon.toFixed(5)}), house ${best.id} becomes the one in the picture`);
const local = (p: Pt): Pt => [p[0] - sx, p[1] - sy];

// --- 2. buildings ---------------------------------------------------------------------------------------
const nearRows = await pages<Building>('near-buildings', 'cchr-krqg', {
  $where: `within_circle(polygon, ${siteLat.toFixed(6)}, ${siteLon.toFixed(6)}, ${NEAR_M})`,
  $order: 'struct_id',
});
const tallRows = await pages<Building>('tall-buildings', 'cchr-krqg', {
  $where: `(rooftop_elev_z::number - grd_elev_min_z::number) >= ${TALL_M}`,
  $order: 'struct_id',
});
const packBuildings = (rows: Building[], tol: number, skip: (c: Pt, id: string) => boolean) => {
  const out: number[] = [];
  let n = 0;
  for (const b of rows) {
    const h = height(b);
    if (!(h > 1.5 && h < MAX_H) || b.polygon.type !== 'Polygon') continue;
    const ring = simplify(outer(b).map(local), tol);
    const c = centroid(ring);
    if (ring.length < 3 || Math.hypot(c[0], c[1]) > REACH_M || skip(c, b.struct_id)) continue;
    out.push(ring.length, h, ...ring.flat());
    n++;
  }
  return { data: out, n };
};
const near = packBuildings(nearRows, 0.25, (_, id) => id === best!.id);
const nearIds = new Set(nearRows.map((b) => b.struct_id));
const tall = packBuildings(tallRows, 0.8, (_, id) => nearIds.has(id));

// every building in the city, as a point: the fabric of the city seen from far off
const dots: number[] = [];
for (let off = 0; ; off += 100000) {
  const csv = await get(`dots-${off}.csv`, `${API}/cchr-krqg.csv`, {
    $select: 'rooftop_elev_x,rooftop_elev_y',
    $order: 'struct_id',
    $limit: '100000',
    $offset: String(off),
  });
  const lines = csv.trim().split('\n').slice(1);
  for (const l of lines) {
    const [x, y] = l.replaceAll('"', '').split(',').map(Number);
    const dx = x - sx;
    const dy = y - sy;
    if (Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) < REACH_M && Math.hypot(dx, dy) > NEAR_M * 0.9) dots.push(Math.round(dx), Math.round(dy));
  }
  process.stdout.write(`\rdots: ${dots.length / 2}   `);
  if (lines.length < 100000) break;
}
process.stdout.write('\n');

// --- 3. streets -----------------------------------------------------------------------------------------
const MAJOR: Record<string, number> = {
  'Skeletal Road': 3,
  'Arterial Street': 2,
  'Industrial Arterial': 2,
  'Urban Boulevard': 2,
  Parkway: 2,
  'Neighbourhood Boulevard': 2,
  'Local Arterial': 2,
  'Primary Collector': 1,
  Collector: 1,
  'Activity Center Street': 1,
};
const WIDTH: Record<string, number> = { 'Residential Street': 8.5, 'Lanes (Alleys)': 5, Collector: 11, 'Primary Collector': 12, 'Arterial Street': 20, 'Skeletal Road': 26 };
const majorRows = await pages<Road>('major-roads', '4dx8-rtm5', { $select: 'line,ctp_class', $where: `ctp_class in (${Object.keys(MAJOR).map((c) => `'${c}'`).join(',')})`, $order: 'segment_id' });
const nearRoadRows = await pages<Road>('near-roads', '4dx8-rtm5', {
  $select: 'line,ctp_class,built_status',
  $where: `within_circle(line, ${siteLat.toFixed(6)}, ${siteLon.toFixed(6)}, ${NEAR_M + 300})`,
  $order: 'segment_id',
});
const packRoads = (rows: Road[], tol: number, value: (r: Road) => number) => {
  const out: number[] = [];
  for (const r of rows) {
    if (!r.line || r.ctp_class === 'PedestrianBridge') continue;
    for (const part of r.line.coordinates) {
      const pts = simplify(part.map(([lon, lat]) => local(tm(lon, lat))), tol);
      if (pts.length < 2 || Math.hypot(pts[0][0], pts[0][1]) > REACH_M) continue;
      out.push(pts.length, value(r), ...pts.flat());
    }
  }
  return out;
};
const majorRoads = packRoads(majorRows, 6, (r) => MAJOR[r.ctp_class] ?? 1);
const nearRoads = packRoads(nearRoadRows, 0.3, (r) => WIDTH[r.ctp_class] ?? 9);

// --- 4. water -------------------------------------------------------------------------------------------
const waterRows = await pages<{ multipolygon: { coordinates: number[][][][] }; feature_type: string; perimeter: string }>('water', '47bt-eefd', {
  $where: `feature_type = 'water course' OR perimeter > 1500`,
  $order: 'perimeter DESC',
});
const water: number[] = [];
for (const w of waterRows)
  for (const poly of w.multipolygon?.coordinates ?? []) {
    const ring = simplify(
      poly[0].slice(0, -1).map(([lon, lat]) => local(tm(lon, lat))),
      5,
    );
    if (ring.length >= 3 && Math.hypot(ring[0][0], ring[0][1]) < REACH_M) water.push(ring.length, 0, ...ring.flat());
  }

// --- write ------------------------------------------------------------------------------------------------
const floats = [near.data, tall.data, majorRoads, nearRoads, water];
const names = ['near', 'tall', 'majorRoads', 'nearRoads', 'water'];
const sections: Record<string, [number, number]> = {};
let at = 0;
for (let i = 0; i < floats.length; i++) {
  sections[names[i]] = [at, floats[i].length];
  at += floats[i].length;
}
const f32 = new Float32Array(at);
floats.forEach((d, i) => f32.set(d, sections[names[i]][0]));
const i16 = Int16Array.from(dots);
const bin = new Uint8Array(f32.byteLength + i16.byteLength);
bin.set(new Uint8Array(f32.buffer), 0);
bin.set(new Uint8Array(i16.buffer), f32.byteLength);
writeFileSync(`${OUT}calgary.bin`, bin);
writeFileSync(
  `${OUT}calgary.json`,
  JSON.stringify({
    source: 'City of Calgary Open Data: 3D Buildings - Citywide, Street Centreline, Hydrology (Open Government Licence - City of Calgary)',
    site: { lat: +siteLat.toFixed(5), lon: +siteLon.toFixed(5), street: best.street },
    sections, // offsets and lengths in float32s; each record is [points, value, x0, y0, x1, y1, …] in metres east, north
    dots: [f32.byteLength, i16.length], // byte offset and count of int16s: x, y pairs in metres
    counts: { near: near.n, tall: tall.n, dots: dots.length / 2 },
  }),
);
console.log(`near ${near.n}, tall ${tall.n}, dots ${dots.length / 2}, bin ${(bin.byteLength / 1e6).toFixed(2)} MB`);
