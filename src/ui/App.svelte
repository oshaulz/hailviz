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
  // the city's street names are abbreviated and in capitals: SKYVIEW POINT HE NE → Skyview Point Heath NE
  const SUFFIX: Record<string, string> = { HE: 'Heath', ST: 'Street', AV: 'Avenue', DR: 'Drive', RD: 'Road', CR: 'Crescent', CI: 'Circle', CO: 'Court', PL: 'Place', WY: 'Way', BV: 'Boulevard', GR: 'Green', GD: 'Gardens', LI: 'Link', MR: 'Mews', PT: 'Point', RI: 'Rise', TC: 'Terrace', VW: 'View', WK: 'Walk', LN: 'Lane', MT: 'Mount', PA: 'Park', SQ: 'Square', HT: 'Heights' };
  function streetName(raw: string): string {
    const words = raw.trim().split(/\s+/);
    const quad = /^(NE|NW|SE|SW)$/.test(words.at(-1) ?? '') ? words.pop()! : '';
    const last = words.length > 1 ? words.pop()! : '';
    const title = (w: string) => w.charAt(0) + w.slice(1).toLowerCase();
    return [...words.map(title), last ? (SUFFIX[last] ?? title(last)) : '', quad].filter(Boolean).join(' ');
  }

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
      if (chapter === 'run') playing = !playing;
      else next();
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

      // move the picture into the space the words and the panel leave free
      let left = 0;
      let right = w;
      const words = wrap.querySelector<HTMLElement>('.words:not([hidden])');
      const panel = wrap.querySelector<HTMLElement>('.panel');
      const sheet = wrap.querySelector<HTMLElement>('.sheet');
      if (chapter === 'intro' && words) left = words.getBoundingClientRect().right;
      else if (chapter === 'cost' && sheet) left = sheet.getBoundingClientRect().right;
      else {
        if (panel) right = panel.getBoundingClientRect().left;
        if (chapter === 'impact' && words) left = words.getBoundingClientRect().right;
      }
      const shift = w < 760 ? 0 : Math.max(-w * 0.22, Math.min(w * 0.22, ((left + right) / 2 - w / 2) * 0.85));

      st.frame({ dt, flowDt: playing ? dt * RATE : 0, simDt, stone, wPeak, chapter, impactT, still, shift });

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
        el.style.opacity = at.ok && chapter !== 'intro' && chapter !== 'cost' ? String(Math.max(0, wide * 2 - 1)) : '0';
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

<main class="stage" class:ready class:grabbing bind:this={wrap} data-scene={scene} data-chapter={chapter}>
  <canvas
    bind:this={canvas}
    aria-label="3D visualization of a thunderstorm over Calgary showing rising and sinking airflow streamlines and the path of a single hailstone."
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

  <header class="top" hidden={scene === 'intro'}>
    <span class="mark">The life of a hailstone</span>
    <span class="badge">Calgary, {CALGARY.date}</span>
  </header>

  <!-- the words -->
  <section class="caption" class:intro={scene === 'intro'} aria-live="polite">
    {#key scene}
      <div class="words" hidden={scene === 'cost'}>
        {#if scene === 'intro'}
          <h1>The life of a hailstone</h1>
          <p>
            On the evening of {CALGARY.date}, a supercell crossed Calgary and left a {CALGARY.swathKm[0]} km path of hail damage. Follow a single hailstone
            through a storm like it, looping through the updraft and adding layers of ice until it gets too heavy to stay aloft.
          </p>
          <div class="cta">
            <button class="btn primary big" onclick={begin}>
              Start
              <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M5.5 3l4 4-4 4" /></svg>
            </button>
          </div>
        {:else if scene === 'growing'}
          <p class="step"><i>1</i>Growth</p>
          <h2>Lifted by the updraft</h2>
          <p>
            Rising air reaches {wPeak} m/s inside the storm, carrying the hailstone through supercooled water droplets that freeze on contact. Each loop
            through the cloud adds a new layer of ice, forming clear bands at warmer levels and cloudy white ones higher up.
          </p>
        {:else if scene === 'falling'}
          <p class="step"><i>2</i>Release</p>
          {#if neverRose}
            <h2>Too weak to lift</h2>
            <p>
              At this speed, the updraft can't keep even the starting ice pellet suspended. It drops out right away as small, soft ice and mostly melts
              before reaching the ground.
            </p>
          {:else}
            <h2>Too heavy for the updraft</h2>
            <p>
              At {hud.releasedD.toFixed(0)} mm across, the hailstone falls faster than the storm's strongest updraft can push it back up. It drops out of
              the core, picking up a bit more ice until it clears the base of the cloud.
            </p>
          {/if}
        {:else if scene === 'descent'}
          <p class="step"><i>2</i>Release</p>
          <h2>Below the cloud</h2>
          <p>
            With gravity and air resistance balanced, the stone drops at terminal velocity past the rain and smaller hail. Below is northeast Calgary,
            built from the city's actual building footprints and heights.
          </p>
          <p class="speed"><b>{(-hud.vy * 3.6).toFixed(0)}</b><span>km/h</span><em>{(hud.y * 1000).toFixed(0)} m to go</em></p>
        {:else if scene === 'impact' || scene === 'landed'}
          <p class="step"><i>3</i>Impact</p>
          <h2>{(vGround * 3.6).toFixed(0)} km/h on impact</h2>
          <p>
            At {hud.d.toFixed(0)} mm{sizeClass(hud.d) === 'graupel' ? ' (graupel)' : `, about the size of a ${sizeClass(hud.d)},`} the stone strikes the
            ground with {impactEnergy(hud.d) < 10 ? impactEnergy(hud.d).toFixed(1) : impactEnergy(hud.d).toFixed(0)} joules of kinetic energy.
          </p>
          <ul class="damage">
            {#each DAMAGE as dmg (dmg.key)}
              <li class:on={hud.d >= dmg.mm}>
                <i></i>
                <span>{dmg.what}</span>
                <em>~{dmg.mm} mm+</em>
              </li>
            {/each}
          </ul>
          <div class="cta">
            <button class="btn primary big" onclick={next}>
              See the cost
              <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M5.5 3l4 4-4 4" /></svg>
            </button>
            <button class="btn big" onclick={begin}>Replay</button>
          </div>
        {/if}
      </div>
    {/key}
  </section>

  <!-- the stone, measured -->
  {#if chapter === 'run' || chapter === 'impact'}
    <aside class="panel" class:landed={chapter === 'impact'}>
      <div class="cut"><CrossSection rings={hud.rings} d={hud.d} /></div>
      <p class="size"><b>{hud.d.toFixed(0)} mm</b><span>{sizeClass(hud.d)}</span></p>
      <dl>
        <div><dt>Ice layers</dt><dd>{hud.rings.length}</dd></div>
        <div><dt>Altitude</dt><dd>{hud.y.toFixed(1)} km</dd></div>
        <div><dt>Vertical speed</dt><dd>{hud.phase === 'landed' ? '0 m/s' : `${hud.vy >= 0 ? '↑' : '↓'} ${Math.abs(hud.vy).toFixed(0)} m/s`}</dd></div>
        <div><dt>Air temperature</dt><dd>{tempC(hud.y) < 0 ? '−' : ''}{Math.abs(tempC(hud.y)).toFixed(0)} °C</dd></div>
        <div><dt>Time aloft</dt><dd>{fmtTime(hud.t)}</dd></div>
      </dl>
      <div class="balance" class:over={vtPeak > wPeak}>
        <div class="bar">
          <p><span>Peak updraft ({PEAK_LEVEL} km)</span><b>{wPeak} m/s</b></p>
          <div class="track"><i class="lift" style="width:{(wPeak / 60) * 100}%"></i></div>
        </div>
        <div class="bar">
          <p><span>Fall speed at {PEAK_LEVEL} km</span><b>{vtPeak.toFixed(0)} m/s</b></p>
          <div class="track"><i class="weight" style="width:{Math.min(100, (vtPeak / 60) * 100)}%"></i></div>
        </div>
        <p class="rule">
          {vtPeak > wPeak
            ? 'Fall speed exceeds the peak updraft, so the stone drops out.'
            : 'The stone stays aloft until fall speed passes the peak updraft.'}
        </p>
      </div>
    </aside>
  {/if}

  <!-- the cost -->
  {#if chapter === 'cost'}
    <section class="cost">
      <div class="sheet">
        <p class="step"><i>4</i>The cost</p>
        <h2><span class="figure">C${(CALGARY.insuredLossCad / 1e9).toFixed(2)} billion</span></h2>
        <p class="lede">in insured losses from one evening of hail over Calgary, making it the costliest hailstorm in Canadian history.</p>
        <div class="stats">
          <div><b>{CALGARY.maxHailMm} mm</b><span>largest stone measured, about hen-egg size</span></div>
          <div><b>{CALGARY.swathKm[0]} × {CALGARY.swathKm[1]} km</b><span>damage swath across the Calgary area</span></div>
          <div><b>{(CALGARY.buildings / 1000).toFixed(0)},000</b><span>buildings damaged in initial surveys</span></div>
          <div><b>{(CALGARY.claims / 1000).toFixed(0)},000+</b><span>insurance claims filed in the first month</span></div>
        </div>
        <p class="world">
          Worldwide, severe storms cause roughly <b>US$50 to 60 billion</b> in insured losses every year, and hail accounts for <b>50 to 80%</b> of that
          total.
        </p>
        <div class="cta">
          <button class="btn primary big" onclick={begin}>Replay</button>
          <button class="btn big" onclick={() => setUpdraft(W_CALGARY)} hidden={wPeak === W_CALGARY}>Reset to Calgary's storm</button>
        </div>
        <p class="sources">
          Data from the <a href={SOURCES.nhp} target="_blank" rel="noreferrer">Northern Hail Project</a>,
          <a href={SOURCES.ecss87} target="_blank" rel="noreferrer">Hamilton, Brimelow and Eng (ECSS 2025)</a>,
          <a href={SOURCES.ecss242} target="_blank" rel="noreferrer">Eng et al. (ECSS 2025)</a>, and
          <a href={SOURCES.twn} target="_blank" rel="noreferrer">The Weather Network</a>. Building footprints, roads, and rivers are from
          <a href={SOURCES.city} target="_blank" rel="noreferrer">City of Calgary Open Data</a>{place ? ` (landing near ${streetName(place)})` : ''}.
          Physical constants are real, while the storm geometry and {W_CALGARY} m/s peak updraft are modelled to produce a {CALGARY.maxHailMm} mm stone.
        </p>
      </div>
    </section>
  {/if}

  <!-- controls -->
  <footer class="bar-wrap">
    <div class="legend" aria-hidden="true" class:off={chapter !== 'run' && chapter !== 'intro'}>
      <span>sinking</span><i style="background:{rampCss}"></i><span>rising</span>
    </div>
    <div class="controls">
      {#if chapter === 'intro'}
        <button class="btn" onclick={begin}>Start</button>
      {:else if chapter === 'run'}
        <button class="btn" onclick={() => (playing = !playing)} aria-pressed={!playing}>{playing ? 'Pause' : 'Play'}</button>
        <button class="btn" onclick={begin}>Restart</button>
        <button class="btn" class:primary={fast} onclick={() => (fast = !fast)} aria-pressed={fast}>3× speed</button>
      {:else}
        <button class="btn" onclick={begin}>Restart</button>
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
        <em>modelled · supports up to {held < 10 ? held.toFixed(1) : held.toFixed(0)} mm</em>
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
    background: var(--bg);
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
    transition: opacity 1.4s ease-out;
  }
  .ready canvas {
    opacity: 1;
  }
  .grabbing canvas {
    cursor: grabbing;
  }
  /* a soft darkening at the edges, so the words always sit on shadow */
  .stage::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background:
      radial-gradient(120% 90% at 60% 45%, transparent 55%, rgba(5, 10, 12, 0.55) 100%),
      linear-gradient(to top, rgba(5, 10, 12, 0.5), transparent 22%);
  }
  .stage > :not(canvas) {
    z-index: 1;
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
    bottom: 6px;
    font-size: 12px;
    font-weight: 550;
    letter-spacing: 0.01em;
    color: var(--mute);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .stonetag span {
    position: absolute;
    left: 20px;
    top: -13px;
    display: inline-flex;
    align-items: center;
    height: 26px;
    padding: 0 11px;
    background: var(--glass-strong);
    border-radius: 999px;
    box-shadow: inset 0 0 0 1px var(--edge);
    color: var(--text);
    font-size: 13px;
    line-height: 1;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .stonetag b {
    font-weight: 600;
    color: var(--ink);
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
    animation: fade 0.8s ease-out both;
  }
  .mark {
    font-family: var(--f-display);
    font-size: 19px;
    letter-spacing: -0.01em;
  }
  [data-chapter='cost'] .top {
    z-index: 3;
  }

  /* --- the words --- */
  .caption {
    position: absolute;
    left: var(--gutter);
    bottom: 100px;
    width: min(420px, calc(100% - 2 * var(--gutter)));
    pointer-events: none;
  }
  .caption.intro {
    top: 0;
    bottom: 70px;
    display: flex;
    align-items: center;
    width: min(600px, 62%, calc(100% - 2 * var(--gutter)));
  }
  .words {
    padding: 22px 24px 24px;
    margin-left: -24px;
    border-radius: var(--r-tile);
    background: var(--glass);
    -webkit-backdrop-filter: blur(16px) saturate(1.2);
    backdrop-filter: blur(16px) saturate(1.2);
    box-shadow: inset 0 0 0 1px var(--edge);
    pointer-events: auto;
    animation: settle 0.7s var(--ease-out) both;
  }
  .intro .words {
    background: none;
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    animation-duration: 1.6s;
  }
  @keyframes settle {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  .step {
    display: flex;
    align-items: center;
    gap: 9px;
    margin: 0 0 12px;
    font-size: 14px;
    font-weight: 550;
    color: var(--mute);
  }
  .step i {
    display: inline-grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px var(--edge);
    font-style: normal;
    font-size: 12px;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }
  h1 {
    font-family: var(--f-display);
    font-size: clamp(50px, 7.4vw, 112px);
    line-height: 0.94;
    letter-spacing: -0.03em;
    color: var(--ink);
    text-wrap: balance;
  }
  h2 {
    font-family: var(--f-display);
    font-size: clamp(30px, 3vw, 42px);
    line-height: 1.04;
    letter-spacing: -0.015em;
    color: var(--ink);
    text-wrap: balance;
  }
  .words > p:not(.step) {
    margin: 14px 0 0;
    font-size: 16.5px;
    line-height: 1.5;
    color: var(--text);
  }
  .intro .words > p {
    max-width: 30em;
    margin-top: 28px;
    font-size: clamp(17px, 1.3vw, 19px);
    line-height: 1.55;
    color: var(--text);
    text-wrap: pretty;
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
    font-size: 48px;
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
  .intro .cta {
    margin-top: 34px;
  }
  .damage {
    list-style: none;
    margin: 16px 0 0;
    padding: 0;
    display: grid;
  }
  .damage li {
    display: grid;
    grid-template-columns: 10px 1fr auto;
    align-items: center;
    gap: 10px;
    min-height: 34px;
    padding: 6px 0;
    font-size: 15px;
    line-height: 1.25;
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
    text-align: right;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .damage li.on {
    color: var(--ink);
    font-weight: 550;
  }
  .damage li.on i {
    background: var(--heat);
    box-shadow: 0 0 10px var(--heat);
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
    width: 300px;
    max-height: calc(100% - var(--nav-h) - 96px);
    overflow: hidden;
    padding: 14px 18px 16px;
    border-radius: var(--r-tile);
    background: var(--glass);
    -webkit-backdrop-filter: blur(16px) saturate(1.2);
    backdrop-filter: blur(16px) saturate(1.2);
    box-shadow: inset 0 0 0 1px var(--edge);
    font-variant-numeric: tabular-nums;
    animation: settle 0.7s var(--ease-out) both;
  }
  .cut {
    width: 86%;
    margin: 0 auto;
  }
  .size {
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 10px;
    margin: 4px 0 10px;
  }
  .size b {
    font-family: var(--f-display);
    font-size: 34px;
    font-weight: 400;
    line-height: 1;
    letter-spacing: -0.01em;
    color: var(--ink);
  }
  .size span {
    font-size: 15px;
    color: var(--mute);
  }
  .panel.landed .size {
    margin-bottom: 2px;
  }
  .panel.landed dl,
  .panel.landed .balance {
    display: none;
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
    color: var(--ink);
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
    margin: 0 0 6px;
    font-size: 13.5px;
    color: var(--mute);
  }
  .bar b {
    color: var(--ink);
    font-weight: 600;
  }
  .track {
    height: 6px;
    border-radius: 3px;
    background: var(--chip);
    overflow: hidden;
  }
  .track i {
    display: block;
    height: 100%;
    border-radius: 3px;
  }
  .lift {
    background: linear-gradient(to right, #a8452f, var(--heat) 60%, #ffa45a);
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
    color: var(--sun);
    font-weight: 600;
  }

  /* --- the cost --- */
  .cost {
    position: absolute;
    inset: 0;
    z-index: 2;
    display: flex;
    align-items: flex-start;
    padding: var(--nav-h) var(--gutter) 84px;
    background: linear-gradient(to right, rgba(9, 16, 19, 0.95) 0, rgba(9, 16, 19, 0.84) 46%, rgba(9, 16, 19, 0.1) 100%);
    animation: fade 1.2s ease-out both;
    overflow-y: auto;
  }
  .sheet {
    width: min(740px, 100%);
    margin-block: auto; /* centred while it fits, scrolls from its top when it does not */
    animation: settle 1s var(--ease-out) 0.25s both;
  }
  .figure {
    display: block;
    font-size: clamp(60px, 8.4vw, 132px);
    line-height: 0.95;
    letter-spacing: -0.035em;
  }
  .lede {
    max-width: 24em;
    margin: 20px 0 0;
    font-size: clamp(18px, 1.5vw, 22px);
    line-height: 1.42;
    color: var(--text);
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 20px;
    margin-top: 34px;
    padding-top: 22px;
    border-top: 1px solid var(--line);
  }
  .stats b {
    display: block;
    font-family: var(--f-display);
    font-size: clamp(24px, 2.1vw, 32px);
    font-weight: 400;
    line-height: 1.1;
    white-space: nowrap;
    color: var(--ink);
  }
  .stats span {
    display: block;
    margin-top: 6px;
    font-size: 14px;
    line-height: 1.38;
    color: var(--mute);
  }
  .world {
    max-width: 30em;
    margin: 30px 0 0;
    padding-top: 22px;
    border-top: 1px solid var(--line);
    font-size: clamp(18px, 1.5vw, 22px);
    line-height: 1.42;
    color: var(--text);
  }
  .world b {
    font-weight: 600;
    color: var(--ink);
  }
  .sources {
    max-width: 56em;
    margin: 24px 0 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--mute);
  }
  .sources a {
    text-decoration-color: var(--faint);
    text-underline-offset: 2px;
  }
  .sources a:hover {
    color: var(--ink);
  }

  /* --- controls --- */
  .bar-wrap {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 3;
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
    font-size: 13px;
    color: var(--mute);
    transition: opacity 0.6s;
  }
  .legend.off {
    opacity: 0;
  }
  .legend i {
    width: 96px;
    height: 4px;
    border-radius: 2px;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px;
    border-radius: 999px;
    background: var(--glass-strong);
    -webkit-backdrop-filter: blur(16px);
    backdrop-filter: blur(16px);
    box-shadow: inset 0 0 0 1px var(--edge);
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
    background: var(--sun);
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
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, #3a4a4f, #a8452f 55%, #ec6a35 80%, #ffa45a);
  }
  input[type='range']::-moz-range-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, #3a4a4f, #a8452f 55%, #ec6a35 80%, #ffa45a);
  }
  input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 18px;
    height: 18px;
    margin-top: -7px;
    border-radius: 50%;
    background: var(--ink);
    border: 4px solid #0b1418;
    box-shadow: 0 0 0 1px var(--edge);
  }
  input[type='range']::-moz-range-thumb {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--ink);
    border: 4px solid #0b1418;
    box-shadow: 0 0 0 1px var(--edge);
  }
  .hint {
    justify-self: end;
    font-size: 13px;
    color: var(--faint);
    white-space: nowrap;
  }

  @media (max-width: 1180px) {
    .hint,
    .legend,
    .updraft em {
      display: none;
    }
    .bar-wrap {
      grid-template-columns: 1fr;
      justify-items: center;
    }
    .panel {
      width: 260px;
    }
    .caption:not(.intro) {
      width: min(380px, calc(100% - 2 * var(--gutter)));
    }
  }
  /* short windows: the panel keeps the cut and the size, the rest goes */
  @media (max-height: 760px) {
    .panel dl {
      display: none;
    }
    .cut {
      width: 62%;
    }
    .caption {
      bottom: 84px;
    }
    .words {
      padding: 18px 20px 20px;
      margin-left: -20px;
    }
    .words > p:not(.step) {
      font-size: 15px;
    }
    .damage li {
      min-height: 30px;
      padding: 4px 0;
      font-size: 14px;
    }
    .stats {
      margin-top: 22px;
    }
  }
  @media (max-width: 860px) {
    .panel {
      width: 190px;
      padding: 10px 12px;
    }
    .panel dl,
    .rule,
    .panel .balance {
      display: none;
    }
    .size b {
      font-size: 26px;
    }
    .controls {
      flex-wrap: wrap;
      justify-content: center;
      border-radius: 24px;
    }
    .range {
      width: 120px;
    }
    .caption:not(.intro) {
      bottom: 92px;
      width: min(360px, calc(100% - 2 * var(--gutter)));
    }
    .stats {
      grid-template-columns: repeat(2, 1fr);
    }
  }
  @media (max-width: 560px) {
    .caption:not(.intro) {
      bottom: 150px;
    }
    .panel {
      width: 132px;
    }
    .size span {
      display: none;
    }
  }
</style>
