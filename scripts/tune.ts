// Runs the hailstone model headless across the whole updraft slider and prints what happens, to check
// that the Calgary run ends near the largest stone found and that every run ends sensibly.
//   bun scripts/tune.ts
import { DT, W_CALGARY, W_CEILING, W_MAX, W_MIN, heldDiameterMm, newStone, sizeClass, step, terminalVelocity } from '../src/lib/physics';

function run(w: number) {
  const s = newStone();
  let minY = s.y;
  let n = 0;
  while (s.phase !== 'landed' && n++ < 4e5) {
    step(s, w, DT);
    if (s.phase === 'growing') minY = Math.min(minY, s.y);
  }
  return { s, minY };
}

console.log(`parcel ceiling ${W_CEILING.toFixed(1)} m/s, Calgary run ${W_CALGARY} m/s, holds ${heldDiameterMm(W_CALGARY).toFixed(1)} mm`);
console.log(' w   final  class            release(min) land(min) passes rings  top  lowest  v_ground');
for (let w = W_MIN; w <= W_MAX; w += w < 26 || w === 43 ? 1 : 3) {
  const { s, minY } = run(w);
  console.log(
    `${String(w).padStart(3)} ${s.d.toFixed(1).padStart(6)}  ${sizeClass(s.d).padEnd(15)} ${((s.releasedAt?.t ?? 0) / 60).toFixed(1).padStart(8)} ${(s.t / 60).toFixed(1).padStart(9)} ${String(s.passes).padStart(6)} ${String(s.rings.length).padStart(5)} ${s.top.toFixed(1).padStart(5)} ${minY.toFixed(1).padStart(6)} ${terminalVelocity(s.d, 0).toFixed(1).padStart(8)}`,
  );
}
const { s } = run(W_CALGARY);
console.log('rings (mm):', s.rings.map((r) => `${r.r0.toFixed(1)}-${r.r1.toFixed(1)}${r.clear ? 'c' : 'w'}`).join(' '));
