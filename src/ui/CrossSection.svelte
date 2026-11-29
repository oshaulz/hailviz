<script lang="ts">
  // The stone cut in half, as a thin section held up to the light: one band per layer of ice, drawn to
  // scale. Clear bands (wet growth) are glassy and let the dark through; white bands (dry growth) are
  // milky with trapped air.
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
      <circle cx="0.7" cy="0.8" r="0.34" fill="#ffffff" opacity="0.9" />
      <circle cx="2" cy="2.05" r="0.22" fill="#ffffff" opacity="0.7" />
      <circle cx="1.9" cy="0.4" r="0.12" fill="#ffffff" opacity="0.6" />
    </pattern>
    <radialGradient id="glass" cx="0.38" cy="0.32" r="0.8">
      <stop offset="0" stop-color="#5d8aa6" />
      <stop offset="1" stop-color="#1d3443" />
    </radialGradient>
    <radialGradient id="milk" cx="0.38" cy="0.32" r="0.8">
      <stop offset="0" stop-color="#e6f1f6" />
      <stop offset="1" stop-color="#a9c1cf" />
    </radialGradient>
    <radialGradient id="light" r="0.5">
      <stop offset="0" stop-color="#f0a85a" stop-opacity="0.16" />
      <stop offset="1" stop-color="#f0a85a" stop-opacity="0" />
    </radialGradient>
  </defs>

  <circle r={half} fill="url(#light)" />

  <circle r={CALGARY.maxHailMm / 2} class="ref" stroke-width={px * 0.7} stroke-dasharray="{px * 2} {px * 2}" />
  <text y={-half + px * 9} font-size={px * 10} text-anchor="middle" class="reftext">Calgary's largest, {CALGARY.maxHailMm} mm</text>

  {#each bands as b, i (bands.length - i)}
    <path d={b.path} fill={b.clear ? 'url(#glass)' : 'url(#milk)'} />
    {#if !b.clear}<path d={b.path} fill="url(#bubbles)" opacity="0.55" />{/if}
    <path d={b.path} fill="none" stroke={i === 0 ? '#edf5f7' : 'rgba(237, 245, 247, 0.28)'} stroke-width={i === 0 ? px * 0.9 : px * 0.45} />
  {/each}

  <!-- 10 mm -->
  <g transform="translate({-half + px * 6} {half - px * 7})">
    <path d="M0 {-px * 1.6}V0H10V{-px * 1.6}" fill="none" stroke="#8b9b9f" stroke-width={px * 0.8} />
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
