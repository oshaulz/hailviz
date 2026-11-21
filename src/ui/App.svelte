<script lang="ts">
  // The life of a hailstone. One stage, four chapters: the storm, the stone's trips through it, the
  // street it lands on, and what the storm cost. The model runs at a fixed step, so every run with
  // the same updraft is the same run.
  import { onMount } from 'svelte';
  import { LABEL_X, createStage, rampCss, type Chapter, type Stage } from '../scene/stage';
  import {
    CALGARY,
    CLOUD_BASE,
    DAMAGE,
    DT,
    EMBRYO_MM,
    PEAK_LEVEL,
    SOURCES,
    W_CALGARY,
    W_CEILING,
    W_MAX,
    W_MIN,
    heldDiameterMm,
    impactEnergy,
    newStone,
    sizeClass,
    step,
    tempC,
    terminalVelocity,
    type Phase,
    type Ring,
  } from '../lib/physics';
  import { reducedMotion } from '../lib/util';
  import CrossSection from './CrossSection.svelte';

  const RATE = 32; // storm seconds per second of watching
  const DESCENT_RATE = 5; // slower once the stone is out of the cloud, to watch it come down

  let wrap: HTMLElement;
  let canvas: HTMLCanvasElement;
  let tag: HTMLDivElement;
  let levelEls: HTMLDivElement[] = $state([]);
  let stage: Stage | null = null;

  let chapter = $state<Chapter>('intro');
  let playing = $state(true);
  let fast = $state(false);
  let wPeak = $state(W_CALGARY);
  let grabbing = $state(false);
  let ready = $state(false);
  let place = $state(''); // the street the stone lands on, from the city's data

  let stone = newStone();
  let impactT = 0;
  // what the page shows of the stone, refreshed every frame
  let hud = $state({
    t: 0,
    d: EMBRYO_MM,
    y: stone.y,
    vy: 0,
    phase: 'growing' as Phase,
    rings: [] as Ring[],
    releasedD: 0,
    hit: 0,
  });

  // intro | growing | falling (still in the cloud) | descent (below it) | landed | impact | cost
  const scene = $derived(chapter !== 'run' ? chapter : hud.phase === 'falling' && hud.y < CLOUD_BASE ? 'descent' : hud.phase);
  const vtPeak = $derived(terminalVelocity(hud.d, PEAK_LEVEL));
  const vGround = $derived(terminalVelocity(hud.d, 0));
  const held = $derived(heldDiameterMm(wPeak));
  const neverRose = $derived(hud.releasedD > 0 && hud.releasedD < EMBRYO_MM + 0.5);
  const fmtTime = (t: number) => `${Math.floor(t / 60)} min ${String(Math.floor(t % 60)).padStart(2, '0')} s`;
  const levels = [0, -20, -40];

  function begin() {
    stone = newStone();
    impactT = 0;
    stage?.restart();
    chapter = 'run';
    playing = true;
  }
  function next() {
    if (chapter === 'intro') begin();
    else if (chapter === 'impact') chapter = 'cost';
    else if (chapter === 'cost') begin();
  }
  function setUpdraft(v: number) {
    wPeak = v;
    if (chapter !== 'intro') begin();
  }
  // a click or drag on a control must not leave it holding the keyboard: space and → belong to the piece
  function letGo() {
    if (document.activeElement instanceof HTMLElement && document.activeElement.matches('button, input')) document.activeElement.blur();
  }
  function key(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const onControl = e.target instanceof HTMLElement && e.target.matches('input, button, a');
    if (e.key === ' ' && !onControl) {
      e.preventDefault();
      if (chapter === 'intro') begin();
      else playing = !playing;
    } else if ((e.key === 'ArrowRight' && !onControl) || (e.key === 'Enter' && !onControl)) next();
    else if (e.key === 'r' || e.key === 'R') begin();
    else if (e.key === 'f' || e.key === 'F') fast = !fast;
  }

  onMount(() => {
    const st = createStage(canvas);
    stage = st;
    st.loadCity(`${import.meta.env.BASE_URL}data/`)
      .then((site) => (place = site.street))
      .catch((e) => console.warn('calgary:', e));
    const still = reducedMotion();
    let dead = false;
    let visible = true;
    let raf = 0;
    let last = 0;
    let acc = 0;
    const at = { x: 0, y: 0, ok: false };

    const draw = (now: number) => {
      raf = 0;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;

      const dpr = Math.min(2, devicePixelRatio || 1);
      const w = Math.max(1, wrap.clientWidth);
      const h = Math.max(1, wrap.clientHeight);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) st.resize(w, h, dpr);

      // the model, in fixed steps
      let simDt = 0;
      if (chapter === 'run' && playing) {
        const rate = stone.phase === 'falling' && stone.y < CLOUD_BASE ? DESCENT_RATE * (fast ? 3 : 1) : RATE * (fast ? 3 : 1);
        const t0 = stone.t;
        acc += dt * rate;
        while (acc >= DT && stone.phase !== 'landed') {
          step(stone, wPeak, DT);
          acc -= DT;
        }
        simDt = stone.t - t0;
        if (stone.phase === 'landed') {
          acc = 0;
          chapter = 'impact';
        }
      } else if (chapter !== 'run' && chapter !== 'intro' && playing) {
        impactT += dt;
        simDt = dt;
      }

      st.frame({ dt, flowDt: playing ? dt * RATE : 0, simDt, stone, wPeak, chapter, impactT, still });

      hud.t = stone.t;
      hud.d = stone.d;
      hud.y = stone.y;
      hud.vy = stone.vy;
      hud.phase = stone.phase;
      hud.releasedD = stone.releasedAt?.d ?? 0;
      hud.hit = Math.min(1, Math.max(0, (impactT - 0.7) / 6.5));
      if (hud.rings.length !== stone.rings.length || hud.rings.at(-1)?.r1 !== stone.rings.at(-1)?.r1) hud.rings = stone.rings.map((r) => ({ ...r }));

      // labels that sit in the scene
      const wide = st.wide;
      st.levels.forEach((l, i) => {
        const el = levelEls[i];
        if (!el) return;
        st.project(LABEL_X, l.y, 0, at);
        el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
        el.style.opacity = at.ok ? String(Math.max(0, wide * 2 - 1)) : '0';
      });
      if (tag) {
        st.project(stone.x, stone.y, stone.z, at);
        tag.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
        tag.style.opacity = !at.ok || chapter === 'intro' || chapter === 'cost' ? '0' : stone.phase === 'growing' ? String(Math.max(0, wide * 2.5 - 1)) : '1';
      }
      ready = true;
      kick();
    };
    const kick = () => {
      if (!raf && visible && !dead) raf = requestAnimationFrame(draw);
    };
    const onVis = () => {
      visible = !document.hidden;
      last = 0;
      kick();
    };
    document.addEventListener('visibilitychange', onVis);
    const ro = new ResizeObserver(kick);
    ro.observe(wrap);
    kick();

    let drag: { x: number; y: number; id: number } | null = null;
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
      canvas.setPointerCapture(e.pointerId);
      grabbing = true;
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      st.drag(e.clientX - drag.x, e.clientY - drag.y);
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const up = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.id) drag = null;
      grabbing = false;
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);

    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      st.dispose();
    };
  });
</script>

<svelte:window onkeydown={key} onpointerup={letGo} />

<main class="stage" class:ready class:grabbing bind:this={wrap} data-scene={scene}>
  <canvas
    bind:this={canvas}
    aria-label="A thunderstorm drawn as streamlines of rising and sinking air over a city, with one hailstone and the path it has taken through the cloud."
  ></canvas>

  <!-- labels in the scene -->
  <div class="inscene" aria-hidden="true">
    {#each levels as c, i (c)}
      <div class="level" bind:this={levelEls[i]}><span>{c === 0 ? '0' : `−${-c}`} °C</span></div>
    {/each}
    <div class="stonetag" bind:this={tag}>
      <span><b>{hud.d.toFixed(0)} mm</b>{#if hud.phase === 'falling'}&nbsp;· {(-hud.vy * 3.6).toFixed(0)} km/h{/if}</span>
    </div>
  </div>

  <header class="top">
    <span class="mark">The life of a hailstone</span>
    <span class="badge">Calgary · {CALGARY.date}</span>
  </header>

  <!-- the words -->
  <section class="caption" class:intro={scene === 'intro'} aria-live="polite">
    {#key scene}
      <div class="words" hidden={scene === 'cost'}>
        {#if scene === 'intro'}
          <h1>The life of a hailstone</h1>
          <p>
            On the evening of {CALGARY.date}, a supercell crossed Calgary and left a trail of damage {CALGARY.swathKm[0]} km long. This is one stone from a storm
            like it: carried up and down through the cloud, growing a layer at a time, until the wind could no longer hold it.
          </p>
          <div class="cta">
            <button class="btn dark big" onclick={begin}>
              Begin
              <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M5.5 3l4 4-4 4" /></svg>
            </button>
          </div>
        {:else if scene === 'growing'}
          <p class="step">1 · Growth</p>
          <h2>Held up by the wind</h2>
          <p>
            Air rises through this storm at up to {wPeak} m/s. It carries the stone through cloud water that is still liquid well below 0 °C and freezes on
            contact. Every trip adds a layer: clear ice where it is milder, white ice where it is colder.
          </p>
        {:else if scene === 'falling'}
          <p class="step">2 · Release</p>
          {#if neverRose}
            <h2>Never lifted</h2>
            <p>This updraft is too weak to hold even the speck the stone began as. It falls out as soft, small ice and will melt on the way down.</p>
          {:else}
            <h2>Too heavy to hold</h2>
            <p>
              At {hud.releasedD.toFixed(0)} mm the stone's terminal velocity passed the strongest air the storm has. Nothing can lift it now. It falls, still
              growing until it leaves the cloud.
            </p>
          {/if}
        {:else if scene === 'descent'}
          <p class="step">2 · Release</p>
          <h2>Out of the cloud</h2>
          <p>
            Weight and drag settle into balance and the stone comes down at its terminal velocity, passing the rain and smaller hail that left the storm
            before it. Below is north-east Calgary as the city surveyed it: every building at its real footprint and height.
          </p>
          <p class="speed"><b>{(-hud.vy * 3.6).toFixed(0)}</b><span>km/h</span><em>{(hud.y * 1000).toFixed(0)} m to go</em></p>
        {:else if scene === 'impact' || scene === 'landed'}
          <p class="step">3 · Impact</p>
          <h2>{(vGround * 3.6).toFixed(0)} km/h at the ground</h2>
          <p>
            A {hud.d.toFixed(0)} mm stone, the size of a {sizeClass(hud.d)}, lands with {impactEnergy(hud.d) < 10
              ? impactEnergy(hud.d).toFixed(1)
              : impactEnergy(hud.d).toFixed(0)} joules. Its size decides what it breaks.
          </p>
          <ul class="damage">
            {#each DAMAGE as dmg (dmg.key)}
              <li class:on={hud.d >= dmg.mm}>
                <i></i>
                <span>{dmg.what}</span>
                <em>from about {dmg.mm} mm</em>
              </li>
            {/each}
          </ul>
          <div class="cta">
            <button class="btn dark big" onclick={next}>
              The cost
              <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M5.5 3l4 4-4 4" /></svg>
            </button>
            <button class="btn big" onclick={begin}>Run it again</button>
          </div>
        {/if}
      </div>
    {/key}
  </section>

  <!-- the stone, measured -->
  {#if chapter === 'run' || chapter === 'impact'}
    <aside class="panel">
      <div class="cut"><CrossSection rings={hud.rings} d={hud.d} /></div>
      <p class="size"><b>{hud.d.toFixed(0)} mm</b><span>{sizeClass(hud.d)}</span></p>
      <dl>
        <div><dt>Layers of ice</dt><dd>{hud.rings.length}</dd></div>
        <div><dt>Height above ground</dt><dd>{hud.y.toFixed(1)} km</dd></div>
        <div><dt>Moving</dt><dd>{hud.phase === 'landed' ? 'at rest' : `${hud.vy >= 0 ? '↑' : '↓'} ${Math.abs(hud.vy).toFixed(0)} m/s`}</dd></div>
        <div><dt>Air temperature</dt><dd>{tempC(hud.y) < 0 ? '−' : ''}{Math.abs(tempC(hud.y)).toFixed(0)} °C</dd></div>
        <div><dt>Time in the storm</dt><dd>{fmtTime(hud.t)}</dd></div>
      </dl>
      <div class="balance" class:over={vtPeak > wPeak}>
        <div class="bar">
          <p><span>Strongest updraft, {PEAK_LEVEL} km up</span><b>{wPeak} m/s</b></p>
          <div class="track"><i class="lift" style="width:{(wPeak / 60) * 100}%"></i></div>
        </div>
        <div class="bar">
          <p><span>Stone's terminal velocity there</span><b>{vtPeak.toFixed(0)} m/s</b></p>
          <div class="track"><i class="weight" style="width:{Math.min(100, (vtPeak / 60) * 100)}%"></i></div>
        </div>
        <p class="rule">{vtPeak > wPeak ? 'The stone now falls faster than any air can rise.' : 'It falls once the lower bar passes the upper.'}</p>
      </div>
    </aside>
  {/if}

  <!-- the cost -->
  {#if chapter === 'cost'}
    <section class="cost">
      <div class="sheet">
        <p class="step">4 · The cost</p>
        <h2><span class="figure">C${(CALGARY.insuredLossCad / 1e9).toFixed(2)} billion</span></h2>
        <p class="lede">in insured losses from one evening of hail over Calgary: the costliest hailstorm in Canadian history.</p>
        <div class="stats">
          <div><b>{CALGARY.maxHailMm} mm</b><span>the largest stone found, the size of a hen egg</span></div>
          <div><b>{CALGARY.swathKm[0]} × {CALGARY.swathKm[1]} km</b><span>the swath of damage on the ground</span></div>
          <div><b>{(CALGARY.buildings / 1000).toFixed(0)},000</b><span>buildings damaged, by a first survey</span></div>
          <div><b>{(CALGARY.claims / 1000).toFixed(0)},000+</b><span>insurance claims within a month</span></div>
        </div>
        <p class="world">
          Around the world, severe storms cause roughly <b>US$50 to 60 billion</b> in insured losses each year. Hail drives <b>50 to 80%</b> of it.
        </p>
        <div class="cta">
          <button class="btn dark big" onclick={begin}>Run it again</button>
          <button class="btn big" onclick={() => setUpdraft(W_CALGARY)} hidden={wPeak === W_CALGARY}>Back to Calgary's storm</button>
        </div>
        <p class="sources">
          Storm figures: <a href={SOURCES.nhp} target="_blank" rel="noreferrer">Northern Hail Project</a>,
          <a href={SOURCES.ecss87} target="_blank" rel="noreferrer">Hamilton, Brimelow and Eng (ECSS 2025)</a>,
          <a href={SOURCES.ecss242} target="_blank" rel="noreferrer">Eng et al. (ECSS 2025)</a>,
          <a href={SOURCES.twn} target="_blank" rel="noreferrer">The Weather Network</a>. Buildings, streets and rivers:
          <a href={SOURCES.city} target="_blank" rel="noreferrer">City of Calgary Open Data</a>{place ? `; the stone lands on ${place.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/ Ne$/, ' NE')}` : ''}. The storm's shape and the {W_CALGARY} m/s updraft are modelled: gravity,
          drag, ice and air density are real, and the updraft is the one that grows a {CALGARY.maxHailMm} mm stone.
        </p>
      </div>
    </section>
  {/if}

  <!-- controls -->
  <footer class="bar-wrap">
    <div class="legend" aria-hidden="true">
      <span>sinking</span><i style="background:{rampCss}"></i><span>rising</span>
    </div>
    <div class="controls">
      {#if chapter === 'intro'}
        <button class="btn" onclick={begin}>Begin</button>
      {:else}
        <button class="btn" onclick={() => (playing = !playing)} aria-pressed={!playing}>{playing ? 'Pause' : 'Play'}</button>
        <button class="btn" onclick={begin}>Restart</button>
        <button class="btn" class:dark={fast} onclick={() => (fast = !fast)} aria-pressed={fast}>3× speed</button>
      {/if}
      <label class="updraft">
        <span>Updraft</span>
        <span class="range">
          <input
            type="range"
            min={W_MIN}
            max={W_MAX}
            step="1"
            value={wPeak}
            oninput={(e) => setUpdraft(+e.currentTarget.value)}
            aria-label="Peak updraft speed, metres per second"
          />
          <i class="tick" style="left:{((W_CALGARY - W_MIN) / (W_MAX - W_MIN)) * 100}%" title="Calgary run"></i>
          <i class="tick ceil" style="left:{((W_CEILING - W_MIN) / (W_MAX - W_MIN)) * 100}%" title="Ceiling for Calgary's CAPE"></i>
        </span>
        <b>{wPeak} m/s</b>
        <em>modelled · holds a stone to {held < 10 ? held.toFixed(1) : held.toFixed(0)} mm</em>
      </label>
    </div>
    <div class="hint" aria-hidden="true">space · pause &nbsp; → · next &nbsp; R · restart</div>
  </footer>
</main>

<style>
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: #fff;
  }
  canvas {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    cursor: grab;
    touch-action: none;
    opacity: 0;
    transition: opacity 0.8s ease-out;
  }
  .ready canvas {
    opacity: 1;
  }
  .grabbing canvas {
    cursor: grabbing;
  }

  /* --- labels in the scene --- */
  .inscene {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
  }
  .level,
  .stonetag {
    position: absolute;
    top: 0;
    left: 0;
    opacity: 0;
    will-change: transform;
  }
  .level span {
    position: absolute;
    left: 0;
    bottom: 5px;
    font-size: 13px;
    font-weight: 600;
    color: var(--mute);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .stonetag span {
    position: absolute;
    left: 22px;
    top: -13px;
    display: inline-flex;
    align-items: center;
    height: 26px;
    padding: 0 11px;
    background: rgba(255, 255, 255, 0.94);
    border-radius: 999px;
    box-shadow:
      0 0 0 1px rgba(0, 0, 0, 0.05),
      0 1px 3px rgba(0, 0, 0, 0.12);
    font-size: 13px;
    line-height: 1;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .stonetag b {
    font-weight: 600;
  }

  /* --- top --- */
  .top {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    gap: 14px;
    height: var(--nav-h);
    padding: 0 var(--gutter);
    pointer-events: none;
  }
  .mark {
    font-family: var(--f-display);
    font-size: 19px;
    letter-spacing: -0.01em;
  }
  [data-scene='intro'] .mark {
    visibility: hidden;
  }

  /* --- the words --- */
  .caption {
    position: absolute;
    left: var(--gutter);
    bottom: 104px;
    width: min(430px, calc(100% - 2 * var(--gutter)));
    pointer-events: none;
  }
  .caption.intro {
    top: 0;
    bottom: 60px;
    display: flex;
    align-items: center;
    width: min(560px, calc(100% - 2 * var(--gutter)));
  }
  .words {
    padding: 22px 24px 24px;
    margin-left: -24px;
    border-radius: var(--r-tile);
    background: rgba(255, 255, 255, 0.86);
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
    pointer-events: auto;
    animation: settle 0.7s var(--ease-out) both;
  }
  .intro .words {
    background: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
  @keyframes settle {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
  }
  .step {
    margin: 0 0 10px;
    font-size: 13px;
    font-weight: 600;
    color: var(--mute);
  }
  h1 {
    font-family: var(--f-display);
    font-size: clamp(42px, 5.2vw, 76px);
    line-height: 1.02;
    letter-spacing: -0.02em;
  }
  h2 {
    font-family: var(--f-display);
    font-size: clamp(30px, 3vw, 42px);
    line-height: 1.06;
    letter-spacing: -0.014em;
  }
  .words > p:not(.step) {
    margin: 14px 0 0;
    font-size: 17px;
    line-height: 1.45;
    color: var(--text);
  }
  .intro .words > p {
    max-width: 27em;
    margin-top: 24px;
    font-size: clamp(17px, 1.35vw, 19px);
    color: var(--mute);
  }
  .words > .speed {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
    font-variant-numeric: tabular-nums;
    color: var(--mute);
  }
  .speed b {
    font-family: var(--f-display);
    font-size: 44px;
    font-weight: 400;
    line-height: 1;
    color: var(--ink);
  }
  .speed em {
    margin-left: auto;
    font-style: normal;
    font-size: 15px;
  }
  .cta {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 22px;
  }
  .damage {
    list-style: none;
    margin: 16px 0 0;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  .damage li {
    display: grid;
    grid-template-columns: 10px 1fr auto;
    align-items: center;
    gap: 10px;
    height: 34px;
    font-size: 15px;
    color: var(--faint);
    border-top: 1px solid var(--line);
  }
  .damage i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1.5px var(--faint);
  }
  .damage em {
    font-style: normal;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .damage li.on {
    color: var(--ink);
    font-weight: 550;
  }
  .damage li.on i {
    background: var(--red);
    box-shadow: none;
  }
  .damage li.on em {
    color: var(--mute);
    font-weight: 450;
  }

  /* --- the stone, measured --- */
  .panel {
    position: absolute;
    top: calc(var(--nav-h) + 6px);
    right: var(--gutter);
    width: 304px;
    padding: 14px 18px 16px;
    border-radius: var(--r-tile);
    background: rgba(255, 255, 255, 0.92);
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
    box-shadow:
      0 0 0 1px rgba(0, 0, 0, 0.05),
      0 1px 1px rgba(0, 0, 0, 0.04),
      0 18px 36px -24px rgba(0, 0, 0, 0.35);
    font-variant-numeric: tabular-nums;
    animation: settle 0.7s var(--ease-out) both;
  }
  .cut {
    width: 88%;
    margin: 0 auto;
  }
  .size {
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 10px;
    margin: 6px 0 10px;
  }
  .size b {
    font-family: var(--f-display);
    font-size: 32px;
    font-weight: 400;
    line-height: 1;
    letter-spacing: -0.01em;
  }
  .size span {
    font-size: 15px;
    color: var(--mute);
  }
  dl {
    margin: 0;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    height: 30px;
    align-items: center;
    border-top: 1px solid var(--line);
    font-size: 14px;
  }
  dt {
    color: var(--mute);
  }
  dd {
    margin: 0;
    font-weight: 600;
  }
  .balance {
    margin-top: 4px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
    display: grid;
    gap: 9px;
  }
  .bar p {
    display: flex;
    justify-content: space-between;
    margin: 0 0 5px;
    font-size: 14px;
    color: var(--mute);
  }
  .bar b {
    color: var(--ink);
    font-weight: 600;
  }
  .track {
    height: 8px;
    border-radius: 4px;
    background: var(--chip);
    overflow: hidden;
  }
  .track i {
    display: block;
    height: 100%;
    border-radius: 4px;
  }
  .lift {
    background: #d5553f;
  }
  .weight {
    background: var(--ink);
  }
  .rule {
    margin: 2px 0 0;
    font-size: 13px;
    line-height: 1.35;
    color: var(--mute);
  }
  .over .rule {
    color: var(--red);
    font-weight: 600;
  }

  /* --- the cost --- */
  .cost {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    padding: var(--nav-h) var(--gutter) 84px;
    background: linear-gradient(to right, rgba(255, 255, 255, 0.97) 0, rgba(255, 255, 255, 0.93) 52%, rgba(255, 255, 255, 0.35) 100%);
    animation: fade 0.8s ease-out both;
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  .sheet {
    width: min(760px, 100%);
    animation: settle 0.9s var(--ease-out) 0.15s both;
  }
  .figure {
    display: block;
    font-size: clamp(54px, 7.4vw, 112px);
    line-height: 0.98;
    letter-spacing: -0.025em;
  }
  .lede {
    max-width: 24em;
    margin: 18px 0 0;
    font-size: clamp(18px, 1.5vw, 22px);
    line-height: 1.4;
    color: var(--text);
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 18px;
    margin-top: 30px;
    padding-top: 20px;
    border-top: 1px solid var(--line);
  }
  .stats b {
    display: block;
    font-family: var(--f-display);
    font-size: clamp(22px, 2vw, 30px);
    font-weight: 400;
    line-height: 1.1;
    white-space: nowrap;
  }
  .stats span {
    display: block;
    margin-top: 6px;
    font-size: 14px;
    line-height: 1.35;
    color: var(--mute);
  }
  .world {
    max-width: 30em;
    margin: 28px 0 0;
    padding-top: 20px;
    border-top: 1px solid var(--line);
    font-size: clamp(18px, 1.5vw, 22px);
    line-height: 1.4;
  }
  .world b {
    font-weight: 600;
  }
  .sources {
    max-width: 56em;
    margin: 22px 0 0;
    font-size: 13px;
    line-height: 1.45;
    color: var(--mute);
  }

  /* --- controls --- */
  .bar-wrap {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 16px;
    padding: 0 var(--gutter) 20px;
    pointer-events: none;
  }
  .legend {
    display: flex;
    align-items: center;
    justify-self: start;
    gap: 8px;
    height: 30px;
    padding: 0 12px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.9);
    font-size: 13px;
    color: var(--mute);
  }
  .legend i {
    width: 84px;
    height: 6px;
    border-radius: 3px;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.94);
    box-shadow:
      0 0 0 1px rgba(0, 0, 0, 0.05),
      0 1px 1px rgba(0, 0, 0, 0.04),
      0 14px 30px -18px rgba(0, 0, 0, 0.35);
    pointer-events: auto;
  }
  .updraft {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 12px 0 10px;
    font-size: 15px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .updraft > span:first-child {
    font-weight: 550;
  }
  .updraft b {
    min-width: 4.2em;
    font-weight: 600;
  }
  .updraft em {
    min-width: 15.5em;
    font-style: normal;
    font-size: 13px;
    color: var(--mute);
  }
  .range {
    position: relative;
    display: flex;
    align-items: center;
    width: 190px;
    height: 36px;
  }
  .tick {
    position: absolute;
    top: 25px;
    width: 2px;
    height: 6px;
    margin-left: -1px;
    border-radius: 1px;
    background: var(--ink);
    pointer-events: none;
  }
  .tick.ceil {
    background: var(--red);
  }
  input[type='range'] {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 36px;
    margin: 0;
    background: none;
    cursor: pointer;
  }
  input[type='range']::-webkit-slider-runnable-track {
    height: 6px;
    border-radius: 3px;
    background: var(--chip-hover);
  }
  input[type='range']::-moz-range-track {
    height: 6px;
    border-radius: 3px;
    background: var(--chip-hover);
  }
  input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 18px;
    height: 18px;
    margin-top: -6px;
    border-radius: 50%;
    background: var(--ink);
    border: 3px solid #fff;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.12);
  }
  input[type='range']::-moz-range-thumb {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--ink);
    border: 3px solid #fff;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.12);
  }
  .hint {
    justify-self: end;
    font-size: 13px;
    color: var(--faint);
    white-space: nowrap;
  }

  @media (max-width: 1100px) {
    .hint,
    .legend,
    .updraft em {
      display: none;
    }
    .bar-wrap {
      grid-template-columns: 1fr;
      justify-items: center;
    }
  }
  @media (max-width: 760px) {
    .panel {
      width: 190px;
      padding: 10px 12px;
    }
    .panel dl,
    .rule {
      display: none;
    }
    .controls {
      flex-wrap: wrap;
      justify-content: center;
      border-radius: 24px;
    }
    .range {
      width: 120px;
    }
    .caption {
      bottom: 150px;
    }
    .words > p:not(.step) {
      font-size: 15px;
    }
    .stats {
      grid-template-columns: repeat(2, 1fr);
    }
  }
</style>
