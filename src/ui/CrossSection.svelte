<script lang="ts">
  // The stone cut in half: one band per layer of ice, drawn to scale. Clear bands are wet growth,
  // white bubbly bands are dry growth.
  import { CALGARY, type Ring } from '../lib/physics';

  let { rings, d }: { rings: Ring[]; d: number } = $props();

  // the frame holds Calgary's largest stone until this one outgrows it
  const half = $derived(Math.max(CALGARY.maxHailMm / 2 + 9, (d / 2) * 1.14));

  // a slightly lumpy outline; the lobes come in as the stone grows
  function outline(r: number): string {
    const lumps = 0.055 * Math.min(1, r / 9);
    let p = '';
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const k = 1 + lumps * (0.5 * Math.sin(3 * a + 0.7) + 0.32 * Math.sin(5 * a + 2.1) + 0.18 * Math.sin(8 * a + 4));
      p += `${i ? 'L' : 'M'}${(Math.cos(a) * r * k).toFixed(2)} ${(Math.sin(a) * r * k).toFixed(2)}`;
    }
    return p + 'Z';
  }
  const bands = $derived(
    rings
      .map((r) => ({ path: outline(r.r1), clear: r.clear }))
      .reverse(),
  );
  const px = $derived(half / 100); // one hundredth of the frame, for strokes and type
</script>

<svg viewBox="{-half} {-half} {half * 2} {half * 2}" role="img" aria-label="Cross-section of the hailstone, {d.toFixed(0)} mm across, {rings.length} layers">
  <defs>
    <pattern id="bubbles" width="2.6" height="2.6" patternUnits="userSpaceOnUse" patternTransform="rotate(28)">
      <circle cx="0.7" cy="0.8" r="0.26" fill="#c3d3e3" />
      <circle cx="2" cy="2.05" r="0.18" fill="#c3d3e3" />
    </pattern>
  </defs>

  <circle r={CALGARY.maxHailMm / 2} class="ref" stroke-width={px * 0.7} stroke-dasharray="{px * 2} {px * 2}" />
  <text y={-half + px * 9} font-size={px * 10} text-anchor="middle" class="reftext">Calgary's largest, {CALGARY.maxHailMm} mm</text>

  {#each bands as b, i (bands.length - i)}
    <path d={b.path} fill={b.clear ? '#a8c8ea' : '#f7fafd'} />
    {#if !b.clear}<path d={b.path} fill="url(#bubbles)" />{/if}
    <path d={b.path} fill="none" stroke={i === 0 ? '#0f0f0f' : 'rgba(18, 53, 120, 0.3)'} stroke-width={i === 0 ? px * 1.3 : px * 0.5} />
  {/each}

  <!-- 10 mm -->
  <g transform="translate({-half + px * 6} {half - px * 7})">
    <path d="M0 {-px * 1.6}V0H10V{-px * 1.6}" fill="none" stroke="#6b6866" stroke-width={px * 0.8} />
    <text x="5" y={-px * 2.6} font-size={px * 10} text-anchor="middle" class="reftext">10 mm</text>
  </g>
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    aspect-ratio: 1;
  }
  .ref {
    fill: none;
    stroke: var(--faint);
  }
  .reftext {
    fill: var(--mute);
    font-family: var(--f-ui);
    font-weight: 550;
  }
</style>
